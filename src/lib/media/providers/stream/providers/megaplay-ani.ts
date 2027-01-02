import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { inspectHlsMaster, normalizeSoftsubTracks } from '../hls';
import { toClientProxyUrl } from '../http';
import { extractMegaPlayDetails, type MegaPlayResult } from '../megaplay';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: MegaPlay Directo por AniList ID (megaplay.buzz/stream/ani/<id>/<ep>/<sub|dub>).
 *
 * Resuelve sin búsqueda por slug en una sola ruta:
 *   - Audio japonés (`sub`) y doblaje inglés (`dub`).
 *   - HLS multi-calidad (típicamente 1080p + 360p) y video limpio sin subs quemados.
 *   - Subtítulos multi-idioma (.vtt separados) + marcas de intro/outro.
 */

const MEGAPLAY_ORIGIN = 'https://megaplay.buzz';
const MEGAPLAY_ANI_TOTAL_BUDGET_MS = 10000;
const MEGAPLAY_ENRICH_TIMEOUT_MS = 3500;

/** Interruptor de producción: apágalo con KAZE_MEGAPLAY_ANI_ENABLED=0 sin desplegar. */
export function megaplayAniEnabled(): boolean {
  return process.env.KAZE_MEGAPLAY_ANI_ENABLED !== '0';
}

function buildMarkers(details: Pick<MegaPlayResult, 'intro' | 'outro'>) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  if (details.intro && Number(details.intro.end) > Number(details.intro.start || 0)) {
    markers.push({
      kind: 'intro',
      start: Number(details.intro.start) || 0,
      end: Number(details.intro.end) || 0,
    });
  }
  if (details.outro && Number(details.outro.end) > Number(details.outro.start || 0)) {
    markers.push({
      kind: 'outro',
      start: Number(details.outro.start) || 0,
      end: Number(details.outro.end) || 0,
    });
  }
  return markers;
}

function mergeMultiLangTracks(
  primary: ResolvedStream['asset']['subtitles'],
  extra: ResolvedStream['asset']['subtitles'],
): ResolvedStream['asset']['subtitles'] {
  const combined: ResolvedStream['asset']['subtitles'] = [];
  const seenSrc = new Set<string>();
  const seenLabel = new Set<string>();
  for (const track of [...primary, ...extra]) {
    const labelKey = `${track.lang}:${track.label.trim().toLowerCase()}`;
    if (seenSrc.has(track.src) || seenLabel.has(labelKey)) continue;
    seenSrc.add(track.src);
    seenLabel.add(labelKey);
    combined.push(track);
  }
  return combined.sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));
}

function isTransientMegaPlayError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/MegaPlay HTTP (?:403|429|5\d\d)/i.test(message)) return true;
  if (/MegaPlay HTTP 404|file id not found|no sources/i.test(message)) return false;
  return true;
}

export async function resolveFromMegaPlayAni(
  anilistId: number,
  episode: number,
  preferredAudio: string = 'sub',
  codecPreference?: 'av1' | 'h264',
  excludeAssetIds: string[] = [],
): Promise<ResolvedStream | null> {
  if (!megaplayAniEnabled() || !anilistId || !Number.isFinite(episode) || episode < 1) return null;
  // Solo sirve japonés (sub) e inglés (dub); nunca doblaje español.
  if (preferredAudio !== 'sub' && preferredAudio !== 'ingles') return null;
  if (!isProviderAvailable('megaplay-ani')) return null;

  const isDub = preferredAudio === 'ingles';
  const mode: 'sub' | 'dub' = isDub ? 'dub' : 'sub';
  const assetId = `megaplay-ani-hls-${anilistId}-${episode}-${mode}`;
  if (excludeAssetIds.includes(assetId)) return null;

  const deadline = Date.now() + MEGAPLAY_ANI_TOTAL_BUDGET_MS;
  const embedUrl = `${MEGAPLAY_ORIGIN}/stream/ani/${anilistId}/${episode}/${mode}`;

  let details: MegaPlayResult;
  try {
    details = await extractMegaPlayDetails(embedUrl, `${MEGAPLAY_ORIGIN}/`);
  } catch (err) {
    recordProviderOutcome('megaplay-ani', isTransientMegaPlayError(err) ? 'failed' : 'empty');
    return null;
  }

  const referer = `${details.origin}/`;
  let masterUrl: string | null = null;
  let master: Awaited<ReturnType<typeof inspectHlsMaster>> = null;
  for (const source of details.sources) {
    const left = Math.max(1, Math.min(4500, deadline - Date.now()));
    if (Date.now() >= deadline) break;
    const inspected = await inspectHlsMaster(source.url, referer, left);
    if (!inspected) continue;
    if (codecPreference === 'h264' && /av01/i.test(inspected.codecs) && !/avc1/i.test(inspected.codecs)) {
      continue;
    }
    masterUrl = source.url;
    master = inspected;
    break;
  }

  if (!masterUrl || !master) {
    recordProviderOutcome('megaplay-ani', 'failed');
    return null;
  }

  let subtitles = normalizeSoftsubTracks(details.tracks, referer);
  // En doblaje inglés suele venir solo la pista en inglés; completamos los demás idiomas desde /sub.
  if (isDub && (!subtitles.some((t) => t.lang.startsWith('es')) || subtitles.length <= 1)) {
    const enrichTimeout = Math.min(MEGAPLAY_ENRICH_TIMEOUT_MS, deadline - Date.now());
    if (enrichTimeout > 600) {
      try {
        const subDetails = await Promise.race([
          extractMegaPlayDetails(`${MEGAPLAY_ORIGIN}/stream/ani/${anilistId}/${episode}/sub`, `${MEGAPLAY_ORIGIN}/`),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), enrichTimeout)),
        ]);
        if (subDetails?.tracks?.length) {
          subtitles = mergeMultiLangTracks(
            subtitles,
            normalizeSoftsubTracks(subDetails.tracks, `${subDetails.origin}/`),
          );
        }
      } catch {
        // mejor esfuerzo: conserva las pistas del dub
      }
    }
  }

  recordProviderOutcome('megaplay-ani', 'found');
  return {
    serverName: `MegaPlay ${isDub ? 'Dub' : 'Sub'} (Multi)`,
    audioLanguage: isDub ? 'en' : 'ja',
    quality: master.height ? `${master.height}p` : '1080p',
    qualityVerified: master.height > 0,
    serverType: 'fast',
    asset: {
      id: assetId,
      kind: 'hls',
      src: toClientProxyUrl(masterUrl, referer),
      subtitles,
      markers: buildMarkers(details),
      duration: master.duration || 1440,
      durationVerified: master.duration > 0,
    },
  };
}
