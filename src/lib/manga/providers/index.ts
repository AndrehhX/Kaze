import type { MangaChapter, ReadingAvailability } from "../catalog";
import { demoMangaProvider } from "./demo";
import { mangaDexProvider } from "./mangadex";
import { isMangaPillChapterId, mangaPillProvider } from "./mangapill";
import { isManhwaWebChapterId, manhwaWebProvider } from "./manhwaweb";
import { isWeebCentralChapterId, weebCentralProvider } from "./weebcentral";
import { officialLinksProvider } from "./official-links";
import type { AvailabilityInput, ChapterCatalogProvider, ChapterContentProvider } from "./types";

function langRank(lang?: string): number {
  return lang?.toLowerCase().startsWith("es") ? 2 : 1;
}

/**
 * Fusiona capítulos priorizando Español (`es` / `es-la`) sobre Inglés (`en`) para
 * el mismo número de capítulo y rellenando huecos (p. ej. falta Cap. 1 o capítulos
 * intermedios por DMCA/licencia) con fuentes secundarias.
 */
export function mergeChapterCatalogs(primary: MangaChapter[], fallback: MangaChapter[]): MangaChapter[] {
  if (!fallback.length) return primary;
  if (!primary.length) return fallback;

  const byKey = new Map<string, MangaChapter>();
  const extras: MangaChapter[] = [];
  const keyFor = (c: MangaChapter) => {
    if (!c.number) return null;
    const n = Number.parseFloat(c.number);
    return Number.isNaN(n) ? null : `n:${n}`;
  };

  for (const c of primary) {
    const k = keyFor(c);
    if (!k) {
      extras.push(c);
      continue;
    }
    const cur = byKey.get(k);
    if (!cur || langRank(c.language) > langRank(cur.language)) byKey.set(k, c);
  }

  for (const c of fallback) {
    const k = keyFor(c);
    if (!k) continue;
    const cur = byKey.get(k);
    if (!cur || langRank(c.language) > langRank(cur.language)) byKey.set(k, c);
  }

  return [...Array.from(byKey.values()), ...extras].sort((a, b) => a.sortKey - b.sortKey);
}

/** Detecta catálogo vacío, sin capítulo 1 o con huecos importantes entre capítulos. */
export function hasChapterGaps(chapters: MangaChapter[]): boolean {
  const regularInts = new Set(
    chapters
      .filter((c) => c.kind === "regular" && c.sortKey >= 1)
      .map((c) => Math.floor(c.sortKey)),
  );
  if (regularInts.size === 0) return true;
  const min = Math.min(...regularInts);
  if (min > 1) return true;
  const max = Math.max(...regularInts);
  return max >= 5 && regularInts.size < max * 0.75;
}

export const anilistMangaProvider: ChapterCatalogProvider & ChapterContentProvider = {
  info: mangaDexProvider.info,
  hasSeries: (key) => mangaDexProvider.hasSeries(key),
  listEditions: (key) => mangaDexProvider.listEditions(key),
  async listChapters(key, opts) {
    const mdx = await mangaDexProvider.listChapters(key, opts);
    if (opts?.language && opts.language !== "en" && !opts.language.startsWith("es")) return mdx;

    let merged = mdx;
    const esChapters = merged.filter((c) => c.language.startsWith("es"));

    // 1. Prioridad español: si no hay capítulos en español o tienen huecos (como Kaoru Hana o Pick Me Up),
    // consultar ManhwaWeb en español antes de caer a fuentes en inglés.
    if (opts?.language !== "en" && hasChapterGaps(esChapters)) {
      const mw = await manhwaWebProvider.listChapters(key, opts).catch(() => []);
      merged = mergeChapterCatalogs(merged, mw);
    }

    // 2. Respaldo en inglés (MangaPill + WeebCentral) solo si aún faltan capítulos iniciales o hay huecos.
    if (opts?.language !== "es" && opts?.language !== "es-la" && hasChapterGaps(merged)) {
      const [mpRes, wcRes] = await Promise.allSettled([
        mangaPillProvider.listChapters(key, opts),
        weebCentralProvider.listChapters(key, opts),
      ]);
      if (mpRes.status === "fulfilled") merged = mergeChapterCatalogs(merged, mpRes.value);
      if (wcRes.status === "fulfilled") merged = mergeChapterCatalogs(merged, wcRes.value);
    }

    return opts?.language?.startsWith("es")
      ? merged.filter((c) => c.language.startsWith("es"))
      : opts?.language === "en"
        ? merged.filter((c) => c.language === "en")
        : merged;
  },
  listVolumes: (key) => mangaDexProvider.listVolumes(key),
  getPages(chapterId) {
    if (isManhwaWebChapterId(chapterId)) return manhwaWebProvider.getPages(chapterId);
    if (isWeebCentralChapterId(chapterId)) return weebCentralProvider.getPages(chapterId);
    if (isMangaPillChapterId(chapterId)) return mangaPillProvider.getPages(chapterId);
    return mangaDexProvider.getPages(chapterId);
  },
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

export { demoMangaProvider, officialLinksProvider, mangaDexProvider, manhwaWebProvider, mangaPillProvider, weebCentralProvider };
export * from "./types";
