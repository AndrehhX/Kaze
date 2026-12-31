import { getMangaDetail } from "@/lib/anilist/manga-service";
import { BoundedTtlCache } from "@/lib/bounded-cache";
import { toClientProxyUrl, USER_AGENT } from "@/lib/media/providers/stream/http";
import { parseChapterNumber, type MangaChapter, type MangaEdition, type MangaVolume, type ReadingAsset } from "../catalog";
import type { ChapterCatalogProvider, ChapterContentProvider, MangaProviderInfo } from "./types";

/**
 * Proveedor secundario de manga: MangaPill (mangapill.com).
 *
 * Cubre series licenciadas cuyos capítulos iniciales faltan en MangaDex por
 * DMCA o enlaces externos (MangaPlus). Sus capítulos se identifican con el
 * prefijo seguro de ruta `mp~<dir>~<slug>` y sus imágenes se sirven por el
 * Worker de proxy con `Referer: https://mangapill.com/`.
 */

const MANGAPILL_ORIGIN = "https://mangapill.com";
const CACHE_TTL_SERIES = 24 * 60 * 60 * 1000;
const CACHE_TTL_MISS = 3 * 60 * 60 * 1000;
const CACHE_TTL_CHAPTERS = 60 * 60 * 1000;
const CACHE_TTL_PAGES = 30 * 60 * 1000;

const seriesCache = new BoundedTtlCache<number, string | null>(300, CACHE_TTL_SERIES);
const chaptersCache = new BoundedTtlCache<number, MangaChapter[]>(120, CACHE_TTL_CHAPTERS);
const pagesCache = new BoundedTtlCache<string, ReadingAsset[]>(100, CACHE_TTL_PAGES);

const info: MangaProviderInfo = {
  id: "mangapill",
  name: "MangaPill (Inglés)",
  kind: "licensed",
  rights: "Respaldo automático en inglés cuando el catálogo principal carece de capítulos.",
};

export function isMangaPillChapterId(id: string): boolean {
  return String(id || "").startsWith("mp~");
}

export function encodeMangaPillChapterId(path: string): string {
  const clean = path.replace(/^\/chapters\//i, "").replace(/^\/+|\/+$/g, "");
  return `mp~${clean.replace(/\//g, "~")}`;
}

export function decodeMangaPillChapterId(chapterId: string): string | null {
  if (!isMangaPillChapterId(chapterId)) return null;
  const parts = chapterId.slice(3).split("~").filter(Boolean);
  if (parts.length < 2) return null;
  return `/chapters/${parts[0]}/${parts.slice(1).join("-")}`;
}

function normalizeTitle(value: string): string {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function parseMangaPillSearchResults(html: string): Array<{ path: string; title: string }> {
  const results: Array<{ path: string; title: string }> = [];
  const seen = new Set<string>();
  const blockRe = /<a[^>]+href="(\/manga\/\d+\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(blockRe)) {
    const path = m[1];
    if (seen.has(path)) continue;
    const rawText = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!rawText) continue;
    seen.add(path);
    results.push({ path, title: rawText });
  }
  return results;
}

export function parseMangaPillChapters(html: string, seriesKey: string): MangaChapter[] {
  const chapters: MangaChapter[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a[^>]+href="(\/chapters\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1];
    const label = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const id = encodeMangaPillChapterId(href);
    if (seen.has(id)) continue;
    seen.add(id);
    const numParsed = parseChapterNumber(label);
    const numStr = numParsed != null ? String(numParsed) : null;
    chapters.push({
      id,
      seriesKey,
      editionId: "mp-en",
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

export function parseMangaPillPages(html: string): ReadingAsset[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<img[^>]+data-src="(https?:\/\/[^"]+)"[^>]*>/gi)) {
    const url = m[1];
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls.map((url, index) => ({
    index,
    src: toClientProxyUrl(url, `${MANGAPILL_ORIGIN}/`),
    srcLow: null,
    width: 800,
    height: 1200,
    alt: `Página ${index + 1}`,
    spread: false,
  }));
}

async function mpFetchText(url: string, timeoutMs = 6000): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*", Referer: `${MANGAPILL_ORIGIN}/` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function findMangaPillPath(anilistId: number): Promise<string | null> {
  const cached = seriesCache.get(anilistId);
  if (cached !== undefined) return cached;

  const detail = await getMangaDetail(anilistId);
  if (!detail) {
    seriesCache.set(anilistId, null, CACHE_TTL_MISS);
    return null;
  }

  const wantedTitles = [
    detail.title.english,
    detail.title.romaji,
    detail.title.userPreferred,
    ...(detail.synonyms ?? []),
  ].filter((t): t is string => Boolean(t && t.trim().length > 0));
  const wantedNorms = [...new Set(wantedTitles.map(normalizeTitle).filter(Boolean))];
  const queries = [...new Set([detail.title.english, detail.title.romaji].filter((q): q is string => Boolean(q?.trim())))];

  let matchedPath: string | null = null;
  for (const q of queries) {
    const html = await mpFetchText(`${MANGAPILL_ORIGIN}/search?q=${encodeURIComponent(q)}`, 5500);
    if (!html) continue;
    const candidates = parseMangaPillSearchResults(html);
    const exact = candidates.find((c) => wantedNorms.includes(normalizeTitle(c.title)));
    if (exact) {
      matchedPath = exact.path;
      break;
    }
    const slugMatch = candidates.find((c) => {
      const slugNorm = normalizeTitle(c.path.replace(/^\/manga\/\d+\//, ""));
      return wantedNorms.some((w) => slugNorm === w);
    });
    if (slugMatch) {
      matchedPath = slugMatch.path;
      break;
    }
  }

  seriesCache.set(anilistId, matchedPath, matchedPath ? CACHE_TTL_SERIES : CACHE_TTL_MISS);
  return matchedPath;
}

export const mangaPillProvider: ChapterCatalogProvider & ChapterContentProvider = {
  info,

  hasSeries(key: string): boolean {
    return key.startsWith("anilist:");
  },

  async listEditions(key: string): Promise<MangaEdition[]> {
    return [{ id: "mp-en", seriesKey: key, language: "en", label: "Inglés (MangaPill)", publisher: "MangaPill", region: "US", readingDirection: "rtl" }];
  },

  async listChapters(key: string, opts?: { language?: string }): Promise<MangaChapter[]> {
    if (!key.startsWith("anilist:")) return [];
    if (opts?.language && opts.language !== "en") return [];
    const anilistId = Number.parseInt(key.replace("anilist:", ""), 10);
    if (!Number.isInteger(anilistId) || anilistId <= 0) return [];

    const cached = chaptersCache.get(anilistId);
    if (cached !== undefined) return cached;

    const path = await findMangaPillPath(anilistId);
    if (!path) {
      chaptersCache.set(anilistId, [], CACHE_TTL_MISS);
      return [];
    }

    const html = await mpFetchText(`${MANGAPILL_ORIGIN}${path}`, 6500);
    if (!html) return [];
    const chapters = parseMangaPillChapters(html, key);
    if (chapters.length) chaptersCache.set(anilistId, chapters, CACHE_TTL_CHAPTERS);
    return chapters;
  },

  async listVolumes(): Promise<MangaVolume[]> {
    return [];
  },

  async getPages(chapterId: string): Promise<ReadingAsset[]> {
    const path = decodeMangaPillChapterId(chapterId);
    if (!path) return [];
    const cached = pagesCache.get(chapterId);
    if (cached !== undefined) return cached;

    const html = await mpFetchText(`${MANGAPILL_ORIGIN}${path}`, 7000);
    if (!html) return [];
    const pages = parseMangaPillPages(html);
    if (pages.length) pagesCache.set(chapterId, pages, CACHE_TTL_PAGES);
    return pages;
  },
};
