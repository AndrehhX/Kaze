"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { RemoteStore } from "@/lib/data/remote";

export type WatchProgress = {
  seriesId: string;
  episodeId: string;
  position: number;
  duration: number;
  completed: boolean;
  updatedAt: number;
  title: string | null;
  seriesTitle?: string | null;
  thumbnail?: string | null;
  episodeNumber?: number;
  isDemo?: boolean;
};

const key = (s: string, e: string) => `${s}::${e}`;
/** Treat the last 5% (or final 90s) as "finished" so credits do not block completion. */
export function isEffectivelyComplete(position: number, duration: number) {
  if (!duration) return false;
  return position >= duration - Math.min(90, duration * 0.05);
}

type ProgressState = {
  items: Record<string, WatchProgress>;
  remote: RemoteStore | null;
  hydrated: boolean;
  get: (seriesId: string, episodeId: string) => WatchProgress | undefined;
  save: (p: Omit<WatchProgress, "updatedAt" | "completed"> & { completed?: boolean }, opts?: { flush?: boolean }) => void;
  clear: (seriesId: string, episodeId: string) => void;
  clearAll: () => void;
  setRemote: (r: RemoteStore | null) => void;
  mergeRemote: (list: WatchProgress[]) => void;
};

const SYNC_INTERVAL_MS = 30_000;

function sameProgress(left: WatchProgress | undefined, right: WatchProgress) {
  return left !== undefined &&
    Math.floor(left.position) === Math.floor(right.position) &&
    Math.floor(left.duration) === Math.floor(right.duration) &&
    left.completed === right.completed;
}

function createProgressSync(remote: RemoteStore) {
  const pending = new Map<string, { item: WatchProgress; immediate: boolean; retried: boolean }>();
  const sending = new Map<string, WatchProgress>();
  const sent = new Map<string, WatchProgress>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let active = true;

  function schedule() {
    if (active && pending.size && !timer) timer = setTimeout(flush, SYNC_INTERVAL_MS);
  }

  async function upload(id: string, entry: { item: WatchProgress; retried: boolean }) {
    sending.set(id, entry.item);
    try {
      await remote.saveProgress(entry.item);
      if (active) sent.set(id, entry.item);
    } catch (err) {
      if (active && !entry.retried && !pending.has(id)) {
        pending.set(id, { item: entry.item, immediate: false, retried: true });
      }
      console.warn("[kaze] progress sync failed", err);
    } finally {
      sending.delete(id);
      if (active && pending.get(id)?.immediate) flush();
      else schedule();
    }
  }

  function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!active) return;
    for (const [id, entry] of pending) {
      if (sending.has(id)) continue;
      pending.delete(id);
      if (!sameProgress(sent.get(id), entry.item)) void upload(id, entry);
    }
  }

  return {
    enqueue(id: string, item: WatchProgress, immediate: boolean) {
      if (sameProgress(sending.get(id) ?? sent.get(id), item)) {
        pending.delete(id);
        return;
      }
      pending.set(id, { item, immediate: immediate || Boolean(pending.get(id)?.immediate), retried: false });
      if (immediate) flush();
      else schedule();
    },
    invalidate(id: string) {
      sent.delete(id);
    },
    cancel() {
      active = false;
      if (timer) clearTimeout(timer);
      pending.clear();
      sent.clear();
    },
  };
}

let progressSync: ReturnType<typeof createProgressSync> | null = null;

export const useProgress = create<ProgressState>()(
  persist(
    (set, get) => ({
      items: {},
      remote: null,
      hydrated: false,
      get: (s, e) => get().items[key(s, e)],
      save: (p, opts) => {
        const completed = p.completed ?? isEffectivelyComplete(p.position, p.duration);
        const item: WatchProgress = { ...p, completed, updatedAt: Date.now() };
        const id = key(p.seriesId, p.episodeId);
        set((st) => ({ items: { ...st.items, [id]: item } }));
        progressSync?.enqueue(id, item, Boolean(opts?.flush));
      },
      clear: (s, e) =>
        set((st) => {
          const items = { ...st.items };
          delete items[key(s, e)];
          return { items };
        }),
      clearAll: () => {
        progressSync?.cancel();
        set({ items: {} });
      },
      setRemote: (remote) => {
        if (get().remote === remote) return;
        progressSync?.cancel();
        progressSync = remote ? createProgressSync(remote) : null;
        set({ remote });
      },
      mergeRemote: (list) =>
        set((st) => {
          const items = { ...st.items };
          for (const r of list) {
            const k = key(r.seriesId, r.episodeId);
            const local = items[k];
            if (!local || r.updatedAt > local.updatedAt) {
              progressSync?.invalidate(k);
              items[k] = {
                ...r,
                title: local?.title ?? r.title,
                seriesTitle: r.seriesTitle ?? local?.seriesTitle,
                thumbnail: r.thumbnail ?? local?.thumbnail,
                episodeNumber: r.episodeNumber || local?.episodeNumber,
              };
            }
          }
          return { items };
        }),
    }),
    {
      name: "kaze:progress",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (s) => ({ items: s.items }),
      onRehydrateStorage: () => () => useProgress.setState({ hydrated: true }),
    },
  ),
);

export function recentProgress(items: Record<string, WatchProgress>, limit = 12) {
  return Object.values(items)
    .filter((p) => !p.completed && p.position > 5)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}

/** Casi terminado para "Continuar viendo": los créditos suelen durar 1,5–2 min. */
export function isPracticallyDone(p: Pick<WatchProgress, "completed" | "position" | "duration">) {
  if (p.completed) return true;
  if (!p.duration) return false;
  return p.position >= p.duration * 0.85 || p.position >= p.duration - 150;
}

export type ContinueItem =
  | { kind: "resume"; progress: WatchProgress }
  | { kind: "next"; progress: WatchProgress; nextEpisode: number };

/**
 * Una sola entrada por anime, como en la app: se mira el último episodio tocado.
 * Si está a medias → reanudar; si ya se terminó → siguiente episodio.
 */
export function continueByAnime(items: Record<string, WatchProgress>, limit = 12): ContinueItem[] {
  const latest = new Map<string, WatchProgress>();
  for (const p of Object.values(items)) {
    const cur = latest.get(p.seriesId);
    if (!cur || p.updatedAt > cur.updatedAt) latest.set(p.seriesId, p);
  }
  const out: ContinueItem[] = [];
  for (const p of [...latest.values()].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (isPracticallyDone(p)) {
      const n = p.episodeNumber || Number(p.episodeId);
      if (Number.isInteger(n) && n > 0 && String(n) === p.episodeId) out.push({ kind: "next", progress: p, nextEpisode: n + 1 });
    } else if (p.position > 5) {
      out.push({ kind: "resume", progress: p });
    }
    if (out.length >= limit) break;
  }
  return out;
}
