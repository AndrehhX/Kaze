import { BoundedTtlCache } from '@/lib/bounded-cache';
import { USER_AGENT, getClientMediaUrl } from '../http';
import { sourceEpisodeForSlug } from '../episodes';
import { SLUG_CACHE_TTL_MS } from '../slug-catalog';
import { generateProviderSlugs } from '../slugs';
import { cleanSearchTitle, matchBestSlug } from '../title';
import type { ResolvedStream } from '../types';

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

/** Tope total: un anime sin match no puede encadenar múltiples sondas de 3.5 s. */
const JKANIME_TOTAL_BUDGET_MS = 5000;

/**
 * Proveedor 2: JKanime (HLS VOD de alta velocidad en Japonés Subtitulado - 100% Sin Marcas).
 */
export async function resolveFromJKanime(
  malId: string | number | null,
  animeTitle: string,
  episode: number,
  romajiTitle = '',
  format?: string | null,
  sourceEpisodeOffset = 0,
): Promise<ResolvedStream | null> {
  const cacheKey = `${malId || ''}:${animeTitle}:${romajiTitle || ''}:${format || ''}`;
  const directSlugs = generateProviderSlugs(malId, animeTitle, romajiTitle, format);
  const cached = jkSlugCache.get(cacheKey);
  const slugsToTry = cached ? [cached, ...directSlugs.filter((s) => s !== cached)] : [...directSlugs];
  const deadline = Date.now() + JKANIME_TOTAL_BUDGET_MS;

  const trySlug = async (slug: string): Promise<ResolvedStream | null> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    const sourceEpisode = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, slug);
    if (sourceEpisode == null) return null;
    const epUrl = `https://jkanime.net/${slug}/${sourceEpisode}/`;
    try {
      const res = await fetch(epUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(Math.min(3500, remaining)),
      });
      if (!res.ok) return null;

      const html = await res.text();
      const iframeMatch =
        html.match(/https:\/\/jkanime\.net\/jkplayer\/(?:um|umv)\?e=[^"'\s]+/i) ||
        html.match(/src="(https:\/\/jkanime\.net\/jkplayer\/[a-zA-Z0-9_\-?=&]+)"/i);
      if (!iframeMatch) return null;

      const embedRemaining = deadline - Date.now();
      if (embedRemaining <= 0) return null;
      const embedUrl = iframeMatch[1] || iframeMatch[0];
      const embedRes = await fetch(embedUrl, {
        headers: { 'User-Agent': USER_AGENT, Referer: epUrl },
        signal: AbortSignal.timeout(Math.min(3500, embedRemaining)),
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
            id: `jk-hls-${sourceEpisode}`,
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

  if (Date.now() >= deadline) return null;
  // Búsqueda dinámica en JKanime si fallaron los slugs directos
  const candidates = await searchJKanimeSlugs(animeTitle, romajiTitle);
  if (candidates.length > 0) {
    const bestSlug = matchBestSlug(candidates, animeTitle, romajiTitle, format);
    if (bestSlug && !slugsToTry.includes(bestSlug)) {
      return await trySlug(bestSlug);
    }
  }

  return null;
}
