import { BoundedTtlCache } from '@/lib/bounded-cache';
import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { inspectHlsMaster, normalizeSoftsubTracks, type RawTrackInput } from '../hls';
import { USER_AGENT, toClientProxyUrl } from '../http';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: MegaVid (megavid.buzz — HLS cp.megavid.buzz + MP4 R2 cdn.anihoshi.tv).
 *
 * Resuelve en una única petición por ID de MyAnimeList (sin búsqueda por slug):
 *   https://megavid.buzz/mal/<malId>/<episodio>/<sub|dub>/source
 * Devuelve un stream HLS multi-calidad o MP4 directo en R2, siempre acompañado
 * de pistas .vtt externas (softsubs, nunca subtítulos quemados).
 * Solo sirve audio japonés (sub) y doblaje inglés (dub); nunca doblaje español.
 */

const MEGAVID_ORIGIN = 'https://megavid.buzz';
const MEGAVID_TIMEOUT_MS = 5500;
const MEGAVID_CACHE_TTL_MS = 2 * 60 * 1000;

const payloadCache = new BoundedTtlCache<string, MegaVidSourcePayload | null>(150, MEGAVID_CACHE_TTL_MS);
const payloadInflight = new Map<string, Promise<MegaVidSourcePayload | null>>();

/** Interruptor de producción: apágalo con KAZE_MEGAVID_ENABLED=0 sin desplegar. */
export function megavidEnabled(): boolean {
  return process.env.KAZE_MEGAVID_ENABLED !== '0';
}

export type MegaVidSourcePayload = {
  status?: string;
  source?: string;
  type?: string;
  tracks?: RawTrackInput[];
  chapters?: Array<{ title?: string; start?: number; end?: number }>;
};

export function markersFromMegaVidChapters(chapters?: MegaVidSourcePayload['chapters']) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  for (const ch of chapters ?? []) {
    const start = Number(ch.start ?? 0);
    const end = Number(ch.end ?? 0);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const title = String(ch.title ?? '').toLowerCase();
    if (/intro|opening|\bop\b/.test(title)) markers.push({ kind: 'intro', start, end });
    else if (/outro|ending|\bed\b/.test(title)) markers.push({ kind: 'outro', start, end });
  }
  return markers;
}

async function fetchMegaVidPayload(malId: string | number, episode: number, mode: 'sub' | 'dub'): Promise<MegaVidSourcePayload | null> {
  const key = `${malId}:${episode}:${mode}`;
  const cached = payloadCache.get(key);
  if (cached !== undefined) return cached;
  const inflight = payloadInflight.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const embedReferer = `${MEGAVID_ORIGIN}/mal/${malId}/${episode}/${mode}`;
    const sourceUrl = `${embedReferer}/source`;
    try {
      const res = await fetch(sourceUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          Referer: embedReferer,
        },
        signal: AbortSignal.timeout(MEGAVID_TIMEOUT_MS),
      });
      if (res.status === 404) {
        recordProviderOutcome('megavid', 'empty');
        payloadCache.set(key, null);
        return null;
      }
      if (!res.ok) {
        if (res.status === 403 || res.status === 429 || res.status >= 500) {
          recordProviderOutcome('megavid', 'failed');
        }
        return null;
      }
      const data = (await res.json()) as MegaVidSourcePayload;
      if (data?.status === 'ok' && data?.source) {
        payloadCache.set(key, data);
        return data;
      }
      recordProviderOutcome('megavid', 'empty');
      payloadCache.set(key, null);
      return null;
    } catch {
      recordProviderOutcome('megavid', 'failed');
      return null;
    }
  })();

  payloadInflight.set(key, task);
  try {
    return await task;
  } finally {
    payloadInflight.delete(key);
  }
}

export function resetMegaVidCache(): void {
  payloadCache.clear();
  payloadInflight.clear();
}

export async function resolveFromMegaVid(
  malId: string | number | null | undefined,
  episode: number,
  preferredAudio: string = 'sub',
  preferredServer: 'fast' | 'clean' = 'fast',
  codecPreference?: 'av1' | 'h264',
): Promise<ResolvedStream | null> {
  if (!megavidEnabled()) return null;
  if (!malId || Number(malId) <= 0) return null;
  if (preferredAudio === 'latino' || preferredAudio === 'castellano') return null;
  if (!isProviderAvailable('megavid')) return null;

  const isDub = preferredAudio === 'ingles';
  const mode: 'sub' | 'dub' = isDub ? 'dub' : 'sub';
  const payload = await fetchMegaVidPayload(malId, episode, mode);
  const rawSource = payload?.source?.trim();
  if (!rawSource) return null;

  const isHls = payload?.type === 'hls' || /\.m3u8(?:$|[?#])/i.test(rawSource);
  if (preferredServer === 'fast' && !isHls) return null;
  if (preferredServer === 'clean' && isHls) return null;

  let trackReferer = `${MEGAVID_ORIGIN}/`;
  try {
    const firstTrack = payload?.tracks?.find((t) => t.file || t.url);
    const firstUrl = firstTrack?.file ?? firstTrack?.url;
    if (firstUrl && new URL(firstUrl).hostname.includes('anihoshi.tv')) {
      trackReferer = 'https://play.anihoshi.tv/';
    }
  } catch {
    // conserva megavid como referer
  }

  const subtitles = normalizeSoftsubTracks(payload?.tracks, trackReferer);
  const markers = markersFromMegaVidChapters(payload?.chapters);

  if (isHls) {
    const master = await inspectHlsMaster(rawSource, `${MEGAVID_ORIGIN}/`, 4500);
    if (!master) {
      recordProviderOutcome('megavid', 'failed');
      return null;
    }
    if (codecPreference === 'h264' && /av01/i.test(master.codecs) && !/avc1/i.test(master.codecs)) {
      return null;
    }
    recordProviderOutcome('megavid', 'found');
    const quality = master.height ? `${master.height}p` : '720p';
    return {
      serverName: `MegaVid ${isDub ? 'Dub' : 'Sub'} (HLS)`,
      audioLanguage: isDub ? 'en' : 'ja',
      quality,
      qualityVerified: master.height > 0,
      serverType: 'fast',
      asset: {
        id: `megavid-hls-${malId}-${episode}-${mode}`,
        kind: 'hls',
        src: toClientProxyUrl(rawSource, `${MEGAVID_ORIGIN}/`),
        subtitles,
        markers,
        duration: master.duration || 1440,
        durationVerified: master.duration > 0,
      },
    };
  }

  recordProviderOutcome('megavid', 'found');
  return {
    serverName: `MegaVid ${isDub ? 'Dub' : 'Sub'} (MP4 Directo)`,
    audioLanguage: isDub ? 'en' : 'ja',
    quality: '1080p',
    qualityVerified: false,
    serverType: 'clean',
    asset: {
      id: `megavid-mp4-${malId}-${episode}-${mode}`,
      kind: 'mp4',
      src: toClientProxyUrl(rawSource, trackReferer),
      subtitles,
      markers,
      duration: 1440,
    },
  };
}
