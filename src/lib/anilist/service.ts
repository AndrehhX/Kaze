import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { AniListError, anilistRequest } from "./client";
import {
  BROWSE_QUERY,
  CHARACTER_QUERY,
  DETAIL_QUERY,
  HOME_QUERY,
  MEDIA_BATCH_QUERY,
  META_QUERY,
  RECOMMENDATIONS_QUERY,
  SCHEDULE_QUERY,
  STUDIO_SEARCH_QUERY,
  SUGGEST_QUERY,
} from "./queries";
import type { AiringItem, BrowseParams, Character, HomeData, MediaCard, MediaDetail, MediaHero, MediaSeason, PageInfo } from "./types";
import { BoundedTtlCache } from "@/lib/bounded-cache";
import { seasonOf } from "@/lib/utils";

const MEDIA_CARD_TTL_MS = 12 * 3600_000;
const mediaCardCache = new BoundedTtlCache<number, MediaCard>(1000, MEDIA_CARD_TTL_MS);

function warmMediaCards(cards: readonly MediaCard[]): void {
  for (const m of cards) {
    if (m && typeof m.id === "number") mediaCardCache.set(m.id, m);
  }
}

export function _resetMediaServiceForTests(): void {
  mediaCardCache.clear();
}

/* All public reads are cached server-side so AniList sees a handful of requests per hour, not per visitor. */

/** Última portada buena: si AniList falla, se sigue sirviendo lo anterior en vez de vacío. */
let lastHomeData: HomeData | null = null;

export async function getHomeData(): Promise<HomeData> {
  "use cache";
  cacheLife("hours");
  cacheTag("anilist:home");
  const now = new Date();
  const { season, year } = seasonOf(now);
  // Clave de caché estable por cuarto de hora: evita una entrada nueva en cada revalidación
  // (antes `nowSec` cambiaba cada segundo y el respaldo stale nunca encontraba nada).
  const nowSec = Math.floor(now.getTime() / 900_000) * 900;
  type R = {
    trending: { media: MediaHero[] };
    season: { media: MediaHero[] };
    top: { media: MediaCard[] };
    gems: { media: MediaCard[] };
    upcoming: { media: MediaCard[] };
    favourites: { media: MediaCard[] };
    recent: { airingSchedules: AiringItem[] };
  };
  let d: R;
  try {
    d = await anilistRequest<R>(HOME_QUERY, { season, year, from: nowSec - 3 * 86400, to: nowSec });
  } catch (err) {
    // Rate limit o fallo de AniList: mejor la última portada buena que un error.
    if (lastHomeData) return lastHomeData;
    throw err;
  }
  const seen = new Set<number>();
  warmMediaCards([
    ...d.trending.media,
    ...d.season.media,
    ...d.top.media,
    ...d.gems.media,
    ...d.upcoming.media,
    ...d.favourites.media,
  ]);
  const recent = d.recent.airingSchedules.filter((a) => {
    if (!a.media || a.media.isAdult || seen.has(a.media.id)) return false;
    seen.add(a.media.id);
    return true;
  });
  const result: HomeData = {
    trending: d.trending.media,
    season: d.season.media,
    top: d.top.media,
    gems: d.gems.media,
    upcoming: d.upcoming.media,
    favourites: d.favourites.media,
    recent: recent.slice(0, 16),
    seasonInfo: { season, year },
  };
  lastHomeData = result;
  return result;
}

export function browseVariables(p: BrowseParams) {
  const sort = p.sort ?? (p.search ? "SEARCH_MATCH" : "POPULARITY_DESC");
  return {
    page: p.page ?? 1,
    perPage: Math.min(p.perPage ?? 24, 50),
    search: p.search || undefined,
    genres: p.genres?.length ? p.genres : undefined,
    excludedGenres: p.excludedGenres?.length ? p.excludedGenres : undefined,
    tags: p.tags?.length ? p.tags : undefined,
    year: p.year,
    // FuzzyDateInt is YYYYMMDD; "greater/lesser" are exclusive.
    yearFrom: p.yearFrom ? p.yearFrom * 10000 - 1 : undefined,
    yearTo: p.yearTo ? (p.yearTo + 1) * 10000 : undefined,
    season: p.season,
    formats: p.formats?.length ? p.formats : undefined,
    status: p.status,
    minScore: p.minScore ? p.minScore - 1 : undefined,
    minEpisodes: p.minEpisodes ? p.minEpisodes - 1 : undefined,
    maxEpisodes: p.maxEpisodes ? p.maxEpisodes + 1 : undefined,
    minPopularity: p.minPopularity,
    maxPopularity: p.maxPopularity,
    source: p.source,
    // ID_DESC is a stable tiebreaker so pagination never repeats items.
    sort: sort === "SEARCH_MATCH" ? (p.search ? ["SEARCH_MATCH"] : ["POPULARITY_DESC", "ID_DESC"]) : [sort, "ID_DESC"],
  };
}

type BrowseResult = { pageInfo: PageInfo; media: MediaCard[] };

/** Clásicos populares (antes de 2006) para la vitrina de la portada. Si AniList falla, vacío. */
export async function getClassics(limit = 12): Promise<MediaCard[]> {
  "use cache";
  cacheLife("days");
  cacheTag("anilist:classics");
  try {
    const { media } = await browseMedia({ sort: "POPULARITY_DESC", perPage: limit, yearTo: 2005 });
    return media.filter((m) => !m.isAdult).slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * BÃºsquedas libres (`search`) casi nunca se repiten: guardarlas en cachÃ© solo genera
 * ISR Writes que no se reutilizan. Van sin cachÃ© de servidor; la respuesta HTTP de
 * /api/anilist/browse ya lleva Cache-Control para la CDN (Cloudflare / Vercel Edge).
 */
export async function browseMedia(params: BrowseParams): Promise<BrowseResult> {
  const normalizedSearch = params.search?.trim().replace(/\s+/g, " ") || undefined;
  const clean = normalizedSearch === params.search ? params : { ...params, search: normalizedSearch };
  if (clean.search || clean.studio) return browseMediaUncached(clean, false, "interactive");
  return browseMediaUncached(clean, true, "background");
}

async function browseMediaUncached(
  params: BrowseParams,
  persist: boolean,
  priority: "interactive" | "background" = "background",
): Promise<BrowseResult> {
  if (params.studio) {
    type S = { Studio: { id: number; name: string; media: { pageInfo: PageInfo; nodes: MediaCard[] } } | null };
    const s = await anilistRequest<S>(STUDIO_SEARCH_QUERY, { search: params.studio, page: params.page ?? 1, perPage: params.perPage ?? 24 }, { persist, priority });
    if (!s.Studio) return { pageInfo: { total: 0, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 24 }, media: [] };
    return { pageInfo: s.Studio.media.pageInfo, media: s.Studio.media.nodes.filter((m) => !m.isAdult) };
  }
  type R = { Page: { pageInfo: PageInfo; media: MediaCard[] } };
  const d = await anilistRequest<R>(BROWSE_QUERY, browseVariables(params), { persist, priority });
  warmMediaCards(d.Page.media);
  return d.Page;
}

export type Suggestion = Pick<MediaCard, "id" | "title" | "format" | "seasonYear" | "averageScore" | "episodes" | "status"> & {
  coverImage: { large: string | null; color: string | null };
};

const suggestMemoryCache = new Map<string, { expires: number; data: Suggestion[] }>();

export async function suggestMedia(search: string): Promise<Suggestion[]> {
  const key = search.trim().replace(/\s+/g, " ").toLowerCase();
  if (key.length < 2) return [];
  const cached = suggestMemoryCache.get(key);
  if (cached && cached.expires > Date.now()) {
    return cached.data;
  }
  type R = { Page: { media: Suggestion[] } };
  // Autocompletado: cada letra es una consulta distinta â†’ no escribir en la Data Cache.
  const d = await anilistRequest<R>(SUGGEST_QUERY, { search: key }, { persist: false, cacheTtlSeconds: 6 * 3600, priority: "interactive" });
  if (suggestMemoryCache.size > 200) {
    const firstKey = suggestMemoryCache.keys().next().value;
    if (firstKey) suggestMemoryCache.delete(firstKey);
  }
  suggestMemoryCache.set(key, { expires: Date.now() + 10 * 60 * 1000, data: d.Page.media });
  return d.Page.media;
}

export async function getMediaDetail(id: number): Promise<MediaDetail | null> {
  "use cache";
  // "days": define cada cuÃ¡nto se regeneran /anime/[id] y /anime/[id]/episodes (antes cada hora).
  cacheLife("days");
  cacheTag(`anilist:media:${id}`);
  try {
    const d = await anilistRequest<{ Media: MediaDetail | null }>(DETAIL_QUERY, { id });
    if (d.Media) warmMediaCards([d.Media]);
    return d.Media;
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

export async function getRecommendationsFor(id: number) {
  "use cache";
  cacheLife("days");
  type R = {
    Media: {
      id: number;
      title: MediaCard["title"];
      coverImage: { large: string | null; color: string | null };
      genres: string[];
      recommendations: { nodes: { rating: number; mediaRecommendation: MediaCard | null }[] };
      relations: { edges: { relationType: string; node: MediaCard & { type: string } }[] };
    } | null;
  };
  const d = await anilistRequest<R>(RECOMMENDATIONS_QUERY, { id });
  return d.Media;
}

export async function getMediaBatch(ids: number[]): Promise<MediaCard[]> {
  const unique = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 50);
  if (!unique.length) return [];

  const byId = new Map<number, MediaCard>();
  const missing: number[] = [];
  for (const id of unique) {
    const hit = mediaCardCache.get(id);
    if (hit) byId.set(id, hit);
    else missing.push(id);
  }

  if (missing.length > 0) {
    missing.sort((a, b) => a - b);
    try {
      const d = await anilistRequest<{ Page: { media: MediaCard[] } }>(MEDIA_BATCH_QUERY, { ids: missing });
      warmMediaCards(d.Page.media);
      for (const m of d.Page.media) byId.set(m.id, m);
    } catch (err) {
      const isRateLimit = (err instanceof AniListError && err.status === 429) || /rate limit|429/i.test((err as Error)?.message ?? "");
      if (!(isRateLimit && byId.size > 0)) throw err;
    }
  }

  return unique.map((id) => byId.get(id)).filter((m): m is MediaCard => Boolean(m));
}

export async function getCharacter(id: number): Promise<Character | null> {
  "use cache";
  cacheLife("days");
  try {
    const d = await anilistRequest<{ Character: Character | null }>(CHARACTER_QUERY, { id });
    return d.Character;
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

export async function getMeta(): Promise<{ genres: string[]; tags: { name: string; category: string; description: string }[] }> {
  "use cache";
  cacheLife("days");
  type R = { GenreCollection: string[]; MediaTagCollection: { name: string; category: string; isAdult: boolean; description: string }[] };
  const d = await anilistRequest<R>(META_QUERY);
  return {
    genres: d.GenreCollection.filter((g) => g !== "Hentai"),
    tags: d.MediaTagCollection.filter((t) => !t.isAdult).map(({ name, category, description }) => ({ name, category, description })),
  };
}

export async function getSeason(season: MediaSeason, year: number, page = 1) {
  "use cache";
  cacheLife("days");
  type R = { Page: { pageInfo: PageInfo; media: MediaCard[] } };
  const d = await anilistRequest<R>(BROWSE_QUERY, browseVariables({ season, year, sort: "POPULARITY_DESC", perPage: 50, page }));
  warmMediaCards(d.Page.media);
  return d.Page;
}

export type ScheduleItem = {
  id: number;
  episode: number;
  airingAt: number;
  media: {
    id: number;
    title: { romaji: string | null; english: string | null };
    coverImage: { large: string | null; color: string | null };
    format: string | null;
    episodes: number | null;
    popularity: number | null;
    countryOfOrigin: string | null;
  };
};

/**
 * Episodios que se emiten desde hace 12 h hasta dentro de 8 dÃ­as (cubre todas las zonas
 * horarias de LatAm/EspaÃ±a; el cliente agrupa por dÃ­a local). CachÃ© de 1 hora en servidor.
 */
export async function getWeeklySchedule(): Promise<ScheduleItem[]> {
  "use cache";
  cacheLife("hours");
  cacheTag("anilist:schedule");
  const nowSec = Math.floor(Date.now() / 1000);
  const from = nowSec - 12 * 3600;
  const to = nowSec + 8 * 86400;
  type R = { Page: { pageInfo: { hasNextPage: boolean }; airingSchedules: (ScheduleItem & { media: ScheduleItem["media"] & { isAdult: boolean } | null })[] } };
  const items: ScheduleItem[] = [];
  for (let page = 1; page <= 10; page++) {
    const d = await anilistRequest<R>(SCHEDULE_QUERY, { page, from, to });
    for (const s of d.Page.airingSchedules) {
      if (!s.media || s.media.isAdult) continue;
      const { isAdult: _adult, ...media } = s.media;
      void _adult;
      items.push({ id: s.id, episode: s.episode, airingAt: s.airingAt, media });
    }
    if (!d.Page.pageInfo.hasNextPage) break;
  }
  return items;
}
