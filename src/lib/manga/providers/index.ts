import type { MangaChapter, ReadingAvailability } from "../catalog";
import { demoMangaProvider } from "./demo";
import { mangaDexProvider } from "./mangadex";
import { isMangaPillChapterId, mangaPillProvider } from "./mangapill";
import { officialLinksProvider } from "./official-links";
import type { AvailabilityInput, ChapterCatalogProvider, ChapterContentProvider } from "./types";

/**
 * Fusiona capítulos de MangaDex (prioridad español) con respaldo de MangaPill
 * (inglés completo) cuando MangaDex no tiene la obra o faltan capítulos
 * iniciales por DMCA / enlaces externos.
 */
export function mergeChapterCatalogs(primary: MangaChapter[], fallback: MangaChapter[]): MangaChapter[] {
  if (!fallback.length) return primary;
  if (!primary.length) return fallback;
  const coveredNumbers = new Set(
    primary
      .map((c) => (c.number ? Number.parseFloat(c.number) : NaN))
      .filter((n) => !Number.isNaN(n)),
  );
  const extras = fallback.filter((c) => {
    if (!c.number) return false;
    const n = Number.parseFloat(c.number);
    return !Number.isNaN(n) && !coveredNumbers.has(n);
  });
  return [...primary, ...extras].sort((a, b) => a.sortKey - b.sortKey);
}

function needsEarlyChapterFallback(chapters: MangaChapter[]): boolean {
  if (chapters.length === 0) return true;
  const numbered = chapters.filter((c) => c.kind === "regular" && c.sortKey > 0);
  if (!numbered.length) return true;
  const minChapter = Math.min(...numbered.map((c) => c.sortKey));
  return minChapter > 1.5;
}

export const anilistMangaProvider: ChapterCatalogProvider & ChapterContentProvider = {
  info: mangaDexProvider.info,
  hasSeries: (key) => mangaDexProvider.hasSeries(key),
  listEditions: (key) => mangaDexProvider.listEditions(key),
  async listChapters(key, opts) {
    const mdx = await mangaDexProvider.listChapters(key, opts);
    if (opts?.language && opts.language !== "en") return mdx;
    if (!needsEarlyChapterFallback(mdx)) return mdx;
    const mp = await mangaPillProvider.listChapters(key, opts).catch(() => []);
    return mergeChapterCatalogs(mdx, mp);
  },
  listVolumes: (key) => mangaDexProvider.listVolumes(key),
  getPages: (chapterId) =>
    isMangaPillChapterId(chapterId)
      ? mangaPillProvider.getPages(chapterId)
      : mangaDexProvider.getPages(chapterId),
};

/**
 * Provider registry. Connects KAZE Originals demo series and AniList multi-provider catalog.
 */
export const CATALOG_PROVIDERS: ChapterCatalogProvider[] = [demoMangaProvider, anilistMangaProvider];
export const CONTENT_PROVIDERS: ChapterContentProvider[] = [demoMangaProvider, anilistMangaProvider];

export function catalogFor(seriesKey: string) {
  return CATALOG_PROVIDERS.find((p) => p.hasSeries(seriesKey)) ?? null;
}

export function contentFor(seriesKey: string) {
  return CONTENT_PROVIDERS.find((p) => p.hasSeries(seriesKey)) ?? anilistMangaProvider;
}

/** Embedded (readable in KAZE) options first, then official external destinations. */
export function availabilityFor(input: AvailabilityInput): ReadingAvailability[] {
  return [...demoMangaProvider.availabilityFor(input), ...officialLinksProvider.availabilityFor(input)];
}

export { demoMangaProvider, officialLinksProvider, mangaDexProvider, mangaPillProvider };
export * from "./types";
