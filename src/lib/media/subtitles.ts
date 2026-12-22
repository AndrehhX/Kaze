import { resolveMalId } from "./dub-catalog";
import type { SubtitleTrackAsset } from "./types";

/**
 * Subtítulos en español para cualquier fuente de vídeo.
 *
 * OpenSubtitles v3 (servido por el addon público de Strem.io) no pide clave y
 * su CDN (subs5.strem.io) ya está en la lista blanca del proxy. El id IMDb se
 * saca de los enlaces externos de AniList o, si no está, de la búsqueda pública
 * de IMDb por título.
 *
 * Es "best effort": si no hay subtítulo o algo falla, el vídeo se reproduce
 * igual. Los SRT se convierten a WebVTT en /api/subtitles.
 */

const OPENSUBTITLES_BASE = "https://opensubtitles-v3.strem.io";
const ANILIST_GRAPHQL = "https://graphql.anilist.co";
const IMDB_SUGGESTION = "https://v3.sg.media-imdb.com/suggestion/x";
const SUBTITLE_API_PATH = "/api/subtitles";
const IMDB_TTL_MS = 24 * 3600_000;
const SUBS_TTL_MS = 6 * 3600_000;
const MAX_CACHE = 500;

type ImdbEntry = { imdb: string | null; title: string; at: number };
type SubsEntry = { tracks: SubtitleTrackAsset[]; at: number };
const imdbCache = new Map<string, ImdbEntry>();
const subsCache = new Map<string, SubsEntry>();

export type OpenSubtitlesTrack = { lang?: string; url?: string; subtitleFileName?: string; movieReleaseName?: string };
export type OpenSubtitlesPayload = { subtitles?: OpenSubtitlesTrack[] };

/** Palabras de secuelas/spinoffs que no deben colarse si el título pedido no las tiene. */
const SEQUEL_MARKERS = ["shippuuden", "shippuden", "boruto", "kai", "final season", "movie", "pelicula", "ova", "special", "recap", "dub"];

function cacheSet<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_CACHE) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function readCache<T extends { at: number }>(map: Map<string, T>, key: string, ttl: number): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > ttl) {
    map.delete(key);
    return null;
  }
  return entry;
}

export function normalizeSubtitleTitle(value: string): string {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** "spa" es el código ISO-639-2 que usa OpenSubtitles para español. */
export function isSpanishSubtitle(track: OpenSubtitlesTrack): boolean {
  return /^(spa|es)$/i.test(track.lang ?? "") && Boolean(track.url);
}

/**
 * Puntúa un subtítulo por lo bien que su nombre encaja con el anime y el episodio.
 * Penaliza secuelas (Shippuden en un Naruto) que OpenSubtitles etiqueta mal a menudo.
 */
export function scoreSpanishTrack(track: OpenSubtitlesTrack, opts: { title?: string; episodeNumber?: number } = {}): number {
  const name = normalizeSubtitleTitle(`${track.subtitleFileName ?? ""} ${track.movieReleaseName ?? ""}`);
  if (!name) return 0;
  const title = normalizeSubtitleTitle(opts.title ?? "");
  let score = 0;
  const titleTokens = title.split(" ").filter((token) => token.length > 2);
  for (const token of titleTokens) if (name.includes(token)) score += 15;
  if (opts.episodeNumber) {
    const ep = String(opts.episodeNumber);
    if (new RegExp(`(?:^|\\D)0*${ep}(?:\\D|$)`).test(name)) score += 25;
  }
  for (const marker of SEQUEL_MARKERS) {
    if (name.includes(marker) && !title.includes(marker)) score -= 35;
  }
  return score;
}

/** Candidatos en español ordenados de mejor a peor (máx. 3 para validar). */
export function spanishTracksFrom(
  payload: OpenSubtitlesPayload,
  opts: { title?: string; episodeNumber?: number } = {},
): OpenSubtitlesTrack[] {
  const seen = new Set<string>();
  const candidates = (payload.subtitles ?? []).filter((track) => {
    if (!isSpanishSubtitle(track) || !track.url || seen.has(track.url)) return false;
    seen.add(track.url);
    return true;
  });
  return candidates
    .map((track, index) => ({ track, index, score: scoreSpanishTrack(track, opts) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3)
    .map((entry) => entry.track);
}

/** Último timestamp (segundos) de un SRT/VTT; 0 si no se puede leer. */
export function parseSubtitleEndSeconds(text: string): number {
  let max = 0;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.includes("-->")) continue;
    const times = [...line.matchAll(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})/g)];
    const end = times[1] ?? times[0];
    if (!end) continue;
    const seconds = Number(end[1]) * 3600 + Number(end[2]) * 60 + Number(end[3]) + Number(end[4]) / 1000;
    if (seconds > max) max = seconds;
  }
  return max;
}

/** Convierte una URL de subtítulo en la ruta interna que lo descarga y lo pasa a WebVTT. */
export function subtitleApiPath(url: string): string {
  return `${SUBTITLE_API_PATH}?url=${encodeURIComponent(url)}`;
}

/** Deduplica por URL y deja primero las pistas en español. */
export function mergeSubtitleTracks(existing: SubtitleTrackAsset[], extra: SubtitleTrackAsset[]): SubtitleTrackAsset[] {
  const seen = new Set<string>();
  const all = [...extra, ...existing].filter((track) => {
    if (!track.src || seen.has(track.src)) return false;
    seen.add(track.src);
    return true;
  });
  return all.sort((a, b) => Number(b.lang.startsWith("es")) - Number(a.lang.startsWith("es")));
}

function toTrackAssets(tracks: OpenSubtitlesTrack[]): SubtitleTrackAsset[] {
  return tracks.slice(0, 2).map((track, index) => ({
    label: index ? "Español (alternativo)" : "Español",
    lang: "es",
    src: subtitleApiPath(track.url!),
    default: false,
  }));
}

/**
 * Descarta subtítulos cuya duración no cuadra con el episodio (evita el típico
 * SRT de otra temporada o de dos episodios juntos). Sin duración fiable no filtra.
 */
async function validateByDuration(tracks: OpenSubtitlesTrack[], expectedDuration?: number): Promise<OpenSubtitlesTrack[]> {
  if (!expectedDuration || expectedDuration < 60) return tracks;
  const tolerance = Math.max(90, expectedDuration * 0.08);
  const kept: OpenSubtitlesTrack[] = [];
  for (const track of tracks) {
    if (!track.url) continue;
    try {
      const res = await fetch(track.url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) continue;
      const end = parseSubtitleEndSeconds(await res.text());
      if (end && Math.abs(end - expectedDuration) <= tolerance) kept.push(track);
    } catch {
      // sin red no se puede validar: se descarta para no mostrar subs desfasados
    }
  }
  return kept;
}

async function imdbAndTitleForMal(malId: string): Promise<{ imdb: string | null; title: string }> {
  const cached = readCache(imdbCache, malId, IMDB_TTL_MS);
  if (cached) return { imdb: cached.imdb, title: cached.title };
  let imdb: string | null = null;
  let title = "";
  try {
    const res = await fetch(ANILIST_GRAPHQL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        query: "query($mal:Int){Media(idMal:$mal){title{romaji english native} externalLinks{site url}}}",
        variables: { mal: Number(malId) },
      }),
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const media = data?.data?.Media;
      title = media?.title?.english || media?.title?.romaji || media?.title?.native || "";
      const links: { site?: string; url?: string }[] = media?.externalLinks ?? [];
      const link = links.find((item) => /^imdb$/i.test(item.site ?? "") && /tt\d+/.test(item.url ?? ""));
      imdb = link?.url?.match(/tt\d+/)?.[0] ?? null;
    }
  } catch {
    imdb = null;
  }
  // Sin enlace de IMDb en AniList: búsqueda pública de IMDb por título.
  if (!imdb && title) {
    try {
      const res = await fetch(`${IMDB_SUGGESTION}/${encodeURIComponent(normalizeSubtitleTitle(title))}.json`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(3000),
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const items: { id?: string; q?: string; y?: number }[] = data?.d ?? [];
        imdb = items.find((item) => /^tt\d+$/.test(item.id ?? "") && /series|tv|feature|movie/i.test(item.q ?? ""))?.id ?? null;
      }
    } catch {
      imdb = null;
    }
  }
  cacheSet(imdbCache, malId, { imdb, title, at: Date.now() });
  return { imdb, title };
}

/**
 * Resuelve hasta dos pistas de subtítulos en español para un episodio.
 * Nunca lanza: devuelve [] si no hay subtítulo o falla la red.
 */
export async function resolveSpanishSubtitles(input: {
  anilistId: number;
  malId?: number | null;
  episodeNumber: number;
  format?: string | null;
  expectedDuration?: number;
}): Promise<SubtitleTrackAsset[]> {
  if (process.env.KAZE_SPANISH_SUBS_ENABLED === "0") return [];
  const malId = input.malId ? String(input.malId) : resolveMalId(input.anilistId);
  if (!malId) return [];
  const isMovie = /movie/i.test(input.format ?? "");
  const cacheKey = `${malId}:${isMovie ? "movie" : input.episodeNumber}:${input.expectedDuration ? Math.round(input.expectedDuration / 60) : 0}`;
  const cached = readCache(subsCache, cacheKey, SUBS_TTL_MS);
  if (cached) return cached.tracks;

  let tracks: SubtitleTrackAsset[] = [];
  try {
    const { imdb, title } = await imdbAndTitleForMal(malId);
    if (imdb) {
      const endpoint = isMovie
        ? `${OPENSUBTITLES_BASE}/subtitles/movie/${imdb}.json`
        : `${OPENSUBTITLES_BASE}/subtitles/series/${imdb}:1:${input.episodeNumber}.json`;
      const res = await fetch(endpoint, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(3000),
        cache: "no-store",
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as OpenSubtitlesPayload | null;
        if (payload) {
          const ranked = spanishTracksFrom(payload, { title, episodeNumber: input.episodeNumber });
          tracks = toTrackAssets(await validateByDuration(ranked, input.expectedDuration));
        }
      }
    }
  } catch {
    tracks = [];
  }
  cacheSet(subsCache, cacheKey, { tracks, at: Date.now() });
  return tracks;
}
