import { fetchMalAnimeList, MalError, type MalListEntry, type MalStatus } from "@/lib/mal/client";
import { mapMalIds } from "@/lib/mal/map";
import { getMalToken } from "@/lib/mal/oauth";
import { getRequestUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { errorResponse, json, limitOrNull } from "@/lib/api-response";
import type { AniListListEntry, FuzzyDate, MediaListStatus } from "@/lib/anilist/types";

/** Estados de MAL → estados de AniList/KAZE. */
const STATUS: Record<MalStatus, MediaListStatus> = {
  watching: "CURRENT",
  completed: "COMPLETED",
  on_hold: "PAUSED",
  dropped: "DROPPED",
  plan_to_watch: "PLANNING",
};

function fuzzy(iso: string | null | undefined): FuzzyDate {
  if (!iso) return { year: null, month: null, day: null };
  const [year, month, day] = iso.split("-").map((n) => Number.parseInt(n, 10));
  return { year: year || null, month: month || null, day: day || null };
}

/**
 * Convierte una entrada de MAL al formato de lista de AniList para que la UI
 * de comparar/importar sea la misma. El `id` es el de MAL (clave sintética).
 */
function toAniListEntry(e: MalListEntry, media: AniListListEntry["media"]): AniListListEntry {
  const s = e.list_status;
  return {
    id: e.node.id,
    mediaId: media.id,
    status: s.status === "watching" && s.is_rewatching ? "REPEATING" : (STATUS[s.status] ?? "PLANNING"),
    score: Math.round((s.score ?? 0) * 10), // MAL puntúa 0–10; KAZE guarda 0–100
    progress: s.num_episodes_watched ?? 0,
    repeat: 0,
    notes: null,
    updatedAt: Math.floor((Date.parse(s.updated_at) || 0) / 1000), // segundos, como AniList
    startedAt: fuzzy(s.start_date),
    completedAt: fuzzy(s.finish_date),
    media,
  };
}

/** Devuelve la lista de anime de MAL ya traducida a IDs de AniList (vía idMal). */
export async function GET(req: Request) {
  const limited = limitOrNull(req, "mal-list", 6);
  if (limited) return limited;
  const { user } = await getRequestUser();
  if (!user) return json({ error: "Not signed in" }, { status: 401 });
  const conn = await getMalToken(user.id);
  if (!conn) return json({ error: "MyAnimeList is not connected, or the token expired" }, { status: 409 });
  try {
    const list = await fetchMalAnimeList(conn.token);
    const media = await mapMalIds(list.map((e) => e.node.id));
    const byMedia = new Map<number, AniListListEntry>();
    const unmatched: { malId: number; title: string; status: MalStatus; reason: "not-found" | "adult" }[] = [];
    for (const e of list) {
      const m = media.get(e.node.id);
      if (!m) {
        unmatched.push({ malId: e.node.id, title: e.node.title, status: e.list_status.status, reason: "not-found" });
        continue;
      }
      if (m.isAdult) {
        unmatched.push({ malId: e.node.id, title: e.node.title, status: e.list_status.status, reason: "adult" });
        continue;
      }
      const entry = toAniListEntry(e, m);
      const prev = byMedia.get(entry.mediaId);
      if (!prev || entry.updatedAt > prev.updatedAt) byMedia.set(entry.mediaId, entry);
    }
    return json({ entries: [...byMedia.values()], unmatched });
  } catch (err) {
    if (err instanceof MalError) {
      const status = err.status === 401 ? 409 : err.status === 429 ? 503 : 502;
      return json({ error: err.status === 401 ? "MyAnimeList rechazó el token: vuelve a conectar tu cuenta" : `MyAnimeList respondió ${err.status}` }, { status });
    }
    return errorResponse(err);
  }
}

/** Marca la conexión como importada (la importación en sí ocurre en el navegador). */
export async function POST() {
  const { user } = await getRequestUser();
  if (!user) return json({ error: "Not signed in" }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return json({ error: "Not configured" }, { status: 503 });
  const { error } = await admin
    .from("connected_accounts")
    .update({ last_synced_at: new Date().toISOString(), last_sync_status: "ok", last_sync_message: null })
    .eq("user_id", user.id)
    .eq("provider", "mal");
  if (error) return json({ error: "Could not update the connection" }, { status: 500 });
  return json({ ok: true });
}
