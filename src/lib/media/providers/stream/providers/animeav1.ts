import { BoundedTtlCache } from '@/lib/bounded-cache';
import { extractMP4Upload, extractYourUpload } from '../extractors';
import { USER_AGENT, getClientMediaUrl } from '../http';
import { sourceEpisodeForSlug } from '../episodes';
import { SLUG_CACHE_TTL_MS, VERIFIED_ANIMEAV1_SLUGS } from '../slug-catalog';
import { cleanSearchTitle, matchBestSlug, parseSeasonInfo } from '../title';
import type { ResolvedStream } from '../types';

const av1SlugCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);
const ANIMEAV1_TOTAL_BUDGET_MS = 10000;

function av1Remaining(deadline: number, cap = 5000): number {
  return Math.max(0, Math.min(cap, deadline - Date.now()));
}

async function resolveAnimeAV1Slug(
  animeTitle: string,
  romajiTitle = '',
  format?: string | null,
  deadline = Date.now() + ANIMEAV1_TOTAL_BUDGET_MS,
): Promise<string | null> {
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
    const left = av1Remaining(deadline, 4000);
    if (left <= 0) break;
    try {
      const res = await fetch(`https://animeav1.com/catalogo?search=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(left),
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
export async function resolveFromAnimeAV1(
  animeTitle: string,
  episode: number,
  preferredAudio: string = 'sub',
  romajiTitle = '',
  preferredServer: 'fast' | 'clean' = 'fast',
  format?: string | null,
  sourceEpisodeOffset = 0,
): Promise<ResolvedStream | null> {
  // AnimeAV1 solo tiene español latino en el bloque DUB, nunca castellano de España.
  if (preferredAudio === 'castellano' || preferredAudio === 'ingles') return null;

  const deadline = Date.now() + ANIMEAV1_TOTAL_BUDGET_MS;
  const slug = await resolveAnimeAV1Slug(animeTitle, romajiTitle, format, deadline);
  if (!slug || av1Remaining(deadline) <= 0) return null;

  const sourceEpisode = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, slug);
  if (sourceEpisode == null) return null;

  const epUrl = `https://animeav1.com/media/${slug}/${sourceEpisode}`;
  try {
    const fetchTimeout = av1Remaining(deadline, 5000);
    if (fetchTimeout <= 0) return null;
    const res = await fetch(epUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(fetchTimeout),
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
        if (mp4Match?.[1] && av1Remaining(deadline) > 0) {
          const direct = await extractMP4Upload(`https://www.mp4upload.com/embed-${mp4Match[1]}.html`, av1Remaining(deadline, 5000));
          if (direct) {
            return {
              serverName: `HD (1080p)`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-mp4-${sourceEpisode}-${isDubAudio ? 'dub' : 'sub'}`,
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
        if (yourUploadMatch?.[1] && av1Remaining(deadline) > 0) {
          const direct = await extractYourUpload(`https://www.yourupload.com/embed/${yourUploadMatch[1]}`, av1Remaining(deadline, 4000));
          if (direct) {
            return {
              serverName: `HD (1080p)`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-yu-${sourceEpisode}-${isDubAudio ? 'dub' : 'sub'}`,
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
            serverName: `720p`,
            serverType: 'fast',
            audioLanguage: isDubAudio ? 'es-419' : 'ja',
            quality: '1080p',
            asset: {
              id: `av1-hls-${sourceEpisode}-${isDubAudio ? 'dub' : 'sub'}`,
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
            serverName: `720p`,
            serverType: 'fast',
            audioLanguage: isDubAudio ? 'es-419' : 'ja',
            quality: '1080p',
            asset: {
              id: `av1-hls-${sourceEpisode}-${isDubAudio ? 'dub' : 'sub'}`,
              kind: 'hls',
              src: getClientMediaUrl({ provider: 'zilla-hls', targetUrl: m3u8Url, referer: playReferer, origin: playOrigin }),
              subtitles: [],
              markers: [],
              duration: 1440,
            },
          };
        }

        // 2. Fallback a MP4Upload directo
        if (mp4Match?.[1] && av1Remaining(deadline) > 0) {
          const direct = await extractMP4Upload(`https://www.mp4upload.com/embed-${mp4Match[1]}.html`, av1Remaining(deadline, 5000));
          if (direct) {
            return {
              serverName: `HD (1080p)`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-mp4-${sourceEpisode}-${isDubAudio ? 'dub' : 'sub'}`,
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
        if (yourUploadMatch?.[1] && av1Remaining(deadline) > 0) {
          const direct = await extractYourUpload(`https://www.yourupload.com/embed/${yourUploadMatch[1]}`, av1Remaining(deadline, 4000));
          if (direct) {
            return {
              serverName: `HD (1080p)`,
              serverType: 'clean',
              audioLanguage: isDubAudio ? 'es-419' : 'ja',
              quality: '1080p',
              asset: {
                id: `av1-yu-${sourceEpisode}-${isDubAudio ? 'dub' : 'sub'}`,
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
