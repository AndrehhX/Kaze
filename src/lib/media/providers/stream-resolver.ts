import { isMalIdDubbedInSpanish, resolveMalId, VERIFIED_LATINO_DUB_MAP } from '../dub-catalog';
import { isProviderAvailable, recordProviderOutcome } from '../circuit-breaker';
import { fetchAniSkipMarkers } from '../aniskip';
import type { MediaAsset, ServerOption, TimingMarker } from '../types';
import { BoundedTtlCache } from '@/lib/bounded-cache';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const PROXY_BASE = process.env.NEXT_PUBLIC_STREAM_PROXY_URL || 'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy';

export type DirectMediaProvider = 'zilla-hls' | 'jkanime-hls' | 'okru' | 'mp4upload' | 'yourupload';
const DIRECT_PROVIDER_HOSTS: Record<DirectMediaProvider, string[]> = {
  'zilla-hls': ['zilla-networks.com'],
  'jkanime-hls': ['jkanime.net', 'jkdesa.com', 'ducvomes.com', 'playmudos.com', 'mcloud.to', 'vizcloud.online', 'rapid-cloud.co', 'bunnycdn.com', 'rabbitstream.net'],
  okru: ['ok.ru', 'okcdn.ru', 'odnoklassniki.ru'],
  mp4upload: ['mp4upload.com'],
  yourupload: ['yourupload.com'],
};

/** Pure routing helper; opt-in is server-side and empty by default. */
export function getClientMediaUrl(input: {
  provider: DirectMediaProvider;
  targetUrl: string;
  referer?: string;
  origin?: string;
}, enabledProviders = process.env.ORUNEI_DIRECT_MEDIA_PROVIDERS || ''): string {
  const enabled = new Set(enabledProviders.split(',').map((value) => value.trim().toLowerCase()).filter(Boolean));
  try {
    const target = new URL(input.targetUrl);
    const allowedHost = DIRECT_PROVIDER_HOSTS[input.provider].some((host) => target.hostname === host || target.hostname.endsWith(`.${host}`));
    if (enabled.has(input.provider) && allowedHost && target.protocol === 'https:') return input.targetUrl;
  } catch {
    // Keep malformed and non-HTTPS targets behind existing proxy policy.
  }
  return toClientProxyUrl(input.targetUrl, input.referer, input.origin);
}

/**
 * Genera la URL relativa para que el cliente acceda a través del proxy seguro de Next.js.
 */
function toClientProxyUrl(targetUrl: string, referer = '', origin = ''): string {
  const p = new URLSearchParams({ url: targetUrl });
  if (referer) p.set('referer', referer);
  if (origin) p.set('origin', origin);
  const basePath = targetUrl.includes('.m3u8') ? `${PROXY_BASE}/stream.m3u8` : PROXY_BASE;
  return `${basePath}?${p.toString()}`;
}

export interface StreamResolutionOptions {
  anilistId: number;
  malId?: number | null;
  title: string;
  titleRomaji?: string;
  format?: string | null;
  episodeNumber: number;
  preferredAudio?: 'latino' | 'castellano' | 'sub';
  preferredServer?: 'fast' | 'clean';
  codecPreference?: 'av1' | 'h264';
}

export interface ResolvedStream {
  asset: MediaAsset;
  serverName: string;
  audioLanguage: 'es-419' | 'es-ES' | 'ja';
  quality: string;
  serverType?: 'fast' | 'clean';
  availableServers?: ServerOption[];
}

export interface SeasonInfo {
  season: number;
  part: number;
  isMovieOrOva: boolean;
}

/**
 * Detecta la temporada y parte a partir del título en inglés o romaji.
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
function cleanSearchTitle(title: string): string {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\[.*?\]/g, '')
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

  const scored = candidates.map((slug) => ({
    slug,
    score: scoreSlug(slug, titleTokens, romajiTokens, seasonInfo, hasRootAAlias),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.slug || candidates[0];
}

function generateProviderSlugs(
  malId: string | number | null,
  animeTitle: string,
  romajiTitle = '',
  format?: string | null
): string[] {
  const malKey = malId ? String(malId) : '';
  const verified = malKey ? VERIFIED_LATINO_DUB_MAP[malKey]?.slug : null;

  const seasonInfo = parseSeasonInfo(animeTitle, romajiTitle, format);
  const hasRootAAlias = /√a|root\s*a\b/i.test(`${animeTitle} ${romajiTitle}`);
  const cleanRomaji = romajiTitle ? cleanSearchTitle(romajiTitle).replace(/\s+/g, '-') : '';
  const cleanTitle = cleanSearchTitle(animeTitle).replace(/\s+/g, '-');
  const stripTrailingSeason = (slug: string) => {
    let base = slug.replace(
      /(?:-\d+(?:st|nd|rd|th)-season|-season-\d+|-s\d+|-part-\d+|-cour-\d+|-(?:ii|iii|iv)|-[2-9])$/gi,
      ''
    );
    if (hasRootAAlias) {
      base = base.replace(/(?:-root-a|-a)$/i, '');
    }
    return base.trim();
  };
  const baseRomaji = stripTrailingSeason(cleanRomaji);
  const baseTitle = stripTrailingSeason(cleanTitle);

  const rawList: (string | null | undefined)[] = [verified ? `${verified}-tv` : null, verified];

  if (seasonInfo.season > 1) {
    const s = seasonInfo.season;
    const ord = s === 2 ? '2nd' : s === 3 ? '3rd' : `${s}th`;
    if (cleanRomaji && cleanRomaji !== baseRomaji) {
      rawList.push(cleanRomaji);
    }
    if (baseRomaji) {
      if (seasonInfo.part > 1) {
        rawList.push(`${baseRomaji}-${ord}-season-part-${seasonInfo.part}`);
        rawList.push(`${baseRomaji}-season-${s}-part-${seasonInfo.part}`);
      }
      rawList.push(`${baseRomaji}-${ord}-season`);
      rawList.push(`${baseRomaji}-season-${s}`);
      rawList.push(`${baseRomaji}-${s}`);
    }
    if (cleanTitle && cleanTitle !== baseTitle) {
      rawList.push(cleanTitle);
    }
    if (baseTitle) {
      if (seasonInfo.part > 1) {
        rawList.push(`${baseTitle}-season-${s}-part-${seasonInfo.part}`);
      }
      rawList.push(`${baseTitle}-season-${s}`);
      rawList.push(`${baseTitle}-${ord}-season`);
      rawList.push(`${baseTitle}-${s}`);
    }
  } else if (seasonInfo.isMovieOrOva) {
    if (cleanRomaji) {
      rawList.push(`${cleanRomaji}-movie`);
      rawList.push(cleanRomaji);
      rawList.push(baseRomaji);
    }
    if (cleanTitle) {
      rawList.push(`${cleanTitle}-movie`);
      rawList.push(cleanTitle);
      rawList.push(baseTitle);
    }
  } else {
    // Season 1
    if (cleanRomaji) {
      rawList.push(`${cleanRomaji}-tv`);
      rawList.push(cleanRomaji);
      rawList.push(baseRomaji);
    }
    if (cleanTitle) {
      rawList.push(`${cleanTitle}-tv`);
      rawList.push(cleanTitle);
      rawList.push(baseTitle);
    }
  }

  const result: string[] = [];
  for (const item of rawList) {
    if (!item) continue;
    result.push(item);
    if (item.includes('re-zero')) {
      result.push(item.replace(/re-zero/g, 'rezero'));
    }
    if (/-re(?=$|-)/.test(item)) {
      result.push(item.replace(/-re(?=$|-)/g, 're'));
    }
  }

  return Array.from(new Set(result));
}

/**
 * Slugs pre-verificados para Latanime (0ms overhead).
 */
const VERIFIED_LATANIME_SLUGS: Record<string, string> = {
  '44511:latino': 'chainsaw-man-latino',
  '44511:castellano': 'chainsaw-man-castellano',
  '40748:latino': 'jujutsu-kaisen-latino',
  '51009:latino': 'jujutsu-kaisen-s2-latino',
  '51009:castellano': 'jujutsu-kaisen-s2-castellano',
  '52299:latino': 'solo-leveling-latino',
  '52299:castellano': 'solo-leveling-castellano',
  '52991:latino': 'frieren-mas-alla-del-final-del-viaje-latino',
  '52991:castellano': 'frieren-tras-finalizar-el-viaje-castellano',
  '1535:latino': 'death-note-latino',
  '1535:castellano': 'death-note-castellano',
  '21:latino': 'one-piece-latino',
  '31964:latino': 'boku-no-hero-academia-s1-latino',
  '31964:castellano': 'boku-no-hero-academia-castellano',
  '38000:latino': 'kimetsu-no-yaiba-latino',
  '20:latino': 'naruto-latino',
  '269:latino': 'bleach-latino',
  '30694:latino': 'dragon-ball-super-latino',
  '31240:latino': 'rezero-kara-hajimeru-isekai-seikatsu-latino',
  '50273:latino': 'spy-x-family-latino',
  '34572:latino': 'black-clover-latino',
  '54595:latino': 'dandadan-latino',
  '16498:latino': 'shingeki-no-kyojin-latino',
  '16498:castellano': 'shingeki-no-kyojin-castellano',
};

const VERIFIED_ANIMEAV1_SLUGS: Record<string, string> = {
  'chainsaw man': 'chainsaw-man',
  're zero': 'rezero-kara-hajimeru-isekai-seikatsu',
  'rezero': 'rezero-kara-hajimeru-isekai-seikatsu',
  'rezero kara hajimeru isekai seikatsu': 'rezero-kara-hajimeru-isekai-seikatsu',
  're:zero': 'rezero-kara-hajimeru-isekai-seikatsu',
  're zero starting life in another world': 'rezero-kara-hajimeru-isekai-seikatsu',
  'jujutsu kaisen': 'jujutsu-kaisen',
  'solo leveling': 'ore-dake-level-up-na-ken',
  'dandadan': 'dandadan',
  'frieren': 'sousou-no-frieren',
  'kimetsu no yaiba': 'kimetsu-no-yaiba',
  'demon slayer': 'kimetsu-no-yaiba',
  'shingeki no kyojin': 'shingeki-no-kyojin',
  'attack on titan': 'shingeki-no-kyojin',
  'one piece': 'one-piece',
  'boku no hero academia': 'boku-no-hero-academia',
  'my hero academia': 'boku-no-hero-academia',
  'oshi no ko': 'oshi-no-ko',
  'death note': 'death-note',
  'naruto': 'naruto',
  'bleach': 'bleach',
  'dragon ball super': 'dragon-ball-super',
  'spy x family': 'spy-x-family',
  'black clover': 'black-clover',
  'mashle': 'mashle',
  'overlord': 'overlord',
  'horimiya': 'horimiya',
  'dr stone': 'dr-stone',
  'vinland saga': 'vinland-saga',
  'kaiju no 8': 'kaijuu-8-gou',
};

const SLUG_CACHE_TTL_MS = 12 * 3600_000;
const av1SlugCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);

async function resolveAnimeAV1Slug(animeTitle: string, romajiTitle = '', format?: string | null): Promise<string | null> {
  const cacheKey = `${animeTitle}:${romajiTitle || ''}:${format || ''}`;
  const cached = av1SlugCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const seasonInfo = parseSeasonInfo(animeTitle, romajiTitle, format);

  // Si es temporada 1 TV, verificar lista fija
  if (seasonInfo.season === 1 && !seasonInfo.isMovieOrOva) {
    const clean = cleanSearchTitle(animeTitle);
    for (const [key, slug] of Object.entries(VERIFIED_ANIMEAV1_SLUGS)) {
      if (clean === key) {
        av1SlugCache.set(cacheKey, slug);
        return slug;
      }
    }
  }

  const queries = Array.from(new Set([
    romajiTitle ? cleanSearchTitle(romajiTitle) : null,
    cleanSearchTitle(animeTitle),
  ])).filter(Boolean) as string[];

  for (const q of queries) {
    try {
      const res = await fetch(`https://animeav1.com/catalogo?search=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const html = await res.text();
        const allMatches = Array.from(html.matchAll(/\/media\/([a-zA-Z0-9_\-]+)/g)).map((m) => m[1]);
        const unique = Array.from(new Set(allMatches));
        if (unique.length > 0) {
          const best = matchBestSlug(unique, animeTitle, romajiTitle, format);
          if (best) {
            av1SlugCache.set(cacheKey, best);
            return best;
          }
        }
      }
    } catch {
      // try next query
    }
  }

  const fallbackSlug = (romajiTitle ? cleanSearchTitle(romajiTitle) : cleanSearchTitle(animeTitle)).replace(/\s+/g, '-');
  av1SlugCache.set(cacheKey, fallbackSlug);
  return fallbackSlug;
}

/**
 * Proveedor 0: AnimeAV1 (HLS Multi-Audio 1080p Ultra HD y MP4Upload 1080p Limpio en Sub Español y Audio Latino).
 */
async function resolveFromAnimeAV1(
  animeTitle: string,
  episode: number,
  preferredAudio: 'sub' | 'latino' | 'castellano' = 'sub',
  romajiTitle = '',
  preferredServer: 'fast' | 'clean' = 'fast',
  format?: string | null
): Promise<ResolvedStream | null> {
  const slug = await resolveAnimeAV1Slug(animeTitle, romajiTitle, format);
  if (!slug) return null;

  const epUrl = `https://animeav1.com/media/${slug}/${episode}`;
  try {
    const res = await fetch(epUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;

    const html = await res.text();
    const isDub = preferredAudio === 'latino' || preferredAudio === 'castellano';

    const dubBlock = html.match(/DUB:\s*(\[[^\]]*\])/)?.[1] || '';
    const subBlock = html.match(/SUB:\s*(\[[^\]]*\])/)?.[1] || '';

    // Estricta segregación: DUB solo usa bloque DUB (Audio Español), SUB solo usa bloque SUB (Audio Japonés)
    const targetBlocks = isDub
      ? [{ block: dubBlock, isDubAudio: true }]
      : [{ block: subBlock, isDubAudio: false }];

    for (const { block, isDubAudio } of targetBlocks) {
      if (!block) continue;

      const zillaMatch = block.match(/player\.zilla-networks\.com\/play\/([a-zA-Z0-9]+)/);
      const mp4Match = block.match(/mp4upload\.com\/embed-([a-zA-Z0-9]+)\.html/i) || block.match(/mp4upload\.com\/(?:embed\/)?([a-zA-Z0-9]+)/i);
      const yourUploadMatch = block.match(/yourupload\.com\/embed\/([a-zA-Z0-9]+)/i);

      // Si el usuario seleccionó "Servidor Limpio" (máxima pureza Full HD sin marcas):
      if (preferredServer === 'clean') {
        // 1. MP4Upload 1080p AV1/H.264 directo sin marcas
        if (mp4Match?.[1]) {
          const direct = await extractMP4Upload(`https://www.mp4upload.com/embed-${mp4Match[1]}.html`);
          if (direct) {
            return {
              serverName: `1080p HD Limpio (${isDubAudio ? 'Audio Latino' : 'Sub Español'})`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-mp4-${episode}-${isDubAudio ? 'dub' : 'sub'}`,
                kind: 'mp4',
                src: getClientMediaUrl({ provider: 'mp4upload', targetUrl: direct, referer: 'https://www.mp4upload.com/' }),
                subtitles: [],
                markers: [],
                duration: 1440,
              },
            };
          }
        }

        // 2. YourUpload directo
        if (yourUploadMatch?.[1]) {
          const direct = await extractYourUpload(`https://www.yourupload.com/embed/${yourUploadMatch[1]}`);
          if (direct) {
            return {
              serverName: `YourUpload Limpio (${isDubAudio ? 'Audio Latino' : 'Sub Español'})`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-yu-${episode}-${isDubAudio ? 'dub' : 'sub'}`,
                kind: 'mp4',
                src: getClientMediaUrl({ provider: 'yourupload', targetUrl: direct, referer: 'https://www.yourupload.com/' }),
                subtitles: [],
                markers: [],
                duration: 1440,
              },
            };
          }
        }

        // 3. Fallback a Zilla HLS si no hay servidor limpio disponible para este episodio
        if (zillaMatch?.[1]) {
          const zillaId = zillaMatch[1];
          const m3u8Url = `https://player.zilla-networks.com/m3u8/${zillaId}`;
          const playReferer = `https://player.zilla-networks.com/play/${zillaId}`;
          const playOrigin = 'https://player.zilla-networks.com';
          return {
            serverName: `1080p Ultra Rápido (${isDubAudio ? 'Audio Latino' : 'Sub Español'})`,
            serverType: 'fast',
            audioLanguage: isDubAudio ? 'es-419' : 'ja',
            quality: '1080p',
            asset: {
              id: `av1-hls-${episode}-${isDubAudio ? 'dub' : 'sub'}`,
              kind: 'hls',
              src: getClientMediaUrl({ provider: 'zilla-hls', targetUrl: m3u8Url, referer: playReferer, origin: playOrigin }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }
      } else {
        // preferredServer === 'fast' (Default: 1080p Ultra Rápido HLS)
        // 1. Zilla-networks HLS
        if (zillaMatch?.[1]) {
          const zillaId = zillaMatch[1];
          const m3u8Url = `https://player.zilla-networks.com/m3u8/${zillaId}`;
          const playReferer = `https://player.zilla-networks.com/play/${zillaId}`;
          const playOrigin = 'https://player.zilla-networks.com';
          return {
            serverName: `1080p Ultra Rápido (${isDubAudio ? 'Audio Latino' : 'Sub Español'})`,
            serverType: 'fast',
            audioLanguage: isDubAudio ? 'es-419' : 'ja',
            quality: '1080p',
            asset: {
              id: `av1-hls-${episode}-${isDubAudio ? 'dub' : 'sub'}`,
              kind: 'hls',
              src: getClientMediaUrl({ provider: 'zilla-hls', targetUrl: m3u8Url, referer: playReferer, origin: playOrigin }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }

        // 2. Fallback a MP4Upload directo
        if (mp4Match?.[1]) {
          const direct = await extractMP4Upload(`https://www.mp4upload.com/embed-${mp4Match[1]}.html`);
          if (direct) {
            return {
              serverName: `1080p HD Limpio (${isDubAudio ? 'Audio Latino' : 'Sub Español'})`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-mp4-${episode}-${isDubAudio ? 'dub' : 'sub'}`,
                kind: 'mp4',
                src: getClientMediaUrl({ provider: 'mp4upload', targetUrl: direct, referer: 'https://www.mp4upload.com/' }),
                subtitles: [],
                markers: [],
                duration: 1440,
              },
            };
          }
        }

        // 3. Fallback a YourUpload directo
        if (yourUploadMatch?.[1]) {
          const direct = await extractYourUpload(`https://www.yourupload.com/embed/${yourUploadMatch[1]}`);
          if (direct) {
            return {
              serverName: `YourUpload Limpio (${isDubAudio ? 'Audio Latino' : 'Sub Español'})`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-yu-${episode}-${isDubAudio ? 'dub' : 'sub'}`,
                kind: 'mp4',
                src: getClientMediaUrl({ provider: 'yourupload', targetUrl: direct, referer: 'https://www.yourupload.com/' }),
                subtitles: [],
                markers: [],
                duration: 1440,
              },
            };
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

const slugCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);

/**
 * Resuelve el slug de Latanime buscando dinámicamente si no está en caché.
 */
async function resolveLatanimeSlug(
  malId: string | number | null,
  animeTitle: string,
  dialect: 'latino' | 'castellano',
  romajiTitle = '',
  format?: string | null
): Promise<string | null> {
  const normDialect = dialect === 'castellano' ? 'castellano' : 'latino';
  const malKey = malId ? `${malId}:${normDialect}` : '';
  if (malKey && VERIFIED_LATANIME_SLUGS[malKey]) {
    return VERIFIED_LATANIME_SLUGS[malKey];
  }

  const cacheKey = `latanime:${malId || ''}:${animeTitle}:${romajiTitle || ''}:${format || ''}:${normDialect}`;
  const cachedSlug = slugCache.get(cacheKey);
  if (cachedSlug !== undefined) {
    return cachedSlug;
  }

  const targetDialect = normDialect === 'castellano' ? 'castellano' : 'latino';
  const queries = Array.from(
    new Set([
      animeTitle.split(':')[0].trim(),
      romajiTitle ? romajiTitle.split(':')[0].trim() : null,
      cleanSearchTitle(animeTitle).split(' ')[0],
      romajiTitle ? cleanSearchTitle(romajiTitle).split(' ')[0] : null,
    ])
  ).filter(Boolean) as string[];

  const allCandidates: { slug: string; title: string }[] = [];

  for (const q of queries) {
    try {
      const searchUrl = `https://latanime.org/buscar?q=${encodeURIComponent(q)}`;
      const res = await fetch(searchUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) continue;

      const html = await res.text();
      const cardRegex = /<a\s+href="([^"]+)"[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/g;
      let match: RegExpExecArray | null;

      while ((match = cardRegex.exec(html)) !== null) {
        const href = match[1];
        const title = match[2].replace(/<[^>]+>/g, '').trim().toLowerCase();
        if (href && href.includes('/anime/')) {
          const slug = href.split('/anime/')[1].replace(/\/+$/, '');
          allCandidates.push({ slug, title });
        }
      }
    } catch {
      // ignore
    }
  }

  if (allCandidates.length > 0) {
    const dialectMatches = allCandidates.filter(
      (c) => c.slug.includes(targetDialect) || c.title.includes(targetDialect)
    );
    const pool = dialectMatches.length > 0 ? dialectMatches : allCandidates;
    const uniqueSlugs = Array.from(new Set(pool.map((c) => c.slug)));
    const best = matchBestSlug(uniqueSlugs, animeTitle, romajiTitle, format);
    if (best) {
      slugCache.set(cacheKey, best);
      return best;
    }
  }

  // Fallback slug directo
  const directSlug = `${cleanSearchTitle(animeTitle).replace(/\s+/g, '-')}-${normDialect}`;
  slugCache.set(cacheKey, directSlug);
  return directSlug;
}

/**
 * Extractor para YourUpload MP4 directo.
 */
async function extractYourUpload(embedUrl: string): Promise<string | null> {
  try {
    const res = await fetch(embedUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.yourupload.com/' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match =
      html.match(/property="og:video(?::secure_url)?"\s*content="([^"]+)"/i) ||
      html.match(/content="([^"]+)"\s*property="og:video"/i) ||
      html.match(/(?:file|source\s+src):\s*["'](https?:\/\/[^"']+(?:yourupload\.com|\.mp4)[^"']*)["']/i);
    const videoUrl = match?.[1];
    if (videoUrl && !videoUrl.includes('novideo.mp4')) {
      return videoUrl;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Extractor para MP4Upload directo (1080p nativo limpio sin marcas de agua).
 */
export async function extractMP4Upload(embedUrl: string): Promise<string | null> {
  try {
    const res = await fetch(embedUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.mp4upload.com/' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match =
      html.match(/<(?:video|source)[^>]+src=["'](https?:\/\/[^"']+\.mp4(?:[?&#][^"']*)?)["']/i) ||
      html.match(/src\s*:\s*["'](https?:\/\/[^"']+\.mp4(?:[?&#][^"']*)?)["']/i) ||
      html.match(/["'](https?:\/\/[^"'\s<>]+\.mp4(?:[?&#][^"'\s<>]*)?)["']/i) ||
      html.match(/(https?:\/\/[a-zA-Z0-9.\-_:]*mp4upload\.com:[0-9]+\/d\/[a-zA-Z0-9_\-\/]+\.mp4)/i);
    const candidate = match?.[1]?.trim();
    if (!candidate) return null;
    // Never return non-video assets (e.g. m4.css?15) that only match ".mp4" in the hostname ".mp4upload.com"
    if (!new URL(candidate).pathname.toLowerCase().endsWith('.mp4')) return null;
    return candidate;
  } catch {
    // ignore
  }
  return null;
}

/**
 * Extractor para Ok.ru / Odnoklassniki (MP4 1080p y HLS de alta velocidad sin bloqueos).
 */
async function extractOkRu(embedUrl: string): Promise<string | null> {
  try {
    const res = await fetch(embedUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://ok.ru/' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const dataOptions = html.match(/data-options="([^"]+)"/);
    if (!dataOptions) return null;
    const raw = dataOptions[1].replace(/&quot;/g, '"');
    const json = JSON.parse(raw);
    const meta =
      typeof json?.flashvars?.metadata === 'string'
        ? JSON.parse(json.flashvars.metadata)
        : json?.flashvars?.metadata;
    if (meta?.videos && Array.isArray(meta.videos) && meta.videos.length > 0) {
      const best =
        meta.videos.find((v: { name?: string; url?: string }) => v.name === 'full' || v.name === '1080') ||
        meta.videos[meta.videos.length - 1];
      if (best?.url) return best.url;
    }
    if (meta?.ondemandHls) return meta.ondemandHls;
  } catch {
    // ignore
  }
  return null;
}

/**
 * Proveedor 1: Latanime (Doblaje Latino y Castellano).
 */
async function resolveFromLatanime(
  malId: string | number | null,
  animeTitle: string,
  episode: number,
  dialect: 'latino' | 'castellano' = 'latino',
  preferredServer: 'fast' | 'clean' = 'fast',
  romajiTitle = '',
  format?: string | null
): Promise<ResolvedStream | null> {
  if (!isProviderAvailable('latanime')) return null;

  const slug = await resolveLatanimeSlug(malId, animeTitle, dialect, romajiTitle, format);
  if (!slug) return null;

  const epUrl = `https://latanime.org/ver/${slug}-episodio-${episode}`;

  try {
    const res = await fetch(epUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://latanime.org/' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      recordProviderOutcome('latanime', 'empty');
      return null;
    }

    const html = await res.text();
    const playerRegex = /data-player="([^"]+)">([^<]+)<\/a>/g;
    let match: RegExpExecArray | null;
    const rawServers: { name: string; url: string }[] = [];

    while ((match = playerRegex.exec(html)) !== null) {
      try {
        const b64 = match[1];
        const srvName = match[2].trim().toLowerCase();
        const decodedUrl = Buffer.from(b64, 'base64').toString('utf8');
        if (decodedUrl && decodedUrl.startsWith('http')) {
          rawServers.push({ name: srvName, url: decodedUrl });
        }
      } catch {
        // ignore decode errors
      }
    }

    // Ordenar servidores según preferencia
    const sortedServers = [...rawServers].sort((a, b) => {
      const aName = a.name.toLowerCase();
      const bName = b.name.toLowerCase();
      if (preferredServer === 'clean') {
        // En modo limpio: YourUpload y MP4Upload primero
        const score = (n: string) => (n.includes('yourupload') ? 4 : n.includes('mp4upload') ? 3 : n.includes('ok') ? 2 : 0);
        return score(bName) - score(aName);
      } else {
        // En modo rápido: OkRu (HLS/rápido) primero
        const score = (n: string) => (n.includes('ok') ? 4 : n.includes('yourupload') ? 2 : n.includes('mp4upload') ? 1 : 0);
        return score(bName) - score(aName);
      }
    });

    for (const server of sortedServers) {
      if (server.name.includes('ok') || server.url.includes('ok.ru')) {
        const direct = await extractOkRu(server.url);
        if (direct) {
          recordProviderOutcome('latanime', 'found');
          const isHls = direct.includes('.m3u8');
          return {
            serverName: isHls
              ? `⚡ 1080p Ultra Rápido (${dialect === 'castellano' ? 'Castellano' : 'Latino'})`
              : `✨ HD Limpio (${dialect === 'castellano' ? 'Castellano' : 'Latino'})`,
            serverType: isHls ? 'fast' : 'clean',
            audioLanguage: dialect === 'castellano' ? 'es-ES' : 'es-419',
            quality: '1080p',
            asset: {
              id: `latanime-ok-${episode}`,
              kind: isHls ? 'hls' : 'mp4',
              src: getClientMediaUrl({ provider: 'okru', targetUrl: direct, referer: 'https://ok.ru/' }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }
      } else if (server.name.includes('yourupload') || server.url.includes('yourupload')) {
        const direct = await extractYourUpload(server.url);
        if (direct) {
          recordProviderOutcome('latanime', 'found');
          return {
            serverName: `✨ YourUpload Limpio (${dialect === 'castellano' ? 'Castellano' : 'Latino'})`,
            serverType: 'clean',
            audioLanguage: dialect === 'castellano' ? 'es-ES' : 'es-419',
            quality: '720p',
            asset: {
              id: `latanime-yu-${episode}`,
              kind: 'mp4',
              src: getClientMediaUrl({ provider: 'yourupload', targetUrl: direct, referer: 'https://www.yourupload.com/' }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }
      } else if (server.name.includes('mp4upload') || server.url.includes('mp4upload')) {
        const direct = await extractMP4Upload(server.url);
        if (direct) {
          recordProviderOutcome('latanime', 'found');
          const isCleanReq = preferredServer === 'clean';
          return {
            serverName: isCleanReq
              ? `✨ MP4 Directo (${dialect === 'castellano' ? 'Castellano' : 'Latino'})`
              : `⚡ MP4 Rápido (${dialect === 'castellano' ? 'Castellano' : 'Latino'})`,
            serverType: isCleanReq ? 'clean' : 'fast',
            audioLanguage: dialect === 'castellano' ? 'es-ES' : 'es-419',
            quality: '720p',
            asset: {
              id: `latanime-mp4-${episode}`,
              kind: 'mp4',
              src: getClientMediaUrl({ provider: 'mp4upload', targetUrl: direct, referer: 'https://www.mp4upload.com/' }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }
      }
    }

    recordProviderOutcome('latanime', 'empty');
  } catch {
    recordProviderOutcome('latanime', 'failed');
  }
  return null;
}

const jkSlugCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);

async function searchJKanimeSlugs(title: string, romaji = ''): Promise<string[]> {
  const queries = Array.from(
    new Set([
      romaji ? cleanSearchTitle(romaji) : null,
      cleanSearchTitle(title),
    ])
  ).filter(Boolean) as string[];

  const candidates = new Set<string>();
  for (const q of queries) {
    if (!q) continue;
    try {
      const url = `https://jkanime.net/buscar/${encodeURIComponent(q)}/`;
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const regex = /href="https:\/\/jkanime\.net\/([a-zA-Z0-9_-]+)\/"/g;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(html)) !== null) {
        const slug = m[1];
        if (!['buscar', 'horario', 'top', 'programacion', 'emision', 'directorio', 'pedidos'].includes(slug)) {
          candidates.add(slug);
        }
      }
    } catch {
      // ignore
    }
  }
  return Array.from(candidates);
}

/**
 * Proveedor 2: JKanime (HLS VOD de alta velocidad en Japonés Subtitulado - 100% Sin Marcas).
 */
async function resolveFromJKanime(
  malId: string | number | null,
  animeTitle: string,
  episode: number,
  romajiTitle = '',
  format?: string | null
): Promise<ResolvedStream | null> {
  const cacheKey = `${malId || ''}:${animeTitle}:${romajiTitle || ''}:${format || ''}`;
  const directSlugs = generateProviderSlugs(malId, animeTitle, romajiTitle, format);
  const cached = jkSlugCache.get(cacheKey);
  const slugsToTry = cached ? [cached, ...directSlugs.filter((s) => s !== cached)] : [...directSlugs];

  const trySlug = async (slug: string): Promise<ResolvedStream | null> => {
    const epUrl = `https://jkanime.net/${slug}/${episode}/`;
    try {
      const res = await fetch(epUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) return null;

      const html = await res.text();
      const iframeMatch =
        html.match(/https:\/\/jkanime\.net\/jkplayer\/(?:um|umv)\?e=[^"'\s]+/i) ||
        html.match(/src="(https:\/\/jkanime\.net\/jkplayer\/[a-zA-Z0-9_\-?=&]+)"/i);
      if (!iframeMatch) return null;

      const embedUrl = iframeMatch[1] || iframeMatch[0];
      const embedRes = await fetch(embedUrl, {
        headers: { 'User-Agent': USER_AGENT, Referer: epUrl },
        signal: AbortSignal.timeout(3500),
      });
      if (!embedRes.ok) return null;

      const embedHtml = await embedRes.text();
      let m3u8Url: string | null = null;
      const directMatch = embedHtml.match(/(https?:\/\/[^"'\s]+\.m3u8[^"'\s]*)/i);
      if (directMatch?.[1]) {
        m3u8Url = directMatch[1];
      } else {
        const atobMatch = embedHtml.match(/atob\(["']([A-Za-z0-9+/=]+)["']\)/);
        if (atobMatch?.[1]) {
          try {
            const decoded = Buffer.from(atobMatch[1], 'base64').toString('utf8');
            if (decoded.includes('.m3u8')) {
              m3u8Url = decoded;
            }
          } catch {
            // ignore
          }
        }
      }

      if (m3u8Url) {
        jkSlugCache.set(cacheKey, slug);
        return {
          serverName: 'Stream Ultra HD (Sub Español)',
          audioLanguage: 'ja',
          quality: '1080p',
          serverType: 'fast',
          asset: {
            id: `jk-hls-${episode}`,
            kind: 'hls',
            src: getClientMediaUrl({ provider: 'jkanime-hls', targetUrl: m3u8Url, referer: 'https://jkanime.net/' }),
            subtitles: [],
            markers: [],
            duration: 1440,
          },
        };
      }
    } catch {
      // ignore
    }
    return null;
  };

  for (const slug of slugsToTry) {
    const stream = await trySlug(slug);
    if (stream) return stream;
  }

  // Búsqueda dinámica en JKanime si fallaron los slugs directos
  const candidates = await searchJKanimeSlugs(animeTitle, romajiTitle);
  if (candidates.length > 0) {
    const bestSlug = matchBestSlug(candidates, animeTitle, romajiTitle, format);
    if (bestSlug && !slugsToTry.includes(bestSlug)) {
      const stream = await trySlug(bestSlug);
      if (stream) return stream;
    }
    for (const cand of candidates) {
      if (cand !== bestSlug && !slugsToTry.includes(cand)) {
        const stream = await trySlug(cand);
        if (stream) return stream;
      }
    }
  }

  return null;
}

const mcSlugCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);

async function searchMonosChinosSlugs(title: string, romaji = ''): Promise<string[]> {
  const queries = Array.from(
    new Set([
      romaji ? cleanSearchTitle(romaji) : null,
      cleanSearchTitle(title),
    ])
  ).filter(Boolean) as string[];

  const candidates = new Set<string>();
  for (const q of queries) {
    if (!q) continue;
    try {
      const url = `https://monoschinos.st/buscar?q=${encodeURIComponent(q)}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const matches = Array.from(html.matchAll(/href="https:\/\/monoschinos\.st\/anime\/([^"]+)"/g)).map((m) => m[1]);
      for (const m of matches) {
        candidates.add(m.replace(/-sub-espanol$/, ''));
      }
    } catch {
      // ignore
    }
  }
  return Array.from(candidates);
}

/**
 * Proveedor 3: MonosChinos (H.264 MP4 Directo Ultra HD en Japonés Subtitulado - 100% Sin Marcas).
 */
async function resolveFromMonosChinos(
  malId: string | number | null,
  animeTitle: string,
  episode: number,
  romajiTitle = '',
  preferredServer: 'fast' | 'clean' = 'clean',
  format?: string | null
): Promise<ResolvedStream | null> {
  const cacheKey = `${malId || ''}:${animeTitle}:${romajiTitle || ''}:${format || ''}`;
  const directSlugs = generateProviderSlugs(malId, animeTitle, romajiTitle, format);
  const cached = mcSlugCache.get(cacheKey);
  const slugsToTry = cached ? [cached, ...directSlugs.filter((s) => s !== cached)] : [...directSlugs];

  const trySlug = async (slug: string): Promise<ResolvedStream | null> => {
    const cleanSlug = slug.replace(/-sub-espanol$/, '');
    const epUrl = `https://monoschinos.st/ver/${cleanSlug}-episodio-${episode}`;
    try {
      const res = await fetch(epUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) return null;

      const html = await res.text();
      const playerMatches = Array.from(html.matchAll(/data-player="([^"]+)"/g)).map((m) => m[1]);
      const rawServers: string[] = [];
      for (const b64 of playerMatches) {
        try {
          const decoded = Buffer.from(b64, 'base64').toString('utf8');
          if (decoded && decoded.startsWith('http')) rawServers.push(decoded);
        } catch {
          // ignore decode errors
        }
      }

      // 1. Prioridad YourUpload (Verificado 100% limpio sin marcas de agua)
      const yu = rawServers.find((s) => s.includes('yourupload'));
      if (yu) {
        const direct = await extractYourUpload(yu);
        if (direct) {
          mcSlugCache.set(cacheKey, cleanSlug);
          return {
            serverName: '✨ YourUpload Limpio (Sub Español)',
            serverType: 'clean',
            audioLanguage: 'ja',
            quality: '720p',
            asset: {
              id: `monos-yu-${episode}`,
              kind: 'mp4',
              src: getClientMediaUrl({ provider: 'yourupload', targetUrl: direct, referer: 'https://www.yourupload.com/' }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }
      }

      // 2. MP4Upload (H.264 directo)
      const mp4u = rawServers.find((s) => s.includes('mp4upload'));
      if (mp4u) {
        const direct = await extractMP4Upload(mp4u);
        if (direct) {
          mcSlugCache.set(cacheKey, cleanSlug);
          const isCleanReq = preferredServer === 'clean';
          return {
            serverName: isCleanReq ? '✨ MP4 Directo (Sub Español)' : '⚡ MP4 Rápido (Sub Español)',
            serverType: isCleanReq ? 'clean' : 'fast',
            audioLanguage: 'ja',
            quality: '720p',
            asset: {
              id: `monos-mp4-${episode}`,
              kind: 'mp4',
              src: getClientMediaUrl({ provider: 'mp4upload', targetUrl: direct, referer: 'https://www.mp4upload.com/' }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }
      }
    } catch {
      // ignore
    }
    return null;
  };

  for (const slug of slugsToTry) {
    const stream = await trySlug(slug);
    if (stream) return stream;
  }

  // Búsqueda dinámica en MonosChinos si fallaron los slugs directos
  const candidates = await searchMonosChinosSlugs(animeTitle, romajiTitle);
  if (candidates.length > 0) {
    const bestSlug = matchBestSlug(candidates, animeTitle, romajiTitle, format);
    if (bestSlug && !slugsToTry.includes(bestSlug)) {
      const stream = await trySlug(bestSlug);
      if (stream) return stream;
    }
    for (const cand of candidates) {
      if (cand !== bestSlug && !slugsToTry.includes(cand)) {
        const stream = await trySlug(cand);
        if (stream) return stream;
      }
    }
  }

  return null;
}

/**
 * Proveedor 4: AnimeFLV (Sub Español HD).
 */
async function resolveFromAnimeFLV(
  animeTitle: string,
  episode: number,
  malId?: string | number | null,
  romajiTitle = '',
  format?: string | null
): Promise<ResolvedStream | null> {
  if (!isProviderAvailable('animeflv')) return null;

  const slugsToTry = generateProviderSlugs(malId ?? null, animeTitle, romajiTitle, format);

  for (const slug of slugsToTry) {
    const epUrl = `https://www3.animeflv.net/ver/${slug}-${episode}`;

    try {
      const res = await fetch(epUrl, {
        headers: { 'User-Agent': USER_AGENT, Referer: 'https://www3.animeflv.net/' },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;

      const html = await res.text();
      const videoMatch = html.match(/var\s+videos\s*=\s*(\{[\s\S]*?\});/);
      if (!videoMatch) continue;

      const data = JSON.parse(videoMatch[1]);
      const subList = Array.isArray(data?.SUB) ? data.SUB : Array.isArray(data?.sub) ? data.sub : [];

      for (const item of subList) {
        const server = (item.server || '').toLowerCase();
        let code = item.code || '';
        if (code.startsWith('//')) code = 'https:' + code;

        if (server.includes('yourupload')) {
          const direct = await extractYourUpload(code);
          if (direct) {
            recordProviderOutcome('animeflv', 'found');
            return {
              serverName: 'YourUpload (Sub Español)',
              audioLanguage: 'ja',
              quality: '1080p',
              asset: {
                id: `flv-yu-${episode}`,
                kind: 'mp4',
                src: getClientMediaUrl({ provider: 'yourupload', targetUrl: direct, referer: 'https://www.yourupload.com/' }),
                subtitles: [],
                markers: [],
                duration: 1440,
              },
            };
          }
        } else if (server.includes('mp4upload')) {
          const direct = await extractMP4Upload(code);
          if (direct) {
            recordProviderOutcome('animeflv', 'found');
            return {
              serverName: 'MP4Upload (Sub Español)',
              audioLanguage: 'ja',
              quality: '1080p',
              asset: {
                id: `flv-mp4-${episode}`,
                kind: 'mp4',
                src: getClientMediaUrl({ provider: 'mp4upload', targetUrl: direct, referer: 'https://www.mp4upload.com/' }),
                subtitles: [],
                markers: [],
                duration: 1440,
              },
            };
          }
        }
      }
    } catch {
      // continue next slug
    }
  }
  recordProviderOutcome('animeflv', 'empty');
  return null;
}

/** Resolves one server for the optional live direct-delivery audit; never called by playback. */
export async function resolveDirectProviderTestCandidate(
  provider: DirectMediaProvider,
  options: StreamResolutionOptions,
): Promise<{ url: string; kind: MediaAsset['kind']; serverName: string } | null> {
  const malId = options.malId ?? resolveMalId(options.anilistId);
  const audio = options.preferredAudio || 'sub';
  const candidates: Array<Promise<ResolvedStream | null>> = [];

  if (provider === 'zilla-hls') {
    candidates.push(resolveFromAnimeAV1(options.title, options.episodeNumber, 'sub', options.titleRomaji, 'fast', options.format));
  } else if (provider === 'jkanime-hls') {
    candidates.push(resolveFromJKanime(malId, options.title, options.episodeNumber, options.titleRomaji, options.format));
  } else if (provider === 'okru') {
    candidates.push(resolveFromLatanime(malId, options.title, options.episodeNumber, 'latino', 'fast', options.titleRomaji, options.format));
  } else if (provider === 'mp4upload' || provider === 'yourupload') {
    const targetHost = provider === 'mp4upload' ? 'mp4upload.com' : 'yourupload.com';
    const checks: Array<() => Promise<ResolvedStream | null>> = [
      () => resolveFromAnimeAV1(options.title, options.episodeNumber, audio, options.titleRomaji, 'clean', options.format),
      () => resolveFromLatanime(malId, options.title, options.episodeNumber, audio === 'castellano' ? 'castellano' : 'latino', 'clean', options.titleRomaji, options.format),
      () => resolveFromMonosChinos(malId, options.title, options.episodeNumber, options.titleRomaji, 'clean', options.format),
      () => resolveFromAnimeFLV(options.title, options.episodeNumber, malId, options.titleRomaji, options.format),
    ];
    for (const check of checks) {
      const found = await check().catch(() => null);
      if (found && mediaUrlForProvider(found.asset.src, targetHost)) {
        return { url: mediaUrlForProvider(found.asset.src, targetHost)!, kind: found.asset.kind, serverName: found.serverName };
      }
    }
    return null;
  }

  const expectedHosts: Record<DirectMediaProvider, string[]> = {
    'zilla-hls': ['zilla-networks.com'],
    'jkanime-hls': ['jkanime.net', 'jkdesa.com', 'ducvomes.com', 'playmudos.com', 'mcloud.to', 'vizcloud.online', 'rapid-cloud.co', 'bunnycdn.com', 'rabbitstream.net'],
    okru: ['ok.ru', 'okcdn.ru', 'odnoklassniki.ru'],
    mp4upload: ['mp4upload.com'],
    yourupload: ['yourupload.com'],
  };
  for (const task of candidates) {
    const found = await task.catch(() => null);
    if (!found) continue;
    const url = mediaUrlForProvider(found.asset.src, expectedHosts[provider]);
    if (url) return { url, kind: found.asset.kind, serverName: found.serverName };
  }
  return null;
}

function mediaUrlForProvider(value: string, expectedHosts: string | string[]): string | null {
  try {
    const outer = new URL(value);
    const target = outer.searchParams.get('url') || value;
    const parsed = new URL(target);
    const hosts = Array.isArray(expectedHosts) ? expectedHosts : [expectedHosts];
    return hosts.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)) ? target : null;
  } catch {
    return null;
  }
}

const streamCache = new Map<string, { value: ResolvedStream | null; expiresAt: number }>();
const streamInflight = new Map<string, Promise<ResolvedStream | null>>();
const STREAM_TTL_HIT_MS = 20 * 60_000;
const STREAM_TTL_MISS_MS = 3 * 60_000;

/**
 * Resuelve y extrae el mejor stream para un episodio determinado.
 * Implementa matriz de dos dimensiones con fallback automático transparente:
 * 1) Doblaje: Servidor Rápido (HLS 1080p) y Servidor Limpio Sin Marcas (MP4Upload/OkRu 1080p).
 * 2) Sub Español: Servidor Rápido (Zilla/JKanime HLS 1080p) y Servidor Limpio Sin Marcas (MP4Upload/YourUpload 1080p).
 */
export async function resolvePlayableStream(
  opts: StreamResolutionOptions
): Promise<ResolvedStream | null> {
  const cacheKey = [
    opts.anilistId,
    opts.episodeNumber,
    opts.preferredAudio ?? "default",
    opts.preferredServer ?? "fast",
    opts.codecPreference ?? "av1",
    opts.format ?? "",
  ].join(":");

  const cached = streamCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const pending = streamInflight.get(cacheKey);
  if (pending) return pending;

  const task = resolvePlayableStreamUncached(opts).then((res) => {
    streamCache.set(cacheKey, {
      value: res,
      expiresAt: Date.now() + (res ? STREAM_TTL_HIT_MS : STREAM_TTL_MISS_MS),
    });
    if (streamCache.size > 400) {
      const oldest = streamCache.keys().next().value;
      if (oldest) streamCache.delete(oldest);
    }
    return res;
  });

  streamInflight.set(cacheKey, task);
  task.finally(() => streamInflight.delete(cacheKey)).catch(() => {});
  return task;
}

async function resolvePlayableStreamUncached(
  opts: StreamResolutionOptions
): Promise<ResolvedStream | null> {
  const malId = opts.malId ? String(opts.malId) : resolveMalId(opts.anilistId);
  const isDubbed = malId ? isMalIdDubbedInSpanish(malId) : false;

  // 1. Obtener timing markers de AniSkip en paralelo
  const malIdNum = Number(malId) || 0;
  const markersPromise = malIdNum
    ? fetchAniSkipMarkers(malIdNum, opts.episodeNumber)
    : Promise.resolve<TimingMarker[]>([]);

  let streamResult: ResolvedStream | null = null;
  const wantClean = opts.preferredServer === 'clean';
  const forceH264 = opts.codecPreference === 'h264';
  const isDubRequested = opts.preferredAudio === 'latino' || opts.preferredAudio === 'castellano';
  const isSubRequested = opts.preferredAudio === 'sub';
  const dialect = opts.preferredAudio === 'castellano' ? 'castellano' : 'latino';
  const serverPref: 'fast' | 'clean' = wantClean ? 'clean' : 'fast';

  const tryLat = (d: 'latino' | 'castellano', srv: 'fast' | 'clean') =>
    resolveFromLatanime(malId, opts.title, opts.episodeNumber, d, srv, opts.titleRomaji, opts.format);
  const tryAv1 = (aud: 'sub' | 'latino' | 'castellano', srv: 'fast' | 'clean') =>
    resolveFromAnimeAV1(opts.title, opts.episodeNumber, aud, opts.titleRomaji, srv, opts.format);
  const tryJk = () =>
    resolveFromJKanime(malId, opts.title, opts.episodeNumber, opts.titleRomaji, opts.format);
  const tryMc = (srv: 'fast' | 'clean') =>
    resolveFromMonosChinos(malId, opts.title, opts.episodeNumber, opts.titleRomaji, srv, opts.format);
  const tryFlv = () =>
    resolveFromAnimeFLV(opts.title, opts.episodeNumber, malId, opts.titleRomaji, opts.format);

  // --- A. SOLICITUD EXPLÍCITA DE DOBLAJE (Latino o Castellano) ---
  if (isDubRequested) {
    if (wantClean) {
      streamResult = await tryLat(dialect, 'clean');
      if (!streamResult) streamResult = await tryAv1(opts.preferredAudio!, 'clean');
      if (!streamResult) streamResult = await tryLat(dialect, 'fast');
      if (!streamResult && !forceH264) streamResult = await tryAv1(opts.preferredAudio!, 'fast');
    } else {
      const [av1Res, latRes] = await Promise.allSettled([
        tryAv1(dialect, 'fast'),
        tryLat(dialect, 'fast'),
      ]);
      streamResult =
        (av1Res.status === 'fulfilled' && av1Res.value) ? av1Res.value :
        (latRes.status === 'fulfilled' && latRes.value) ? latRes.value : null;

      if (!streamResult) streamResult = await tryAv1(dialect, 'clean');
      if (!streamResult) streamResult = await tryLat(dialect, 'clean');
    }

    if (streamResult) {
      const markers = await markersPromise;
      streamResult.asset.markers = markers;
      streamResult.availableServers = [
        { id: 'fast', name: '⚡ Ultra Rápido', badge: 'HLS/Rápido', description: 'Carga instantánea en 0.5s' },
        { id: 'clean', name: '✨ HD Limpio', badge: 'Directo', description: 'Sin marcas de agua' },
      ];
      if (!streamResult.serverType) {
        streamResult.serverType = streamResult.serverName.includes('Limpio') || streamResult.serverName.includes('Directo') ? 'clean' : 'fast';
      }
      return streamResult;
    }

    // Si se solicitó DUB y no se encontró doblaje, retornar null para que provider.ts maneje la transparencia.
    // ¡NUNCA devolver subtitulado en japonés bajo la etiqueta de doblaje!
    return null;
  }

  // --- B. SOLICITUD EXPLÍCITA DE SUB ESPAÑOL ---
  if (isSubRequested) {
    if (forceH264) {
      if (wantClean) {
        streamResult = await tryMc('clean');
        if (!streamResult) streamResult = await tryAv1('sub', 'clean');
        if (!streamResult) streamResult = await tryJk();
        if (!streamResult) streamResult = await tryFlv();
      } else {
        streamResult = await tryJk();
        if (!streamResult) streamResult = await tryMc('fast');
        if (!streamResult) streamResult = await tryAv1('sub', 'clean');
        if (!streamResult) streamResult = await tryFlv();
      }
    } else {
      if (wantClean) {
        streamResult = await tryMc('clean');
        if (!streamResult) streamResult = await tryAv1('sub', 'clean');
        if (!streamResult) streamResult = await tryJk();
        if (!streamResult) streamResult = await tryMc('fast');
        if (!streamResult) streamResult = await tryFlv();
      } else {
        streamResult = await tryJk();
        if (!streamResult) streamResult = await tryAv1('sub', 'fast');
        if (!streamResult) streamResult = await tryMc('fast');
        if (!streamResult) streamResult = await tryMc('clean');
        if (!streamResult) streamResult = await tryFlv();
      }
    }

    if (streamResult) {
      const markers = await markersPromise;
      streamResult.asset.markers = markers;
      streamResult.availableServers = [
        { id: 'fast', name: '⚡ Ultra Rápido', badge: 'HLS/Rápido', description: 'Carga instantánea en 0.5s' },
        { id: 'clean', name: '✨ HD Limpio', badge: 'Directo', description: 'Sin marcas de agua' },
      ];
      if (!streamResult.serverType) {
        streamResult.serverType = streamResult.serverName.includes('Limpio') || streamResult.serverName.includes('Directo') ? 'clean' : 'fast';
      }
      return streamResult;
    }

    // Si se solicitó SUB y no se encontró, retornar null
    return null;
  }

  // --- C. CARGA POR DEFECTO (Ni DUB ni SUB especificado explícitamente) ---
  if (isDubbed) {
    streamResult = await tryLat('latino', serverPref);
    if (!streamResult && !forceH264) streamResult = await tryAv1('latino', serverPref);
  }
  if (!streamResult) streamResult = await tryJk();
  if (!streamResult) streamResult = await tryMc(serverPref);
  if (!streamResult) streamResult = await tryFlv();

  // --- E. Inyectar marcas AniSkip y lista de servidores disponibles ---
  if (streamResult) {
    const markers = await markersPromise;
    streamResult.asset.markers = markers;
    streamResult.availableServers = [
      { id: 'fast', name: '⚡ Ultra Rápido', badge: 'HLS/Rápido', description: 'Carga instantánea en 0.5s' },
      { id: 'clean', name: '✨ HD Limpio', badge: 'Directo', description: 'Sin marcas de agua' },
    ];
    if (!streamResult.serverType) {
      streamResult.serverType = streamResult.serverName.includes('Limpio') || streamResult.serverName.includes('Directo') ? 'clean' : 'fast';
    }
  }

  return streamResult;
}
