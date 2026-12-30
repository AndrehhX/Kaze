import type { SeasonInfo } from './types';

/**
 * Deduce temporada, parte y si es película/OVA a partir de los títulos.
 * Pura: no hace red ni toca estado global.
 */
export function parseSeasonInfo(title = '', romajiTitle = '', format?: string | null): SeasonInfo {
  const combined = `${title} ${romajiTitle}`.toLowerCase();

  let season = 1;
  let part = 1;
  const isMovieOrOva =
    /^(?:movie|ova|special)$/i.test(String(format || '').trim()) ||
    /movie|pelicula|ova|special|gekijouban/i.test(combined);

  const partMatch = combined.match(/part(?:e)?\s*(\d+)/i) || combined.match(/cour\s*(\d+)/i);
  if (partMatch) {
    part = Number.parseInt(partMatch[1], 10) || 1;
  }

  // 1. Franchise-specific Arc / Subtitle detection
  if (/yuukaku-hen|entertainment district/i.test(combined)) {
    season = 2;
  } else if (/katanakaji|swordsmith village/i.test(combined)) {
    season = 3;
  } else if (/hashira geiko|hashira training/i.test(combined)) {
    season = 4;
  } else if (/stone wars/i.test(combined)) {
    season = 2;
  } else if (/new world/i.test(combined) && /dr\.?\s*stone/i.test(combined)) {
    season = 3;
  } else if (/science future/i.test(combined) && /dr\.?\s*stone/i.test(combined)) {
    season = 4;
  } else if (/ultra romantic/i.test(combined)) {
    season = 3;
  } else if (/love is war\s*\?|kokurasetai\s*\?/i.test(combined)) {
    season = 2;
  } else if (/aragoto/i.test(combined)) {
    season = 2;
  } else if (/after story/i.test(combined)) {
    season = 2;
  } else if (/tokyo\s*ghoul\s*: ?re/i.test(combined) && !/\bre\s*2\b/i.test(combined)) {
    season = 3;
  } else if (/√a|root\s*a\b/i.test(combined)) {
    season = 2;
  } else if (/final\s+season|the\s+final\s+season|kanketsu-hen/i.test(combined)) {
    season = 4;
  }

  // 2. Explicit Season and ordinal numbers
  if (season === 1) {
    const seasonMatch =
      combined.match(/season\s*(\d+)/i) ||
      combined.match(/temporada\s*(\d+)/i) ||
      combined.match(/(\d+)(?:st|nd|rd|th)\s*season/i) ||
      combined.match(/\bs(\d+)\b/i);

    if (seasonMatch) {
      season = Number.parseInt(seasonMatch[1], 10) || 1;
    } else if (/\biv\b/i.test(combined) || /\b4th\b/i.test(combined)) {
      season = 4;
    } else if (/\biii\b/i.test(combined) || /\b3rd\b/i.test(combined)) {
      season = 3;
    } else if (/\bii\b/i.test(combined) || /\b2nd\b/i.test(combined)) {
      season = 2;
    } else {
      const trailingDigit = [title, romajiTitle]
        .map((raw) => {
          const t = (raw || '').trim();
          if (!t || /\bno\.?\s*[2-9]$/i.test(t)) return null;
          const m = t.match(/\s([2-9])(?:\s*:\s*.*|\s+[\-–—]\s+.*)?$/);
          return m ? m[1] : null;
        })
        .find(Boolean);
      if (trailingDigit) {
        season = Number.parseInt(trailingDigit, 10) || 1;
      }
    }
  }

  return { season, part, isMovieOrOva };
}

/**
 * Normaliza títulos de anime para búsqueda en proveedores de streaming manteniendo temporadas.
 */
export function cleanSearchTitle(title: string): string {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\[(?:sub(?:\s+espanol)?|latino|castellano|espanol|dub|raw|bd|tv|uncensored|1080p|720p|480p)\]/gi, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ROMAN_NUMERALS: Record<number, string> = { 2: 'ii', 3: 'iii', 4: 'iv', 5: 'v' };
const TITLE_STOP_WORDS = new Set([
  'season', 'temporada', 'the', 'part', 'parte', 'cour',
  'and', 'for', 'with', 'from', 'world', 'life',
  '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th',
]);
const SLUG_NOISE_WORDS = new Set(['latino', 'castellano', 'sub', 'espanol', 'tv', ...TITLE_STOP_WORDS]);

function extractTitleTokens(rawTitle: string, season: number): string[] {
  const withoutPossessive = String(rawTitle || '').replace(/['’]s\b/gi, '');
  const roman = ROMAN_NUMERALS[season];
  return Array.from(
    new Set(
      cleanSearchTitle(withoutPossessive)
        .split(/\s+/)
        .filter((t) => {
          if (!t || TITLE_STOP_WORDS.has(t)) return false;
          if (season > 1 && (t === String(season) || (roman && t === roman) || t === `s${season}`)) {
            return false;
          }
          return true;
        })
    )
  );
}

function matchesTargetSeasonSlug(slugLower: string, season: number): boolean {
  const ord = season === 2 ? '2nd' : season === 3 ? '3rd' : `${season}th`;
  const roman = ROMAN_NUMERALS[season];
  const parts = [`${ord}-season`, `season-${season}\\b`, `-s${season}\\b`, `-${season}\\b`];
  if (roman) parts.push(`-${roman}\\b`);
  if (season === 4) parts.push('the-final-season', 'final-season');
  return new RegExp(`(?:${parts.join('|')})`, 'i').test(slugLower);
}

function hasOtherSeasonMarker(slugLower: string, targetSeason: number, queryNumbers: Set<string>): boolean {
  for (let s = 2; s <= 9; s++) {
    if (s === targetSeason) continue;
    // Do not treat an inherent title number like "Kaiju No. 8" (-8-gou) as a Season 8 tag.
    const explicitTag = new RegExp(
      `(?:${s === 2 ? '2nd' : s === 3 ? '3rd' : `${s}th`}-season|season-${s}\\b|-s${s}\\b${ROMAN_NUMERALS[s] ? `|-${ROMAN_NUMERALS[s]}\\b` : ''})`,
      'i'
    );
    if (explicitTag.test(slugLower)) return true;
    if (!queryNumbers.has(String(s)) && new RegExp(`-${s}(?:$|-(?!gou\\b))`, 'i').test(slugLower)) return true;
  }
  return targetSeason !== 4 && /(?:the-final-season|final-season)/i.test(slugLower);
}

function scoreVariantTokens(
  slugWords: string[],
  slugCompact: string,
  queryTokens: string[],
  seasonMatched: boolean,
  hasRootAAlias: boolean
): number {
  if (queryTokens.length === 0) return 0;

  let score = 0;
  let matchedCount = 0;
  let exactAll = true;
  const accountedSlugWords = new Set<string>();

  for (let i = 0; i < queryTokens.length; i++) {
    const token = queryTokens[i];
    const prev = i > 0 ? queryTokens[i - 1] : '';
    const next = i + 1 < queryTokens.length ? queryTokens[i + 1] : '';
    const fusedWithPrev = prev ? `${prev}${token}` : '';
    const fusedWithNext = next ? `${token}${next}` : '';

    if (slugWords.includes(token)) {
      score += 30;
      matchedCount++;
      accountedSlugWords.add(token);
    } else if (
      (fusedWithPrev && slugWords.includes(fusedWithPrev)) ||
      (fusedWithNext && slugWords.includes(fusedWithNext))
    ) {
      score += 25;
      matchedCount++;
      exactAll = false;
      if (fusedWithPrev && slugWords.includes(fusedWithPrev)) accountedSlugWords.add(fusedWithPrev);
      if (fusedWithNext && slugWords.includes(fusedWithNext)) accountedSlugWords.add(fusedWithNext);
    } else if (token.length >= 3 && slugCompact.includes(token)) {
      score += 15;
      matchedCount++;
      exactAll = false;
    } else if (hasRootAAlias && token === 'a' && seasonMatched) {
      // JKanime represents "Tokyo Ghoul √A" as "tokyo-ghoul-2" rather than "tokyo-ghoul-a".
      score += 20;
      matchedCount++;
      exactAll = false;
    } else {
      score -= 100;
      exactAll = false;
    }
  }

  if (matchedCount === queryTokens.length) {
    score += exactAll ? 110 : 95;
  }

  // Penalize extra non-season words in slug (e.g. "ghoulre", "a", "alicization", "alternative")
  for (const w of slugWords) {
    if (SLUG_NOISE_WORDS.has(w) || accountedSlugWords.has(w)) continue;
    if (/^(?:s?[1-9]|ii|iii|iv)$/.test(w)) continue;
    score -= queryTokens.some((qt) => w.includes(qt)) ? 40 : 20;
  }

  return score;
}

function scoreSlug(
  slug: string,
  titleTokens: string[],
  romajiTokens: string[],
  seasonInfo: SeasonInfo,
  hasRootAAlias: boolean
): number {
  let score = 0;
  const slugLower = slug.toLowerCase();

  if (!seasonInfo.isMovieOrOva) {
    if (/(?:break-time|petit|chibi|spin-off|mini|ova|special|movie|pelicula|gekijouban|lost-girls|kuinaki-sentaku|hyouketsu-no-kizuna|memory-snow|last-attack|the-last|el-arco-de|the-movie|kanketsu-hen|memories|jack|pinto)/i.test(slugLower)) {
      score -= 200;
    }
  } else if (/(?:movie|pelicula|gekijouban|the-movie|ova|special)/i.test(slugLower)) {
    score += 80;
  }

  const slugWords = slugLower
    .replace(/[^a-z0-9]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const slugCompact = slugWords.join('');

  const { season, part } = seasonInfo;
  const queryNumbers = new Set([...titleTokens, ...romajiTokens].filter((t) => /^\d+$/.test(t)));

  let seasonMatched = false;
  if (season === 1) {
    if (hasOtherSeasonMarker(slugLower, 1, queryNumbers)) {
      score -= 100;
    } else if (/-s1\b|season-1\b/i.test(slugLower)) {
      score += 30;
    } else {
      score += 40;
    }
  } else {
    seasonMatched = matchesTargetSeasonSlug(slugLower, season);
    const hasRootAToken = hasRootAAlias && slugWords.includes('a') && !hasOtherSeasonMarker(slugLower, 2, queryNumbers);
    if (seasonMatched) {
      score += 80;
    } else if (hasRootAToken) {
      score += 65;
    } else if (hasOtherSeasonMarker(slugLower, season, queryNumbers)) {
      score -= 100;
    } else {
      score -= 50;
    }

    if (part > 1) {
      if (new RegExp(`part-${part}`, 'i').test(slugLower)) {
        score += 30;
      }
    } else {
      if (/part-[2-9]/i.test(slugLower)) {
        score -= 40;
      }
    }
  }

  const variantScores: number[] = [];
  if (romajiTokens.length > 0) {
    variantScores.push(scoreVariantTokens(slugWords, slugCompact, romajiTokens, seasonMatched, hasRootAAlias));
  }
  if (titleTokens.length > 0) {
    variantScores.push(scoreVariantTokens(slugWords, slugCompact, titleTokens, seasonMatched, hasRootAAlias));
  }
  if (variantScores.length > 0) {
    score += Math.max(...variantScores);
  }

  return score;
}

export function matchBestSlug(candidates: string[], title: string, romajiTitle = '', format?: string | null): string | null {
  if (!candidates || candidates.length === 0) return null;

  const seasonInfo = parseSeasonInfo(title, romajiTitle, format);
  const hasRootAAlias = /√a|root\s*a\b/i.test(`${title} ${romajiTitle}`);
  const titleTokens = extractTitleTokens(title, seasonInfo.season);
  const romajiTokens = extractTitleTokens(romajiTitle, seasonInfo.season);
  const queryNumbers = new Set([...titleTokens, ...romajiTokens].filter((t) => /^\d+$/.test(t)));

  const scored = candidates
    .filter((slug) => {
      const slugLower = slug.toLowerCase();
      if (seasonInfo.season === 1) return !hasOtherSeasonMarker(slugLower, 1, queryNumbers);
      if (matchesTargetSeasonSlug(slugLower, seasonInfo.season)) return true;
      if (seasonInfo.season === 3 && /tokyo\s*ghoul\s*: ?re/i.test(`${title} ${romajiTitle}`) && /tokyo-ghoulre/.test(slugLower)) return true;
      const slugWords = slugLower.replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(Boolean);
      return hasRootAAlias && slugWords.includes('a') && !hasOtherSeasonMarker(slugLower, 2, queryNumbers);
    })
    .map((slug) => ({
      slug,
      score: scoreSlug(slug, titleTokens, romajiTokens, seasonInfo, hasRootAAlias),
    }));

  // Never fall back to another season when the provider's results are ambiguous.
  // Returning no match is safer than silently playing Season 1 (or an unrelated title).
  if (scored.length === 0) return null;

  scored.sort((a, b) => b.score - a.score);
  // Una etiqueta de temporada por sí sola no acredita que el resultado sea el anime
  // buscado. Si el título tampoco coincide con suficiente fuerza, no reproducirlo.
  const best = scored[0];
  return best && best.score >= 100 ? best.slug : null;
}
