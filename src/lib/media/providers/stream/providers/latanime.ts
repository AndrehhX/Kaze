import { BoundedTtlCache } from '@/lib/bounded-cache';
import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { extractMP4Upload, extractOkRu, extractYourUpload } from '../extractors';
import { USER_AGENT, getClientMediaUrl } from '../http';
import { sourceEpisodeForSlug } from '../episodes';
import { SLUG_CACHE_TTL_MS, VERIFIED_LATANIME_SLUGS } from '../slug-catalog';
import { cleanSearchTitle, matchBestSlug } from '../title';
import type { ResolvedStream } from '../types';

const slugCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);
const LATANIME_TOTAL_BUDGET_MS = 11000;

function latRemaining(deadline: number, cap = 5000): number {
  return Math.max(0, Math.min(cap, deadline - Date.now()));
}

/**
 * Resuelve el slug de Latanime buscando dinámicamente si no está en caché.
 */
async function resolveLatanimeSlug(
  malId: string | number | null,
  animeTitle: string,
  dialect: string,
  romajiTitle = '',
  format?: string | null,
  deadline = Date.now() + LATANIME_TOTAL_BUDGET_MS,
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
    const left = latRemaining(deadline, 4000);
    if (left <= 0) break;
    try {
      const searchUrl = `https://latanime.org/buscar?q=${encodeURIComponent(q)}`;
      const res = await fetch(searchUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(left),
      });
      if (!res.ok) continue;

      const html = await res.text();
      const cardRegex = /<a\s+href="((?:https?:\/\/[^"]*)?\/anime\/[^"]+)"[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/g;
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

  // Fallback slug directo (sin cachear como válido para no envenenar búsquedas futuras si falla).
  return `${cleanSearchTitle(animeTitle).replace(/\s+/g, '-')}-${normDialect}`;
}

/**
 * Proveedor 1: Latanime (Doblaje Latino y Castellano).
 */
export async function resolveFromLatanime(
  malId: string | number | null,
  animeTitle: string,
  episode: number,
  dialect: string = 'latino',
  preferredServer: 'fast' | 'clean' = 'fast',
  romajiTitle = '',
  format?: string | null,
  sourceEpisodeOffset = 0,
): Promise<ResolvedStream | null> {
  if (!isProviderAvailable('latanime')) return null;

  const deadline = Date.now() + LATANIME_TOTAL_BUDGET_MS;
  const slug = await resolveLatanimeSlug(malId, animeTitle, dialect, romajiTitle, format, deadline);
  if (!slug || latRemaining(deadline) <= 0) return null;

  const sourceEpisode = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, slug);
  if (sourceEpisode == null) return null;

  const epUrl = `https://latanime.org/ver/${slug}-episodio-${sourceEpisode}`;

  try {
    const epTimeout = latRemaining(deadline, 5000);
    if (epTimeout <= 0) return null;
    const res = await fetch(epUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://latanime.org/' },
      signal: AbortSignal.timeout(epTimeout),
    });
    if (!res.ok) {
      // Un 403 (Cloudflare) o 5xx indica bloqueo/caída real, no un episodio inexistente.
      recordProviderOutcome('latanime', res.status === 403 || res.status >= 500 ? 'failed' : 'empty');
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
      if (latRemaining(deadline) <= 0) break;
      if (server.name.includes('ok') || server.url.includes('ok.ru')) {
        const direct = await extractOkRu(server.url, latRemaining(deadline, 5000));
        if (direct) {
          recordProviderOutcome('latanime', 'found');
          const isHls = direct.includes('.m3u8');
          return {
            serverName: isHls ? '720p' : 'HD (1080p)',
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
        const direct = await extractYourUpload(server.url, latRemaining(deadline, 4000));
        if (direct) {
          recordProviderOutcome('latanime', 'found');
          return {
            serverName: 'HD (1080p)',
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
        const direct = await extractMP4Upload(server.url, latRemaining(deadline, 5000));
        if (direct) {
          recordProviderOutcome('latanime', 'found');
          const isCleanReq = preferredServer === 'clean';
          return {
            serverName: isCleanReq ? 'HD (1080p)' : '720p',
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
