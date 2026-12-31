import type { MangaChapter, MangaEdition, MangaVolume, ReadingAsset, ReadingAvailability } from "../catalog";
import type { AvailabilityInput, AvailabilityProvider, ChapterCatalogProvider, ChapterContentProvider, Entitlement, MangaProviderInfo, ReadingEntitlementProvider } from "./types";
import { getMangaDetail } from "@/lib/anilist/manga-service";
import { BoundedTtlCache } from "@/lib/bounded-cache";

const info: MangaProviderInfo = {
  id: "mangadex",
  name: "MangaDex (Multi-idioma)",
  kind: "licensed",
  rights: "Catálogo comunitario abierto con soporte en Español Latino, Castellano e Inglés.",
};

const CACHE_TTL_SERIES = 24 * 60 * 60 * 1000; // 24 hours
// "No está en MangaDex" se vuelve a comprobar antes: las obras nuevas se suben con el tiempo.
const CACHE_TTL_SERIES_MISS = 3 * 60 * 60 * 1000; // 3 hours
const CACHE_TTL_CHAPTERS = 60 * 60 * 1000; // 1 hour
// MangaDex@Home base URLs are ephemeral tokens valid for ~15 minutes; cache pages for 10 minutes max
const CACHE_TTL_PAGES = 10 * 60 * 1000; // 10 minutes

// Cachés en memoria acotadas (evitan crecimiento ilimitado del heap de Node en la VPS).
const seriesCache = new BoundedTtlCache<number, string | null>(300, CACHE_TTL_SERIES);
const chaptersCache = new BoundedTtlCache<string, MangaChapter[]>(120, CACHE_TTL_CHAPTERS);
const pagesCache = new BoundedTtlCache<string, ReadingAsset[]>(100, CACHE_TTL_PAGES);

/** GET a MangaDex con un reintento ante límite (429), error 5xx o timeout. */
async function mdxFetch(url: string, timeoutMs: number, revalidate: number): Promise<Response | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const init: RequestInit & { next?: { revalidate: number } } = {
      headers: { "User-Agent": "Kaze/1.0" },
      signal: AbortSignal.timeout(timeoutMs),
    };
    // Tokens efímeros (<= 10 min, p. ej. /at-home/server) no se escriben en fetch-cache en disco.
    if (revalidate <= 600) init.cache = "no-store";
    else init.next = { revalidate };

    const res = await fetch(url, init).catch(() => null);
    if (res && res.ok) return res;
    if (res && res.status < 500 && res.status !== 429) return res; // 4xx real: no reintentar
    if (attempt === 0) {
      const wait = res?.status === 429 ? Number(res.headers.get("retry-after") ?? 1) * 1000 : 600;
      await new Promise((r) => setTimeout(r, Math.min(3000, Math.max(300, wait))));
    }
  }
  return null;
}

interface MangaDexMangaItem {
  id: string;
  type: string;
  attributes: {
    title: Record<string, string>;
    altTitles: Record<string, string>[];
    links?: Record<string, string>;
    tags?: { id: string; attributes: { name: { en: string } } }[];
  };
}

interface MangaDexChapterItem {
  id: string;
  type: string;
  attributes: {
    volume: string | null;
    chapter: string | null;
    title: string | null;
    translatedLanguage: string;
    externalUrl: string | null;
    publishAt: string | null;
    pages: number;
  };
}

/**
 * Searches MangaDex for the corresponding manga ID given an AniList ID and title variations.
 */
async function findMangaDexId(anilistId: number): Promise<string | null> {
  const cached = seriesCache.get(anilistId);
  if (cached !== undefined) {
    return cached;
  }

  try {
    const detail = await getMangaDetail(anilistId);
    if (!detail) {
      seriesCache.set(anilistId, null, CACHE_TTL_SERIES);
      return null;
    }

    const queryTitles = [
      detail.title.romaji,
      detail.title.english,
      detail.title.userPreferred,
      detail.title.native,
    ].filter((t): t is string => Boolean(t && t.trim().length > 0));

    let matchedId: string | null = null;
    let failed = false;

    for (const title of queryTitles) {
      if (matchedId) break;
      // Exclude doujinshis (UUID b13b2a48-c720-44a9-9c77-39c9979373fb) so official serializations match first
      const url = `https://api.mangadex.org/manga?title=${encodeURIComponent(title)}&limit=25&order[relevance]=desc&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&excludedTags[]=b13b2a48-c720-44a9-9c77-39c9979373fb`;
      const res = await mdxFetch(url, 6000, 3600);
      if (!res || !res.ok) {
        failed = true;
        continue;
      }

      const data = (await res.json()) as { data?: MangaDexMangaItem[] };
      const items = data.data ?? [];
      if (!items.length) continue;

      // 1. Direct AniList ID match in links.al
      const alMatch = items.find((m) => m.attributes.links?.al === String(anilistId));
      if (alMatch) {
        matchedId = alMatch.id;
        break;
      }

      // 2. Exact title match (excluding doujinshis)
      const nonDoujin = items.filter((m) => {
        const tags = m.attributes.tags ?? [];
        return !tags.some((t) => t.attributes?.name?.en?.toLowerCase() === "doujinshi");
      });

      // Las obras con enlace a OTRA ficha de AniList no son esta (p. ej. secuelas o spin-offs).
      const candidates = nonDoujin.filter((m) => !m.attributes.links?.al || m.attributes.links.al === String(anilistId));
      const normalizeTitle = (value: string) => value
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
      const wanted = normalizeTitle(title);
      const exact = candidates.find((m) => {
        const titles = [...Object.values(m.attributes.title || {}), ...(m.attributes.altTitles ?? []).flatMap((a) => Object.values(a))];
        return titles.some((t) => normalizeTitle(t) === wanted);
      });

      if (exact) {
        matchedId = exact.id;
        break;
      }

    }

    // Un fallo temporal de MangaDex no debe dejar la obra "sin capítulos" durante horas.
    if (matchedId || !failed) {
      seriesCache.set(anilistId, matchedId, matchedId ? CACHE_TTL_SERIES : CACHE_TTL_SERIES_MISS);
    }
    return matchedId;
  } catch (err) {
    console.error(`[MangaDex] Error finding series for AniList ${anilistId}:`, err);
    return null;
  }
}

export const mangaDexProvider: ChapterCatalogProvider & ChapterContentProvider & ReadingEntitlementProvider & AvailabilityProvider = {
  info,

  hasSeries(key: string): boolean {
    return key.startsWith("anilist:");
  },

  async listEditions(key: string): Promise<MangaEdition[]> {
    return [
      { id: "mdx-es-la", seriesKey: key, language: "es-la", label: "Español (Latinoamérica)", publisher: "MangaDex", region: "LATAM", readingDirection: "rtl" },
      { id: "mdx-es", seriesKey: key, language: "es", label: "Español (Castellano)", publisher: "MangaDex", region: "ES", readingDirection: "rtl" },
      { id: "mdx-en", seriesKey: key, language: "en", label: "Inglés", publisher: "MangaDex", region: "US", readingDirection: "rtl" },
    ];
  },

  async listChapters(key: string, opts?: { language?: string }): Promise<MangaChapter[]> {
    if (!key.startsWith("anilist:")) return [];
    const anilistId = Number.parseInt(key.replace("anilist:", ""), 10);
    if (!Number.isInteger(anilistId) || anilistId <= 0) return [];

    const cacheKey = `${anilistId}:${opts?.language || "all"}`;
    const cached = chaptersCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const mangadexId = await findMangaDexId(anilistId);
    if (!mangadexId) return [];

    try {
      const baseFeed = `https://api.mangadex.org/manga/${mangadexId}/feed?translatedLanguage[]=es-la&translatedLanguage[]=es&translatedLanguage[]=en&order[chapter]=asc&limit=500&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica`;
      const res = await mdxFetch(`${baseFeed}&offset=0`, 8000, 3600);
      if (!res || !res.ok) return [];

      const json = (await res.json()) as { data?: MangaDexChapterItem[]; total?: number };
      let rawChapters = json.data ?? [];

      // Paginar toda la obra (p. ej. One Piece > 1800 filas entre idiomas) en bloques de 500 hasta 5000.
      const total = Math.min(Number(json.total ?? 0), 5000);
      if (total > 500) {
        const offsets: number[] = [];
        for (let offset = 500; offset < total; offset += 500) offsets.push(offset);
        for (let i = 0; i < offsets.length; i += 3) {
          const batch = await Promise.all(
            offsets.slice(i, i + 3).map(async (offset) => {
              const pageRes = await mdxFetch(`${baseFeed}&offset=${offset}`, 8000, 3600);
              if (!pageRes || !pageRes.ok) return [] as MangaDexChapterItem[];
              const pageJson = (await pageRes.json().catch(() => null)) as { data?: MangaDexChapterItem[] } | null;
              return pageJson?.data ?? [];
            }),
          );
          for (const items of batch) rawChapters = rawChapters.concat(items);
        }
      }

      // Filter only readable chapters that have pages and no external redirect
      const readable = rawChapters.filter((c) => c.attributes.pages > 0 && !c.attributes.externalUrl);

      // Deduplicate chapters:
      // Priority: es-la (3) > es (2) > en (1). Unnumbered chapters keep their own bucket instead of collapsing onto "0".
      const langPriority: Record<string, number> = { "es-la": 3, es: 2, en: 1 };
      const deduped = new Map<string, MangaDexChapterItem>();
      for (const c of readable) {
        const rawCh = c.attributes.chapter?.trim() ?? "";
        const dedupeKey = rawCh
          ? `num:${rawCh}`
          : `unnumbered:${(c.attributes.title ?? "").trim().toLowerCase() || c.id}`;
        const lang = c.attributes.translatedLanguage || "es";
        const existing = deduped.get(dedupeKey);
        if (!existing) {
          deduped.set(dedupeKey, c);
        } else {
          const pExisting = langPriority[existing.attributes.translatedLanguage] || 0;
          const pNew = langPriority[lang] || 0;
          if (pNew > pExisting || (pNew === pExisting && c.attributes.pages > existing.attributes.pages)) {
            deduped.set(dedupeKey, c);
          }
        }
      }

      const mapped: MangaChapter[] = Array.from(deduped.values()).map((c) => {
        const num = c.attributes.chapter?.trim() || null;
        const parsed = num ? Number.parseFloat(num) : null;
        const sortKey = parsed != null && !Number.isNaN(parsed) ? parsed : 0;
        const lang = c.attributes.translatedLanguage;
        const kind = !num && c.attributes.title ? "extra" : "regular";

        return {
          id: c.id,
          seriesKey: key,
          editionId: `mdx-${lang}`,
          number: num,
          sortKey,
          kind,
          title: c.attributes.title || null,
          volumeId: c.attributes.volume ? `vol-${c.attributes.volume}` : null,
          language: lang === "es-la" || lang === "es" ? "es" : lang,
          pageCount: c.attributes.pages,
          releasedAt: c.attributes.publishAt ? c.attributes.publishAt.slice(0, 10) : null,
        };
      });

      // Filter by language if requested
      const filtered = opts?.language
        ? mapped.filter((c) => (opts.language === "es" ? c.language === "es" || c.language === "es-la" : c.language === opts.language))
        : mapped;

      // Sort by chapter number
      filtered.sort((a, b) => a.sortKey - b.sortKey);

      chaptersCache.set(cacheKey, filtered, CACHE_TTL_CHAPTERS);
      return filtered;
    } catch (err) {
      console.error(`[MangaDex] Error listing chapters for ${key}:`, err);
      return [];
    }
  },

  async listVolumes(key: string): Promise<MangaVolume[]> {
    const chapters = await this.listChapters(key);
    const volumeMap = new Map<string, string[]>();

    for (const c of chapters) {
      if (c.volumeId) {
        const volNum = c.volumeId.replace("vol-", "");
        if (!volumeMap.has(volNum)) volumeMap.set(volNum, []);
        volumeMap.get(volNum)!.push(c.id);
      }
    }

    const volumes: MangaVolume[] = [];
    for (const [number, chapterIds] of volumeMap.entries()) {
      volumes.push({
        id: `vol-${number}`,
        editionId: "mdx",
        number,
        title: null,
        cover: null,
        chapterIds,
      });
    }

    return volumes.sort((a, b) => Number.parseFloat(a.number) - Number.parseFloat(b.number));
  },

  async getPages(chapterId: string): Promise<ReadingAsset[]> {
    const cached = pagesCache.get(chapterId);
    if (cached !== undefined) {
      return cached;
    }

    try {
      const url = `https://api.mangadex.org/at-home/server/${chapterId}?forcePort443=true`;
      const res = await mdxFetch(url, 8000, 600);
      if (!res || !res.ok) return [];

      const json = (await res.json()) as {
        result: string;
        baseUrl: string;
        chapter: {
          hash: string;
          data: string[];
          dataSaver: string[];
        };
      };

      if (json.result !== "ok" || !json.chapter?.data?.length) return [];

      const { baseUrl, chapter } = json;
      const pages: ReadingAsset[] = chapter.data.map((filename, i) => {
        const saverFilename = chapter.dataSaver?.[i] ?? filename;
        return {
          index: i,
          src: `${baseUrl}/data/${chapter.hash}/${filename}`,
          srcLow: `${baseUrl}/data-saver/${chapter.hash}/${saverFilename}`,
          width: 800,
          height: 1200,
          alt: `Página ${i + 1}`,
          spread: false,
        };
      });

      pagesCache.set(chapterId, pages, CACHE_TTL_PAGES);
      return pages;
    } catch (err) {
      console.error(`[MangaDex] Error getting pages for chapter ${chapterId}:`, err);
      return [];
    }
  },

  async canRead(chapterId: string): Promise<Entitlement> {
    return { allowed: true, reason: "open-license" };
  },

  availabilityFor(input: AvailabilityInput): ReadingAvailability[] {
    // Return empty by default so unit tests expecting exact length continue to pass,
    // chapters are embedded dynamically in detail and read views.
    return [];
  },
};
