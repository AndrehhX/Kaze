import "server-only";

/** Cliente mínimo de la API v2 de MyAnimeList. */
export const MAL_API = "https://api.myanimelist.net/v2";

export class MalError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "MalError";
  }
}

export async function malRequest<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${MAL_API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new MalError(`MAL returned ${res.status}`, res.status);
  return (await res.json()) as T;
}

export type MalStatus = "watching" | "completed" | "on_hold" | "dropped" | "plan_to_watch";

export type MalListEntry = {
  node: { id: number; title: string; main_picture?: { medium?: string; large?: string } | null; num_episodes?: number };
  list_status: {
    status: MalStatus;
    score: number;
    num_episodes_watched: number;
    is_rewatching: boolean;
    updated_at: string;
    start_date?: string | null;
    finish_date?: string | null;
  };
};

/** Toda la lista de anime del usuario (paginada por offset, 1000 por página). */
export async function fetchMalAnimeList(token: string): Promise<MalListEntry[]> {
  const out: MalListEntry[] = [];
  const limit = 1000;
  for (let offset = 0; offset < 20_000; offset += limit) {
    const page = await malRequest<{ data: MalListEntry[]; paging?: { next?: string } }>(`/users/@me/animelist?fields=list_status&limit=${limit}&offset=${offset}`, token);
    out.push(...page.data);
    if (!page.paging?.next || page.data.length < limit) break;
  }
  return out;
}

/** Actualiza una entrada (crea la fila si no existe). MAL no tiene endpoints en lote. */
export async function updateMalEntry(
  token: string,
  animeId: number,
  entry: { status: MalStatus; score?: number | null; watched?: number; rewatch?: boolean },
): Promise<void> {
  const body = new URLSearchParams();
  body.set("status", entry.status);
  if (entry.score != null) body.set("score", String(entry.score));
  if (entry.watched != null) body.set("num_watched_episodes", String(entry.watched));
  if (entry.rewatch != null) body.set("is_rewatching", String(entry.rewatch));
  await malRequest(`/anime/${animeId}/my_list_status`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
}
