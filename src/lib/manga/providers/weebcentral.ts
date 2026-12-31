import { getMangaDetail } from "@/lib/anilist/manga-service";
import { BoundedTtlCache } from "@/lib/bounded-cache";
import { USER_AGENT } from "@/lib/media/providers/stream/http";
import { parseChapterNumber, type MangaChapter, type MangaEdition, type MangaVolume, type ReadingAsset } from "../catalog";
import { extractMangaMatchData, pickBestMangaMatch } from "./title-match";
import type { ChapterCatalogProvider, ChapterContentProvider, MangaProviderInfo } from "./types";

/**
 * Proveedor secundario de manga y manhwa en inglés: WeebCentral (weebcentral.com).
 *
 * Cubre series con licencia y manhwas coreanos completos desde el capítulo 1
 * (p. ej. Pick Me Up, Kaoru Hana) cuando ni MangaDex ni MangaPill los tienen.
 * Sus capítulos usan el prefijo seguro `wc~<chapterUlid>` y sus páginas se
 * sirven directo desde su CDN compatible con `no-referrer`.
 */

const WC_ORIGIN = "https://weebcentral.com";
const CACHE_TTL_SERIES = 24 * 60 * 60 * 1000;
const CACHE_TTL_MISS = 3 * 60 * 60 * 1000;
const CACHE_TTL_CHAPTERS = 60 * 60 * 1000;
const CACHE_TTL_PAGES = 30 * 60 * 1000;

const seriesCache = new BoundedTtlCache<number, string | null>(300, CACHE_TTL_SERIES);
const chaptersCache = new BoundedTtlCache<number, MangaChapter[]>(120, CACHE_TTL_CHAPTERS);
const pagesCache = new BoundedTtlCache<string, ReadingAsset[]>(100, CACHE_TTL_PAGES);

const info: MangaProviderInfo = {
  id: "weebcentral",
  name: "WeebCentral (Inglés)",
  kind: "licensed",
  rights: "Respaldo automático en inglés para mangas y manhwas cuando faltan capítulos.",
};

export function isWeebCentralChapterId(id: string): boolean {
  return String(id || "").startsWith("wc~");
}

export function decodeWeebCentralChapterId(chapterId: string): string | null {
  if (!isWeebCentralChapterId(chapterId)) return null;
  const ulid = chapterId.slice(3).trim();
  return /^[A-Za-z0-9]+$/.test(ulid) ? ulid : null;
}

export function parseWeebCentralSearchResults(html: string): Array<{ id: string; slug: string; title: string }> {
  const results: Array<{ id: string; slug: string; title: string }> = [];
  const seen = new Set<string>();
  const articleRe = /href="https?:\/\/weebcentral\.com\/series\/([A-Za-z0-9]+)\/([^"]+)"[\s\S]{0,1200}?alt="([^"]+?)\s+cover"/gi;
  for (const m of html.matchAll(articleRe)) {
    const [, id, slug, title] = m;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({ id, slug, title: title.trim() });
  }
  return results;
}

export function parseWeebCentralChapters(html: string, seriesKey: string): MangaChapter[] {
  const chapters: MangaChapter[] = [];
  const seen = new Set<string>();
  const chapRe = /href="\/chapters\/([A-Za-z0-9]+)"[^>]*>[\s\S]{0,450}?<span class="">([\s\S]*?)<\/span>/gi;
  for (const m of html.matchAll(chapRe)) {
    const ulid = m[1];
    const label = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const id = `wc~${ulid}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const numParsed = parseChapterNumber(label);
    const numStr = numParsed != null ? String(numParsed) : null;
    chapters.push({
      id,
      seriesKey,
      editionId: "wc-en",
      number: numStr,
      sortKey: numParsed ?? 0,
      kind: numStr ? "regular" : "extra",
      title: numStr ? null : label || null,
      volumeId: null,
      language: "en",
      pageCount: 0,
      releasedAt: null,
    });
  }
  return chapters.sort((a, b) => a.sortKey - b.sortKey);
}

export function parseWeebCentralPages(html: string): ReadingAsset[] {
  const assets: ReadingAsset[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<img[^>]+src="(https?:\/\/[^"]+)"[^>]*>/gi)) {
    const url = m[1];
    if (url.includes("/static/") || seen.has(url)) continue;
    seen.add(url);
    assets.push({
      index: assets.length,
      src: url,
      srcLow: null,
      width: 800,
      height: 1200,
      alt: `Página ${assets.length + 1}`,
      spread: false,
    });
  }
  return assets;
}

async function wcFetchText(url: string, hx = false, timeoutMs = 6000): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,*/*",
        Referer: `${WC_ORIGIN}/`,
        ...(hx ? { "HX-Request": "true" } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function findWeebCentralSeriesId(anilistId: number): Promise<string | null> {
  const cached = seriesCache.get(anilistId);
  if (cached !== undefined) return cached;

  const detail = await getMangaDetail(anilistId);
  if (!detail) {
    seriesCache.set(anilistId, null, CACHE_TTL_MISS);
    return null;
  }

  const { wantedNorms, queries } = extractMangaMatchData(detail);
  let matchedId: string | null = null;

  for (const q of queries) {
    const html = await wcFetchText(
      `${WC_ORIGIN}/search/data?text=${encodeURIComponent(q)}&sort=Best+Match&order=Ascending&official=Any&anime=Any&adult=Any&display_mode=Full+Display`,
      true,
      5500,
    );
    if (!html) continue;
    const candidates = parseWeebCentralSearchResults(html);
    const match = pickBestMangaMatch(
      candidates.map((c) => ({ id: c.id, slug: c.slug, titles: [c.title] })),
      wantedNorms,
    );
    if (match) {
      matchedId = match.id;
      break;
    }
  }

  seriesCache.set(anilistId, matchedId, matchedId ? CACHE_TTL_SERIES : CACHE_TTL_MISS);
  return matchedId;
}

export const weebCentralProvider: ChapterCatalogProvider & ChapterContentProvider = {
  info,

  hasSeries(key: string): boolean {
    return key.startsWith("anilist:");
  },

  async listEditions(key: string): Promise<MangaEdition[]> {
    return [{ id: "wc-en", seriesKey: key, language: "en", label: "Inglés (WeebCentral)", publisher: "WeebCentral", region: "US", readingDirection: "rtl" }];
  },

  async listChapters(key: string, opts?: { language?: string }): Promise<MangaChapter[]> {
    if (process.env.KAZE_WEEBCENTRAL_ENABLED === "0") return [];
    if (!key.startsWith("anilist:")) return [];
    if (opts?.language && opts.language !== "en") return [];
    const anilistId = Number.parseInt(key.replace("anilist:", ""), 10);
    if (!Number.isInteger(anilistId) || anilistId <= 0) return [];

    const cached = chaptersCache.get(anilistId);
    if (cached !== undefined) return cached;

    const seriesId = await findWeebCentralSeriesId(anilistId);
    if (!seriesId) {
      chaptersCache.set(anilistId, [], CACHE_TTL_MISS);
      return [];
    }

    const html = await wcFetchText(`${WC_ORIGIN}/series/${seriesId}/full-chapter-list`, true, 6500);
    if (!html) return [];
    const chapters = parseWeebCentralChapters(html, key);
    if (chapters.length) chaptersCache.set(anilistId, chapters, CACHE_TTL_CHAPTERS);
    return chapters;
  },

  async listVolumes(): Promise<MangaVolume[]> {
    return [];
  },

  async getPages(chapterId: string): Promise<ReadingAsset[]> {
    const ulid = decodeWeebCentralChapterId(chapterId);
    if (!ulid) return [];
    const cached = pagesCache.get(chapterId);
    if (cached !== undefined) return cached;

    const html = await wcFetchText(
      `${WC_ORIGIN}/chapters/${ulid}/images?is_prev=False&current_page=1&reading_style=long_strip`,
      true,
      7000,
    );
    if (!html) return [];
    const pages = parseWeebCentralPages(html);
    if (pages.length) pagesCache.set(chapterId, pages, CACHE_TTL_PAGES);
    return pages;
  },
};
