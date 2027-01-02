import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { inspectHlsMaster, normalizeSoftsubTracks } from '../hls';
import { USER_AGENT, fetchWithWorkerFallback, toClientProxyUrl } from '../http';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: Anixo Directo por AniList ID (usado por Anistream).
 *   `https://anixo.buzz/embed/ani/<id>/<ep>?player=custom&track=<sub|dub>`
 *
 * Entrega HLS 1080p limpio + hasta 9 subtítulos suaves .vtt (incluido español)
 * y marcas de intro/outro sin captcha ni reto Cloudflare.
 */

const ANIXO_ORIGIN = 'https://anixo.buzz';
const ANISTREAM_REFERER = 'https://anistream.one/';
const ANIXO_TOTAL_BUDGET_MS = 10000;

type AnixoStreamPayload = {
  success?: boolean;
  server?: string;
  streamUrl?: string;
  fallbackStreams?: Array<{ url?: string; streamUrl?: string }>;
  subtitles?: Array<{ url?: string; file?: string; label?: string; kind?: string; default?: boolean }>;
  intro?: { start?: number; end?: number } | null;
  outro?: { start?: number; end?: number } | null;
  track?: string;
};

/** Interruptor de producción: apágalo con KAZE_ANIXO_ENABLED=0 sin desplegar. */
export function anixoEnabled(): boolean {
  return process.env.KAZE_ANIXO_ENABLED !== '0';
}

function buildMarkers(payload: Pick<AnixoStreamPayload, 'intro' | 'outro'>) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  if (payload.intro && Number(payload.intro.end) > Number(payload.intro.start ?? 0)) {
    markers.push({
      kind: 'intro',
      start: Number(payload.intro.start) || 0,
      end: Number(payload.intro.end) || 0,
    });
  }
  if (payload.outro && Number(payload.outro.end) > Number(payload.outro.start ?? 0)) {
    markers.push({
      kind: 'outro',
      start: Number(payload.outro.start) || 0,
      end: Number(payload.outro.end) || 0,
    });
  }
  return markers;
}

function mergeTracks(
  primary: ResolvedStream['asset']['subtitles'],
  extra: ResolvedStream['asset']['subtitles'],
): ResolvedStream['asset']['subtitles'] {
  const combined: ResolvedStream['asset']['subtitles'] = [];
  const seenSrc = new Set<string>();
  const seenLabel = new Set<string>();
  for (const track of [...primary, ...extra]) {
    const key = `${track.lang}:${track.label.trim().toLowerCase()}`;
    if (seenSrc.has(track.src) || seenLabel.has(key)) continue;
    seenSrc.add(track.src);
    seenLabel.add(key);
    combined.push(track);
  }
  return combined.sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));
}

function canonicalMediaPath(urlStr?: string): string {
  if (!urlStr) return '';
  try {
    const u = new URL(urlStr);
    return `${u.origin}${u.pathname}`;
  } catch {
    return urlStr.split('?')[0];
  }
}

async function fetchAnixoEmbed(anilistId: number, episode: number, mode: 'sub' | 'dub', timeoutMs: number): Promise<{ payload: AnixoStreamPayload; status: number } | null> {
  const embedUrl = `${ANIXO_ORIGIN}/embed/ani/${anilistId}/${episode}?player=custom&track=${mode}`;
  const res = await fetchWithWorkerFallback(embedUrl, {
    headers: {
      'User-Agent': USER_AGENT,
      Referer: ANISTREAM_REFERER,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    timeoutMs,
    referer: ANISTREAM_REFERER,
  });
  if (!res.ok) return { payload: {}, status: res.status };
  const html = await res.text();
  const match = html.match(/window\.__INITIAL_STREAM__\s*=\s*(\{[\s\S]*?\});/);
  if (!match) return { payload: {}, status: res.status };
  try {
    return { payload: JSON.parse(match[1]) as AnixoStreamPayload, status: res.status };
  } catch {
    return { payload: {}, status: res.status };
  }
}

export async function resolveFromAnixo(
  anilistId: number,
  episode: number,
  preferredAudio: string = 'sub',
  codecPreference?: 'av1' | 'h264',
  excludeAssetIds: string[] = [],
): Promise<ResolvedStream | null> {
  if (!anixoEnabled() || !anilistId || !Number.isFinite(episode) || episode < 1) return null;
  if (preferredAudio !== 'sub' && preferredAudio !== 'ingles') return null;
  if (!isProviderAvailable('anixo')) return null;

  const isDub = preferredAudio === 'ingles';
  const mode: 'sub' | 'dub' = isDub ? 'dub' : 'sub';
  const assetId = `anixo-hls-${anilistId}-${episode}-${mode}`;
  if (excludeAssetIds.includes(assetId)) return null;

  const deadline = Date.now() + ANIXO_TOTAL_BUDGET_MS;
  const referer = `${ANIXO_ORIGIN}/`;

  let primaryFetch: { payload: AnixoStreamPayload; status: number } | null = null;
  let subPairFetch: { payload: AnixoStreamPayload; status: number } | null = null;

  try {
    const reqTimeout = Math.min(4500, deadline - Date.now());
    if (isDub) {
      // Anixo devuelve a veces el mismo stream japonés si no tiene dub real: pedimos /sub en paralelo para contrastar y enriquecer subs.
      const [dubRes, subRes] = await Promise.allSettled([
        fetchAnixoEmbed(anilistId, episode, 'dub', reqTimeout),
        fetchAnixoEmbed(anilistId, episode, 'sub', reqTimeout),
      ]);
      primaryFetch = dubRes.status === 'fulfilled' ? dubRes.value : null;
      subPairFetch = subRes.status === 'fulfilled' ? subRes.value : null;
    } else {
      primaryFetch = await fetchAnixoEmbed(anilistId, episode, 'sub', reqTimeout);
    }
  } catch {
    recordProviderOutcome('anixo', 'failed');
    return null;
  }

  if (!primaryFetch) {
    recordProviderOutcome('anixo', 'failed');
    return null;
  }
  const { payload, status } = primaryFetch;
  const candidateUrls = [
    payload.streamUrl,
    ...(payload.fallbackStreams ?? []).map((f) => f.streamUrl ?? f.url),
  ].filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)));

  if (!payload.success || !candidateUrls.length) {
    recordProviderOutcome('anixo', status === 404 ? 'empty' : 'failed');
    return null;
  }

  let selectedUrl: string | null = null;
  let master: Awaited<ReturnType<typeof inspectHlsMaster>> = null;
  for (const url of candidateUrls) {
    const left = Math.max(1, Math.min(4000, deadline - Date.now()));
    if (Date.now() >= deadline) break;
    const inspected = await inspectHlsMaster(url, referer, left);
    if (!inspected) continue;
    if (codecPreference === 'h264' && /av01/i.test(inspected.codecs) && !/avc1/i.test(inspected.codecs)) {
      continue;
    }
    selectedUrl = url;
    master = inspected;
    break;
  }

  if (!selectedUrl || !master) {
    recordProviderOutcome('anixo', 'failed');
    return null;
  }

  if (isDub) {
    const subUrl = subPairFetch?.payload?.streamUrl;
    if (subUrl && Date.now() < deadline - 300) {
      const subMaster = await inspectHlsMaster(subUrl, referer, Math.min(3000, deadline - Date.now()));
      if (
        subMaster?.firstSegmentUrl &&
        master.firstSegmentUrl &&
        canonicalMediaPath(subMaster.firstSegmentUrl) === canonicalMediaPath(master.firstSegmentUrl)
      ) {
        // Silenciosamente devolvió audio japonés bajo track=dub.
        recordProviderOutcome('anixo', 'empty');
        return null;
      }
    }
  }

  let subtitles = normalizeSoftsubTracks(payload.subtitles, referer);
  if (isDub && subPairFetch?.payload?.subtitles?.length && (!subtitles.some((t) => t.lang.startsWith('es')) || subtitles.length <= 1)) {
    subtitles = mergeTracks(subtitles, normalizeSoftsubTracks(subPairFetch.payload.subtitles, referer));
  }

  recordProviderOutcome('anixo', 'found');
  return {
    serverName: `Anixo ${isDub ? 'Dub' : 'Sub'} (Titan)`,
    audioLanguage: isDub ? 'en' : 'ja',
    quality: master.height ? `${master.height}p` : '1080p',
    qualityVerified: master.height > 0,
    serverType: 'fast',
    asset: {
      id: assetId,
      kind: 'hls',
      src: toClientProxyUrl(selectedUrl, referer, ANIXO_ORIGIN),
      subtitles,
      markers: buildMarkers(payload),
      duration: master.duration || 1440,
      durationVerified: master.duration > 0,
    },
  };
}
