import { getMangaDetail } from "@/lib/anilist/manga-service";
import { BoundedTtlCache } from "@/lib/bounded-cache";
import { toClientProxyUrl, USER_AGENT } from "@/lib/media/providers/stream/http";
import type { MangaChapter, MangaEdition, MangaVolume, ReadingAsset } from "../catalog";
import { extractMangaMatchData, pickBestMangaMatch } from "./title-match";
import type { ChapterCatalogProvider, ChapterContentProvider, MangaProviderInfo } from "./types";

/**
 * Proveedor secundario de manga y manhwa en español: ManhwaWeb (manhwaweb.com).
 *
 * Cubre obras con licencia o huecos en MangaDex (sobre todo manhwas y mangas
 * populares como Pick Me Up o Kaoru Hana) mediante la API JSON pública de
 * api.manhwaweb.com. Sus capítulos usan el prefijo `mw~<slug>` y las imágenes
 * (`img1mw.xyz`) se sirven por el Worker con `Referer: https://manhwaweb.com/`.
 */

const MW_ORIGIN = "https://manhwaweb.com";
const MW_API = "https://api.manhwaweb.com";
const CACHE_TTL_SERIES = 24 * 60 * 60 * 1000;
const CACHE_TTL_MISS = 3 * 60 * 60 * 1000;
const CACHE_TTL_CHAPTERS = 60 * 60 * 1000;
const CACHE_TTL_PAGES = 30 * 60 * 1000;

const seriesCache = new BoundedTtlCache<number, string | null>(300, CACHE_TTL_SERIES);
const chaptersCache = new BoundedTtlCache<number, MangaChapter[]>(120, CACHE_TTL_CHAPTERS);
const pagesCache = new BoundedTtlCache<string, ReadingAsset[]>(100, CACHE_TTL_PAGES);

const info: MangaProviderInfo = {
  id: "manhwaweb",
  name: "ManhwaWeb (Español)",
  kind: "licensed",
  rights: "Respaldo automático en español para mangas y manhwas cuando faltan capítulos en el catálogo principal.",
};

interface MwLibraryItem {
  _id?: string;
  the_real_name?: string;
  name_esp?: string;
  _erotico?: string;
}

interface MwRawChapter {
  chapter?: number | string | null;
  link?: string | null;
  create?: number | null;
}

export function isManhwaWebChapterId(id: string): boolean {
  return String(id || "").startsWith("mw~");
}

export function encodeManhwaWebChapterId(linkOrSlug: string): string | null {
  const slug = String(linkOrSlug || "")
    .replace(/^https?:\/\/[^/]+\/leer\//i, "")
    .replace(/^\/+|\/+$/g, "");
  if (!slug || slug.includes("/") || slug.includes("..")) return null;
  return `mw~${slug}`;
}

export function decodeManhwaWebChapterId(chapterId: string): string | null {
  if (!isManhwaWebChapterId(chapterId)) return null;
  const slug = chapterId.slice(3).trim();
  if (!slug || slug.includes("/") || slug.includes("..")) return null;
  return slug;
}

export function parseManhwaWebChapters(raw: MwRawChapter[], seriesKey: string): MangaChapter[] {
  const byNumber = new Map<string, { ch: MangaChapter; created: number }>();
  for (const item of raw) {
    if (!item?.link) continue;
    const id = encodeManhwaWebChapterId(item.link);
    if (!id) continue;
    const num = item.chapter != null ? Number(item.chapter) : NaN;
    if (!Number.isFinite(num) || num < 0) continue;
    const numStr = String(num);
    const created = Number(item.create ?? 0);
    const existing = byNumber.get(numStr);
    if (existing && existing.created >= created) continue;

    byNumber.set(numStr, {
      created,
      ch: {
        id,
        seriesKey,
        editionId: "mw-es",
        number: numStr,
        sortKey: num,
        kind: "regular",
        title: null,
        volumeId: null,
        language: "es",
        pageCount: 0,
        releasedAt: created > 0 ? new Date(created).toISOString().slice(0, 10) : null,
      },
    });
  }
  return Array.from(byNumber.values())
    .map((entry) => entry.ch)
    .sort((a, b) => a.sortKey - b.sortKey);
}

export function mapManhwaWebPages(imgUrls: unknown): ReadingAsset[] {
  if (!Array.isArray(imgUrls)) return [];
  const seen = new Set<string>();
  const assets: ReadingAsset[] = [];
  for (const raw of imgUrls) {
    if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    assets.push({
      index: assets.length,
      src: toClientProxyUrl(raw, `${MW_ORIGIN}/`),
      srcLow: null,
      width: 800,
      height: 1200,
      alt: `Página ${assets.length + 1}`,
      spread: false,
    });
  }
  return assets;
}

async function mwFetchJson<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json", Referer: `${MW_ORIGIN}/` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function findManhwaWebId(anilistId: number): Promise<string | null> {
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
    const payload = await mwFetchJson<{ data?: MwLibraryItem[] }>(
      `${MW_API}/manhwa/library?buscar=${encodeURIComponent(q)}`,
      5000,
    );
    const items = (payload?.data ?? []).filter((item) => item._id && item._erotico !== "si");
    const match = pickBestMangaMatch(
      items.map((item) => ({
        id: item._id!,
        titles: [item.name_esp ?? "", item.the_real_name ?? ""].filter(Boolean),
      })),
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

export const manhwaWebProvider: ChapterCatalogProvider & ChapterContentProvider = {
  info,

  hasSeries(key: string): boolean {
    return key.startsWith("anilist:");
  },

  async listEditions(key: string): Promise<MangaEdition[]> {
    return [{ id: "mw-es", seriesKey: key, language: "es", label: "Español (ManhwaWeb)", publisher: "ManhwaWeb", region: "LATAM", readingDirection: "ltr" }];
  },

  async listChapters(key: string, opts?: { language?: string }): Promise<MangaChapter[]> {
    if (process.env.KAZE_MANHWAWEB_ENABLED === "0") return [];
    if (!key.startsWith("anilist:")) return [];
    if (opts?.language && !opts.language.startsWith("es")) return [];
    const anilistId = Number.parseInt(key.replace("anilist:", ""), 10);
    if (!Number.isInteger(anilistId) || anilistId <= 0) return [];

    const cached = chaptersCache.get(anilistId);
    if (cached !== undefined) return cached;

    const mwId = await findManhwaWebId(anilistId);
    if (!mwId) {
      chaptersCache.set(anilistId, [], CACHE_TTL_MISS);
      return [];
    }

    const data = await mwFetchJson<{ chapters?: MwRawChapter[] }>(`${MW_API}/manhwa/see/${encodeURIComponent(mwId)}`, 6000);
    if (!data?.chapters?.length) return [];
    const chapters = parseManhwaWebChapters(data.chapters, key);
    if (chapters.length) chaptersCache.set(anilistId, chapters, CACHE_TTL_CHAPTERS);
    return chapters;
  },

  async listVolumes(): Promise<MangaVolume[]> {
    return [];
  },

  async getPages(chapterId: string): Promise<ReadingAsset[]> {
    const slug = decodeManhwaWebChapterId(chapterId);
    if (!slug) return [];
    const cached = pagesCache.get(chapterId);
    if (cached !== undefined) return cached;

    const data = await mwFetchJson<{ img?: unknown }>(`${MW_API}/chapters/see_new/${encodeURIComponent(slug)}`, 6500);
    if (!data) return [];
    const pages = mapManhwaWebPages(data.img);
    if (pages.length) pagesCache.set(chapterId, pages, CACHE_TTL_PAGES);
    return pages;
  },
};
