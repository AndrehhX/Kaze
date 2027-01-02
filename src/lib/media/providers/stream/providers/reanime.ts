import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { canExtractFlixcloud, decryptFlixPlaylist, extractFlixcloud, type FlixcloudResult } from '../flixcloud';
import { inspectHlsMaster, normalizeSoftsubTracks } from '../hls';
import { USER_AGENT, fetchWithWorkerFallback, toClientProxyUrl } from '../http';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: Reanime + FlixCloud HD-2 (https://reanime.to/api/flix/<id>/<ep>).
 *
 * Resuelve directo por AniList ID en una sola consulta:
 *   - Audio dual en HLS (japonés `jpn` Native + doblaje inglés `eng` English).
 *   - Multi-calidad (1080p + 480p).
 *   - Subtítulos suaves multi-idioma (.ass/.srt) + capítulos de intro/outro.
 *   - Prioriza HD-2 (`_v8`), que no ata JWT al `client_ip` del servidor.
 */

const REANIME_ORIGIN = 'https://reanime.to';
const REANIME_TOTAL_BUDGET_MS = 10000;

type ReanimeServer = {
  serverName?: string;
  dataLink?: string;
  dataType?: string;
  hardsub?: boolean;
};

/** Interruptor de producción: apágalo con KAZE_REANIME_ENABLED=0 sin desplegar. */
export function reanimeEnabled(): boolean {
  return process.env.KAZE_REANIME_ENABLED !== '0';
}

function buildMarkers(details: Pick<FlixcloudResult, 'intro' | 'outro'>) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  if (details.intro && Number(details.intro.end) > Number(details.intro.start ?? 0)) {
    markers.push({
      kind: 'intro',
      start: Number(details.intro.start) || 0,
      end: Number(details.intro.end) || 0,
    });
  }
  if (details.outro && Number(details.outro.end) > Number(details.outro.start ?? 0)) {
    markers.push({
      kind: 'outro',
      start: Number(details.outro.start) || 0,
      end: Number(details.outro.end) || 0,
    });
  }
  return markers;
}

function isIpBoundTokenUrl(url: string): boolean {
  return /[?&]token=/i.test(url);
}

function rankServers(servers: ReanimeServer[], requestedType: 'sub' | 'dub'): ReanimeServer[] {
  return servers
    .filter((s) => s.dataType === requestedType && typeof s.dataLink === 'string' && canExtractFlixcloud(s.dataLink) && !s.hardsub)
    .sort((a, b) => {
      const score = (s: ReanimeServer) => (/^HD-2$/i.test(s.serverName ?? '') || /[?&]v=2\b/.test(s.dataLink ?? '') ? 0 : 1);
      return score(a) - score(b);
    });
}

function hasRequestedAudio(audioLanguages: string[] | undefined, isDub: boolean): boolean {
  if (!audioLanguages || !audioLanguages.length) return true;
  if (isDub) {
    return audioLanguages.some((l) => l === 'eng' || l === 'en' || l === 'english');
  }
  return audioLanguages.some((l) => l === 'jpn' || l === 'ja' || l === 'native' || l === 'japanese');
}

export async function resolveFromReanime(
  anilistId: number,
  episode: number,
  preferredAudio: string = 'sub',
  codecPreference?: 'av1' | 'h264',
  excludeAssetIds: string[] = [],
): Promise<ResolvedStream | null> {
  if (!reanimeEnabled() || !anilistId || !Number.isFinite(episode) || episode < 1) return null;
  // Solo sirve japonés (sub) e inglés (dub); nunca doblaje latino/castellano.
  if (preferredAudio !== 'sub' && preferredAudio !== 'ingles') return null;
  if (!isProviderAvailable('reanime')) return null;

  const isDub = preferredAudio === 'ingles';
  const mode: 'sub' | 'dub' = isDub ? 'dub' : 'sub';
  const assetId = `reanime-hls-${anilistId}-${episode}-${mode}`;
  if (excludeAssetIds.includes(assetId)) return null;

  const deadline = Date.now() + REANIME_TOTAL_BUDGET_MS;

  let servers: ReanimeServer[] = [];
  try {
    const res = await fetchWithWorkerFallback(`${REANIME_ORIGIN}/api/flix/${anilistId}/${episode}`, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        Referer: `${REANIME_ORIGIN}/`,
      },
      timeoutMs: Math.min(4500, deadline - Date.now()),
      referer: `${REANIME_ORIGIN}/`,
    });
    if (!res.ok) {
      recordProviderOutcome('reanime', res.status === 404 ? 'empty' : 'failed');
      return null;
    }
    const payload = (await res.json()) as { success?: boolean; servers?: ReanimeServer[] };
    servers = Array.isArray(payload.servers) ? payload.servers : [];
  } catch {
    recordProviderOutcome('reanime', 'failed');
    return null;
  }

  const candidates = rankServers(servers, mode);
  if (!candidates.length) {
    recordProviderOutcome('reanime', 'empty');
    return null;
  }

  const referer = 'https://flixcloud.cc/';
  for (const server of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 600 || !server.dataLink) break;
    let extracted: FlixcloudResult | null = null;
    try {
      extracted = await extractFlixcloud(server.dataLink, `${REANIME_ORIGIN}/`, Math.min(4500, remaining));
    } catch {
      continue;
    }
    if (!extracted?.url || isIpBoundTokenUrl(extracted.url)) continue;

    const inspectTimeout = Math.min(4000, deadline - Date.now());
    if (inspectTimeout <= 400) break;
    const master = await inspectHlsMaster(extracted.url, referer, inspectTimeout, {
      decode: (raw) => decryptFlixPlaylist(raw, extracted.playlistKey),
    });
    if (!master) continue;
    if (!hasRequestedAudio(master.audioLanguages, isDub)) continue;
    if (codecPreference === 'h264' && /av01/i.test(master.codecs) && !/avc1/i.test(master.codecs)) {
      continue;
    }

    const subtitles = normalizeSoftsubTracks(
      extracted.subtitles.map((t) => ({
        file: t.url,
        label: t.language || 'Subtítulos',
        kind: 'captions',
        default: t.default,
      })),
      referer,
    );

    recordProviderOutcome('reanime', 'found');
    return {
      serverName: `Reanime ${isDub ? 'Dub' : 'Sub'} (${server.serverName || 'HD-2'})`,
      audioLanguage: isDub ? 'en' : 'ja',
      quality: master.height ? `${master.height}p` : '1080p',
      qualityVerified: master.height > 0,
      serverType: 'fast',
      asset: {
        id: assetId,
        kind: 'hls',
        src: toClientProxyUrl(extracted.url, referer, '', {
          ...(extracted.playlistKey ? { pk: extracted.playlistKey } : {}),
          audio: isDub ? 'eng' : 'jpn',
        }),
        subtitles,
        markers: buildMarkers(extracted),
        duration: master.duration || 1440,
        durationVerified: master.duration > 0,
      },
    };
  }

  recordProviderOutcome('reanime', 'failed');
  return null;
}
