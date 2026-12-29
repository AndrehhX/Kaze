import { resolveMalId } from "./dub-catalog";
import { parseSeasonInfo } from "./providers/stream/title";
import { normalizeSubtitleLang, SUBTITLE_LANG_ISO3, subtitleLangLabel } from "./subtitle-languages";
import type { SubtitleTrackAsset } from "./types";

/**
 * Subtítulos propios para cualquier fuente de vídeo.
 *
 * OpenSubtitles v3 (servido por el addon público de Strem.io) no pide clave y
 * su CDN (subs5.strem.io) ya está en la lista blanca del proxy. El id IMDb se
 * saca de los enlaces externos de AniList o, si no está, de la búsqueda pública
 * de IMDb por título.
 *
 * Idiomas: KAZE_SUBTITLE_LANGS (por defecto "es,en"). Solo se piden los que el
 * vídeo no traiga ya, se ordenan y se valida su duración. Es "best effort": si
 * no hay subtítulo o algo falla, el vídeo se reproduce igual.
 */

const OPENSUBTITLES_BASE = "https://opensubtitles-v3.strem.io";
const ANILIST_GRAPHQL = "https://graphql.anilist.co";
const IMDB_SUGGESTION = "https://v3.sg.media-imdb.com/suggestion/x";
const SUBTITLE_API_PATH = "/api/subtitles";
const IMDB_TTL_MS = 24 * 3600_000;
const SUBS_TTL_MS = 6 * 3600_000;
const MAX_CACHE = 500;
const MAX_EXTRA_TRACKS = 3;

type ImdbEntry = { imdb: string | null; title: string; baseTitle: string; season: number; at: number };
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

/** Idiomas configurados que aún no trae el vídeo (máx. 3 para no disparar peticiones). */
export function configuredSubtitleLangs(existingLangs: string[] = []): string[] {
  if (process.env.KAZE_SPANISH_SUBS_ENABLED === "0") return [];
  const raw = process.env.KAZE_SUBTITLE_LANGS ?? "es,en";
  const existing = new Set(existingLangs.map((lang) => normalizeSubtitleLang(lang)).filter(Boolean));
  return [...new Set(raw.split(",").map((lang) => normalizeSubtitleLang(lang)).filter(Boolean))]
    .filter((lang) => !existing.has(lang))
    .slice(0, 3);
}

export function isSubtitleForLang(track: OpenSubtitlesTrack, lang: string): boolean {
  if (!track.url) return false;
  const code = SUBTITLE_LANG_ISO3[lang] ?? lang;
  return String(track.lang ?? "").toLowerCase() === code;
}

/** "spa" es el código ISO-639-2 que usa OpenSubtitles para español. */
export function isSpanishSubtitle(track: OpenSubtitlesTrack): boolean {
  return isSubtitleForLang(track, "es");
}

/**
 * Puntúa un subtítulo por lo bien que su nombre encaja con el anime y el episodio.
 * Penaliza secuelas (Shippuden en un Naruto) que OpenSubtitles etiqueta mal a menudo.
 */
export function scoreTrack(track: OpenSubtitlesTrack, opts: { title?: string; episodeNumber?: number } = {}): number {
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

/** Alias histórico usado por las pruebas. */
export const scoreSpanishTrack = scoreTrack;

/** Candidatos de un idioma ordenados de mejor a peor (máx. 3 para validar). */
export function tracksForLang(
  payload: OpenSubtitlesPayload,
  lang: string,
  opts: { title?: string; episodeNumber?: number } = {},
): OpenSubtitlesTrack[] {
  const seen = new Set<string>();
  const candidates = (payload.subtitles ?? []).filter((track) => {
    if (!isSubtitleForLang(track, lang) || !track.url || seen.has(track.url)) return false;
    seen.add(track.url);
    return true;
  });
  return candidates
    .map((track, index) => ({ track, index, score: scoreTrack(track, opts) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3)
    .map((entry) => entry.track);
}

/** Candidatos en español (compatibilidad). */
export function spanishTracksFrom(
  payload: OpenSubtitlesPayload,
  opts: { title?: string; episodeNumber?: number } = {},
): OpenSubtitlesTrack[] {
  return tracksForLang(payload, "es", opts);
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

/** Deduplica por URL y deja primero las pistas con `priorityLangs` (español por defecto). */
export function mergeSubtitleTracks(existing: SubtitleTrackAsset[], extra: SubtitleTrackAsset[]): SubtitleTrackAsset[] {
  const seen = new Set<string>();
  const all = [...extra, ...existing].filter((track) => {
    if (!track.src || seen.has(track.src)) return false;
    seen.add(track.src);
    return true;
  });
  return all.sort((a, b) => Number(b.lang.startsWith("es")) - Number(a.lang.startsWith("es")));
}

function toTrackAssets(tracks: OpenSubtitlesTrack[], lang: string): SubtitleTrackAsset[] {
  return tracks.slice(0, 2).map((track, index) => ({
    label: index ? `${subtitleLangLabel(lang)} (alternativo)` : subtitleLangLabel(lang),
    lang,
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
  const checks = await Promise.all(
    tracks.map(async (track) => {
      if (!track.url) return null;
      try {
        const res = await fetch(track.url, { signal: AbortSignal.timeout(1800) });
        if (!res.ok) return null;
        const end = parseSubtitleEndSeconds(await res.text());
        return end && Math.abs(end - expectedDuration) <= tolerance ? track : null;
      } catch {
        return null;
      }
    }),
  );
  return checks.filter((t): t is OpenSubtitlesTrack => t !== null);
}

function stripSeasonSuffix(title: string): string {
  return String(title || "")
    .replace(/\s+(?:\d+(?:st|nd|rd|th)\s+season|season\s+\d+|temporada\s+\d+|part(?:e)?\s+\d+|cour\s+\d+|the\s+final\s+season|final\s+season|ii|iii|iv|v)\b.*$/i, "")
    .replace(/\s*[:\-–—]\s*$/, "")
    .trim() || title;
}

function workerSubtitleSearchUrl(): string {
  const proxy = (process.env.NEXT_PUBLIC_STREAM_PROXY_URL || "https://orunei-stream.thealex230820.workers.dev/api/stream/proxy").trim();
  return proxy.replace(/\/api\/stream\/proxy\/?$/, "/api/subtitles/search");
}

async function fetchWorkerSpanishSubtitles(input: {
  imdb: string;
  baseTitle: string;
  season: number;
  episodeNumber: number;
}): Promise<SubtitleTrackAsset[]> {
  try {
    const endpoint = new URL(workerSubtitleSearchUrl());
    endpoint.searchParams.set("imdbId", input.imdb);
    endpoint.searchParams.set("season", String(Math.max(1, input.season)));
    endpoint.searchParams.set("episode", String(Math.max(1, input.episodeNumber)));
    if (input.baseTitle) endpoint.searchParams.set("title", input.baseTitle);
    endpoint.searchParams.set("language", "es");

    const res = await fetch(endpoint.href, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      subtitles?: Array<{ url?: string; lang?: string; name?: string }>;
    } | null;
    const rawList = Array.isArray(data?.subtitles) ? data.subtitles : [];
    const kept: SubtitleTrackAsset[] = [];
    for (const item of rawList) {
      if (!item?.url) continue;
      kept.push({
        label: item.name || (kept.length ? "Español (alternativo)" : subtitleLangLabel("es")),
        lang: "es",
        src: item.url,
        default: kept.length === 0,
      });
      if (kept.length >= 2) break;
    }
    return kept;
  } catch {
    return [];
  }
}

async function imdbAndTitleFor(input: { anilistId: number; malId?: string | null }): Promise<{ imdb: string | null; title: string; baseTitle: string; season: number }> {
  const cacheKey = input.malId ? `mal:${input.malId}` : `al:${input.anilistId}`;
  const cached = readCache(imdbCache, cacheKey, IMDB_TTL_MS);
  if (cached) return { imdb: cached.imdb, title: cached.title, baseTitle: cached.baseTitle, season: cached.season };
  let imdb: string | null = null;
  let title = "";
  let romaji = "";
  let format = "";
  try {
    const query = input.malId
      ? "query($mal:Int){Media(idMal:$mal){title{romaji english native} format externalLinks{site url}}}"
      : "query($id:Int){Media(id:$id){title{romaji english native} format externalLinks{site url}}}";
    const variables = input.malId ? { mal: Number(input.malId) } : { id: Number(input.anilistId) };
    const res = await fetch(ANILIST_GRAPHQL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(2200),
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const media = data?.data?.Media;
      title = media?.title?.english || media?.title?.romaji || media?.title?.native || "";
      romaji = media?.title?.romaji || "";
      format = media?.format || "";
      const links: { site?: string; url?: string }[] = media?.externalLinks ?? [];
      const link = links.find((item) => /^imdb$/i.test(item.site ?? "") && /tt\d+/.test(item.url ?? ""));
      imdb = link?.url?.match(/tt\d+/)?.[0] ?? null;
    }
  } catch {
    imdb = null;
  }
  const { season } = parseSeasonInfo(title, romaji, format);
  const baseTitle = stripSeasonSuffix(title);
  // Sin enlace de IMDb en AniList: búsqueda pública de IMDb por título base (sin "Season X").
  if (!imdb && baseTitle) {
    try {
      const res = await fetch(`${IMDB_SUGGESTION}/${encodeURIComponent(normalizeSubtitleTitle(baseTitle))}.json`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(2200),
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
  cacheSet(imdbCache, cacheKey, { imdb, title, baseTitle, season, at: Date.now() });
  return { imdb, title, baseTitle, season };
}

async function resolveForLang(input: {
  imdb: string;
  title: string;
  baseTitle: string;
  season: number;
  lang: string;
  episodeNumber: number;
  isMovie: boolean;
  expectedDuration?: number;
}): Promise<SubtitleTrackAsset[]> {
  const { imdb, title, baseTitle, season, lang, episodeNumber, isMovie, expectedDuration } = input;
  const cacheKey = `${imdb}:${isMovie ? "movie" : `s${season}e${episodeNumber}`}:${lang}:${expectedDuration ? Math.round(expectedDuration / 60) : 0}`;
  const cached = readCache(subsCache, cacheKey, SUBS_TTL_MS);
  if (cached) return cached.tracks;

  const openSubsTask = (async (): Promise<SubtitleTrackAsset[]> => {
    try {
      const endpoint = isMovie
        ? `${OPENSUBTITLES_BASE}/subtitles/movie/${imdb}.json`
        : `${OPENSUBTITLES_BASE}/subtitles/series/${imdb}:${Math.max(1, season)}:${episodeNumber}.json`;
      const res = await fetch(endpoint, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(2400),
        cache: "no-store",
      });
      if (!res.ok) return [];
      const payload = (await res.json().catch(() => null)) as OpenSubtitlesPayload | null;
      if (!payload) return [];
      const ranked = tracksForLang(payload, lang, { title: baseTitle || title, episodeNumber });
      return toTrackAssets(await validateByDuration(ranked, expectedDuration), lang);
    } catch {
      return [];
    }
  })();

  const workerTask =
    lang === "es" && !isMovie
      ? fetchWorkerSpanishSubtitles({ imdb, baseTitle, season, episodeNumber })
      : Promise.resolve<SubtitleTrackAsset[]>([]);

  const [openSubs, workerSubs] = await Promise.all([openSubsTask, workerTask]);
  const tracks = mergeSubtitleTracks(openSubs, workerSubs).slice(0, 2);
  cacheSet(subsCache, cacheKey, { tracks, at: Date.now() });
  return tracks;
}

/**
 * Resuelve pistas de subtítulos propias para los idiomas configurados que el
 * vídeo no traiga ya. Nunca lanza: devuelve [] si no hay subtítulo o falla la red.
 */
export async function resolveSubtitleTracks(input: {
  anilistId: number;
  malId?: number | null;
  episodeNumber: number;
  format?: string | null;
  expectedDuration?: number;
  existingLangs?: string[];
}): Promise<SubtitleTrackAsset[]> {
  const langs = configuredSubtitleLangs(input.existingLangs ?? []);
  if (!langs.length) return [];
  const malId = input.malId ? String(input.malId) : resolveMalId(input.anilistId);
  if (!malId && !input.anilistId) return [];
  const isMovie = /movie/i.test(input.format ?? "");
  const { imdb, title, baseTitle, season } = await imdbAndTitleFor({ anilistId: input.anilistId, malId });
  if (!imdb) return [];

  const results = await Promise.allSettled(
    langs.map((lang) => resolveForLang({ imdb, title, baseTitle, season, lang, episodeNumber: input.episodeNumber, isMovie, expectedDuration: input.expectedDuration })),
  );
  const tracks = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  return tracks.slice(0, MAX_EXTRA_TRACKS);
}
