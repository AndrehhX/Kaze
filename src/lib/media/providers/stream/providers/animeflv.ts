import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { extractMP4Upload, extractYourUpload } from '../extractors';
import { USER_AGENT, getClientMediaUrl } from '../http';
import { sourceEpisodeForSlug } from '../episodes';
import { generateProviderSlugs } from '../slugs';
import type { ResolvedStream } from '../types';

/**
 * Proveedor 4: AnimeFLV (Sub Español HD).
 */
/** Tope total: un episodio inexistente no puede encadenar 4 sondas de 5 s (20 s). */
const ANIMEFLV_TOTAL_BUDGET_MS = 5000;
export async function resolveFromAnimeFLV(
  animeTitle: string,
  episode: number,
  malId?: string | number | null,
  romajiTitle = '',
  format?: string | null,
  sourceEpisodeOffset = 0,
): Promise<ResolvedStream | null> {
  if (!isProviderAvailable('animeflv')) return null;

  const slugsToTry = generateProviderSlugs(malId ?? null, animeTitle, romajiTitle, format);
  const deadline = Date.now() + ANIMEFLV_TOTAL_BUDGET_MS;
  let transientFailures = 0;

  for (const slug of slugsToTry) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const sourceEpisode = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, slug);
    if (sourceEpisode == null) continue;
    const epUrl = `https://www3.animeflv.net/ver/${slug}-${sourceEpisode}`;

    try {
      const res = await fetch(epUrl, {
        headers: { 'User-Agent': USER_AGENT, Referer: 'https://www3.animeflv.net/' },
        signal: AbortSignal.timeout(Math.min(5000, remaining)),
      });
      if (!res.ok) {
        if (res.status === 403 || res.status === 429 || res.status >= 500) transientFailures++;
        continue;
      }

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
                id: `flv-yu-${sourceEpisode}`,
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
                id: `flv-mp4-${sourceEpisode}`,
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
      transientFailures++;
    }
  }
  recordProviderOutcome('animeflv', transientFailures > 0 ? 'failed' : 'empty');
  return null;
}
