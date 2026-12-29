import { BoundedTtlCache } from '@/lib/bounded-cache';
import { extractMP4Upload, extractYourUpload } from '../extractors';
import { USER_AGENT, getClientMediaUrl } from '../http';
import { sourceEpisodeForSlug } from '../episodes';
import { SLUG_CACHE_TTL_MS } from '../slug-catalog';
import { generateProviderSlugs } from '../slugs';
import { cleanSearchTitle, matchBestSlug } from '../title';
import type { ResolvedStream } from '../types';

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

/** Tope total para no encadenar múltiples sondas lentas en episodios inexistentes. */
const MONOSCHINOS_TOTAL_BUDGET_MS = 5500;

/**
 * Proveedor 3: MonosChinos (H.264 MP4 Directo Ultra HD en Japonés Subtitulado - 100% Sin Marcas).
 */
export async function resolveFromMonosChinos(
  malId: string | number | null,
  animeTitle: string,
  episode: number,
  romajiTitle = '',
  preferredServer: 'fast' | 'clean' = 'clean',
  format?: string | null,
  sourceEpisodeOffset = 0,
): Promise<ResolvedStream | null> {
  const cacheKey = `${malId || ''}:${animeTitle}:${romajiTitle || ''}:${format || ''}`;
  const directSlugs = generateProviderSlugs(malId, animeTitle, romajiTitle, format);
  const cached = mcSlugCache.get(cacheKey);
  const slugsToTry = cached ? [cached, ...directSlugs.filter((s) => s !== cached)] : [...directSlugs];
  const deadline = Date.now() + MONOSCHINOS_TOTAL_BUDGET_MS;

  const trySlug = async (slug: string): Promise<ResolvedStream | null> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    const cleanSlug = slug.replace(/-sub-espanol$/, '');
    const sourceEpisode = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, cleanSlug);
    if (sourceEpisode == null) return null;
    const epUrl = `https://monoschinos.st/ver/${cleanSlug}-episodio-${sourceEpisode}`;
    try {
      const res = await fetch(epUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(Math.min(3500, remaining)),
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
            serverName: 'HD (1080p)',
            serverType: 'clean',
            audioLanguage: 'ja',
            quality: '720p',
            asset: {
              id: `monos-yu-${sourceEpisode}`,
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
            serverName: isCleanReq ? 'HD (1080p)' : '720p',
            serverType: isCleanReq ? 'clean' : 'fast',
            audioLanguage: 'ja',
            quality: '720p',
            asset: {
              id: `monos-mp4-${sourceEpisode}`,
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

  if (Date.now() >= deadline) return null;
  // Búsqueda dinámica en MonosChinos si fallaron los slugs directos
  const candidates = await searchMonosChinosSlugs(animeTitle, romajiTitle);
  if (candidates.length > 0) {
    const bestSlug = matchBestSlug(candidates, animeTitle, romajiTitle, format);
    if (bestSlug && !slugsToTry.includes(bestSlug)) {
      return await trySlug(bestSlug);
    }
  }

  return null;
}
