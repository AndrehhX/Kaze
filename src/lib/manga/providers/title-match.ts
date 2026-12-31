import type { MangaDetail } from "@/lib/anilist/manga-types";

/** Normaliza títulos de manga/manhwa para comparar sin acentos ni signos. */
export function normalizeMangaTitle(value: string): string {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export interface MangaMatchData {
  wantedTitles: string[];
  wantedNorms: string[];
  queries: string[];
}

export function extractMangaMatchData(detail: MangaDetail): MangaMatchData {
  const wantedTitles = [
    detail.title.english,
    detail.title.romaji,
    detail.title.userPreferred,
    ...(detail.synonyms ?? []),
  ].filter((t): t is string => Boolean(t && t.trim().length > 0));

  const wantedNorms = [...new Set(wantedTitles.map(normalizeMangaTitle).filter(Boolean))];
  const queries = [
    ...new Set(
      [detail.title.english, detail.title.romaji, ...(detail.synonyms ?? []).slice(0, 2)].filter(
        (q): q is string => Boolean(q?.trim()),
      ),
    ),
  ];

  return { wantedTitles, wantedNorms, queries };
}

export interface MangaTitleCandidate {
  titles: string[];
  slug?: string;
}

const SEQUEL_RE = /\b(?:sequel|part\s+\d+|side story|spin[\s-]?off|anthology|novel|doujinshi|2nd|ii|iii)\b/i;

/**
 * Elige la mejor coincidencia entre candidatos devueltos por un proveedor:
 * primero coincidencia exacta (título o slug), luego prefijo limpio cuando el
 * título tiene suficiente longitud para evitar falsos positivos (p. ej. "Pick Me Up"
 * vs "Pick Me Up, Infinite Gacha", sin confundirlo con "Pick Up Girls in a Dungeon").
 */
export function pickBestMangaMatch<T extends MangaTitleCandidate>(
  candidates: T[],
  wantedNorms: string[],
): T | null {
  if (!candidates.length || !wantedNorms.length) return null;

  for (const c of candidates) {
    const norms = c.titles.map(normalizeMangaTitle).filter(Boolean);
    if (norms.some((n) => wantedNorms.includes(n))) return c;
  }

  for (const c of candidates) {
    if (!c.slug) continue;
    const slugNorm = normalizeMangaTitle(c.slug);
    if (slugNorm && wantedNorms.includes(slugNorm)) return c;
  }

  for (const c of candidates) {
    const norms = c.titles.map(normalizeMangaTitle).filter(Boolean);
    for (const w of wantedNorms) {
      if (w.length < 8) continue;
      if (norms.some((n) => n.startsWith(`${w} `) && !SEQUEL_RE.test(n.slice(w.length)))) {
        return c;
      }
    }
  }

  return null;
}
