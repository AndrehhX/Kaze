import { BoundedTtlCache } from '@/lib/bounded-cache';
import { providerSubtitleLang } from '../../../subtitle-languages';
import { USER_AGENT, getClientMediaUrl, toClientProxyUrl } from '../http';
import { sourceEpisodeForSlug } from '../episodes';
import { SLUG_CACHE_TTL_MS } from '../slug-catalog';
import { cleanSearchTitle, matchBestSlug } from '../title';
import { canExtractMegaPlay, extractMegaPlayDetails, type MegaPlayTrack } from '../megaplay';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: Anikoto (anikototv) vía MegaPlay.
 *
 * Anikoto rota de dominio; se resuelve el origen vivo una vez y se reutiliza.
 * El flujo es el de HiAnime/Zoro: buscar → /watch/{slug} → lista de episodios
 * (/ajax/episode/list) → lista de servidores (/ajax/server/list) → embed
 * (/ajax/server?get=) → MegaPlay → HLS + pistas de subtítulos.
 */

const ANIKOTO_KNOWN_HOSTS = ['https://anikototv.bz', 'https://anikototv.to', 'https://anikoto.cz'];
const ANIKOTO_BASE_TTL_MS = 6 * 60 * 60 * 1000;
const ANIKOTO_TIMEOUT_MS = 4000;
const ANIKOTO_TOTAL_BUDGET_MS = 14000;
const anikotoSlugCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);
let anikotoBaseCache: { origin: string; at: number } | null = null;

function anikotoRemaining(deadline: number, cap = ANIKOTO_TIMEOUT_MS): number {
  return Math.max(0, Math.min(cap, deadline - Date.now()));
}

/** Interruptor de producción: apágalo con KAZE_ANIKOTO_ENABLED=0 sin desplegar. */
export function anikotoEnabled(): boolean {
  return process.env.KAZE_ANIKOTO_ENABLED !== '0';
}

function debug(...args: unknown[]) {
  if (process.env.KAZE_ANIKOTO_DEBUG === '1') console.log('[anikoto]', ...args);
}

async function fetchText(url: string, referer?: string, timeout = ANIKOTO_TIMEOUT_MS, extraHeaders: Record<string, string> = {}): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json,*/*', ...(referer ? { Referer: referer } : {}), ...extraHeaders },
      signal: AbortSignal.timeout(timeout),
      redirect: 'follow',
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchJson(url: string, referer: string, timeout = ANIKOTO_TIMEOUT_MS): Promise<Record<string, unknown> | null> {
  const text = await fetchText(url, referer, timeout, { 'X-Requested-With': 'XMLHttpRequest' });
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function anikotoBase(force = false, deadline = Date.now() + ANIKOTO_TOTAL_BUDGET_MS): Promise<string> {
  if (!force && anikotoBaseCache && Date.now() - anikotoBaseCache.at < ANIKOTO_BASE_TTL_MS) return anikotoBaseCache.origin;
  const candidates = [...new Set([anikotoBaseCache?.origin, ...ANIKOTO_KNOWN_HOSTS].filter(Boolean) as string[])];
  for (const host of candidates) {
    const left = anikotoRemaining(deadline, 3500);
    if (left <= 0) break;
    const html = await fetchText(`${host}/`, undefined, left);
    if (html) {
      anikotoBaseCache = { origin: host, at: Date.now() };
      return host;
    }
  }
  return anikotoBaseCache?.origin ?? ANIKOTO_KNOWN_HOSTS[0];
}

async function findAnikotoSlug(
  title: string,
  romajiTitle: string,
  format: string | null | undefined,
  deadline: number,
): Promise<string | null> {
  const cacheKey = `${title}:${romajiTitle}:${format ?? ''}`;
  const cached = anikotoSlugCache.get(cacheKey);
  if (cached) return cached;
  const base = await anikotoBase(false, deadline);
  const queries = [...new Set([romajiTitle, title].map((q) => cleanSearchTitle(q)).filter(Boolean))];
  const candidates = new Set<string>();
  for (const query of queries) {
    const left = anikotoRemaining(deadline);
    if (left <= 0) break;
    const html = await fetchText(`${base}/filter?keyword=${encodeURIComponent(query)}`, `${base}/`, left);
    if (!html) continue;
    for (const match of html.matchAll(/\/watch\/([a-zA-Z0-9_-]+)/g)) candidates.add(match[1]);
  }
  if (!candidates.size) return null;
  const best = matchBestSlug([...candidates], title, romajiTitle, format);
  if (best) anikotoSlugCache.set(cacheKey, best);
  return best;
}

type AnikotoEpisode = { num: number; ids: string; mal: string; timestamp: string; slug: string; hasSub: boolean; hasDub: boolean };

export function parseEpisodeAnchors(html: string): AnikotoEpisode[] {
  const episodes: AnikotoEpisode[] = [];
  for (const anchor of html.matchAll(/<a\b([^>]*)>/g)) {
    const attrs = anchor[1];
    if (!/\bdata-num=/.test(attrs)) continue;
    const get = (name: string) => attrs.match(new RegExp(`data-${name}="([^"]*)"`))?.[1] ?? '';
    const num = Number.parseFloat(get('num'));
    if (!Number.isFinite(num)) continue;
    episodes.push({ num, ids: get('ids'), mal: get('mal'), timestamp: get('timestamp'), slug: get('slug'), hasSub: get('sub') === '1', hasDub: get('dub') === '1' });
  }
  return [...new Map(episodes.map((ep) => [ep.num, ep])).values()].sort((a, b) => a.num - b.num);
}

type AnikotoServer = { linkId: string; svId: string; name: string; type: string };

/** Softsub primero (pistas separadas) y hardsub después; dentro de cada grupo, el orden del sitio. */
export function orderServersForAudio(servers: AnikotoServer[], isDub: boolean): AnikotoServer[] {
  const softTypes = isDub ? ['dub'] : ['sub'];
  const hardTypes = isDub ? ['dsub'] : ['hsub'];
  return [
    ...servers.filter((server) => softTypes.includes(server.type)),
    ...servers.filter((server) => hardTypes.includes(server.type)),
  ];
}

export function parseServerList(html: string): AnikotoServer[] {
  const servers: AnikotoServer[] = [];
  for (const block of html.matchAll(/<div class="type" data-type="([^"]+)">([\s\S]*?)<\/ul>\s*<\/div>/g)) {
    const type = block[1];
    for (const li of block[2].matchAll(/<li\s+([^>]*data-link-id[^>]*)>([\s\S]*?)<\/li>/g)) {
      const linkId = li[1].match(/data-link-id="([^"]+)"/)?.[1];
      if (!linkId) continue;
      const svId = li[1].match(/data-sv-id="([^"]+)"/)?.[1] ?? '';
      const name = li[2].replace(/<[^>]+>/g, '').trim() || 'Servidor';
      servers.push({ linkId, svId, name, type });
    }
  }
  return servers;
}

async function inspectMaster(url: string, referer: string, deadline: number): Promise<{ height: number; codecs: string; duration: number }> {
  const left = anikotoRemaining(deadline);
  if (left <= 0) return { height: 0, codecs: '', duration: 0 };
  const text = await fetchText(url, referer, left);
  if (!text) return { height: 0, codecs: '', duration: 0 };
  let height = 0;
  let codecs = '';
  let variantUrl: string | null = null;
  let pendingVariant: string | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const resolution = line.match(/RESOLUTION=\d+x(\d+)/i);
      const codec = line.match(/CODECS="([^"]+)"/i);
      const h = resolution ? Number(resolution[1]) : 0;
      pendingVariant = line;
      if (h > height) {
        height = h;
        codecs = codec?.[1] ?? '';
        variantUrl = null; // se fija con la línea siguiente
      } else if (codec) {
        codecs += `,${codec[1]}`;
      }
      continue;
    }
    const trimmed = line.trim();
    if (pendingVariant && trimmed && !trimmed.startsWith('#')) {
      if (!variantUrl && (!height || pendingVariant.includes(`x${height}`))) variantUrl = new URL(trimmed, url).href;
      pendingVariant = null;
    }
  }
  // Duración real sumando los segmentos de la variante elegida.
  let duration = 0;
  const variant = variantUrl ?? new URL(text.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#')) ?? '', url).href;
  const vLeft = anikotoRemaining(deadline);
  const variantText = variant && vLeft > 0 ? await fetchText(variant, referer, vLeft) : null;
  if (variantText) {
    for (const match of variantText.matchAll(/#EXTINF:([\d.]+)/g)) duration += Number(match[1]) || 0;
  }
  return { height, codecs, duration: Math.round(duration) };
}

function markersFrom(intro: { start: number; end: number } | null, outro: { start: number; end: number } | null) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  if (intro && (intro.start || intro.end)) markers.push({ kind: 'intro', start: Number(intro.start) || 0, end: Number(intro.end) || 0 });
  if (outro && (outro.start || outro.end)) markers.push({ kind: 'outro', start: Number(outro.start) || 0, end: Number(outro.end) || 0 });
  return markers;
}

export async function resolveFromAnikoto(
  animeTitle: string,
  episode: number,
  preferredAudio: string = 'sub',
  romajiTitle = '',
  _preferredServer: 'fast' | 'clean' = 'fast',
  format?: string | null,
  sourceEpisodeOffset = 0,
  codecPreference?: 'av1' | 'h264',
): Promise<ResolvedStream | null> {
  if (!anikotoEnabled()) return null;
  // Anikoto (HiAnime) solo sirve japonés (sub) o doblaje inglés, nunca doblaje español.
  if (preferredAudio === 'latino' || preferredAudio === 'castellano') return null;
  const isDub = preferredAudio === 'ingles';
  const deadline = Date.now() + ANIKOTO_TOTAL_BUDGET_MS;
  const slug = await findAnikotoSlug(animeTitle, romajiTitle, format, deadline);
  if (!slug || anikotoRemaining(deadline) <= 0) return null;
  const base = await anikotoBase(false, deadline);
  const watchUrl = `${base}/watch/${slug}`;
  const watchHtml = await fetchText(watchUrl, `${base}/`, anikotoRemaining(deadline));
  if (!watchHtml) return null;
  const showId = watchHtml.match(/id="watch-main"[^>]*data-id="(\d+)"/)?.[1] ?? watchHtml.match(/data-id="(\d+)"/)?.[1];
  if (!showId || anikotoRemaining(deadline) <= 0) return null;
  debug('slug', slug, 'base', base, 'showId', showId);

  const episodeList = await fetchJson(`${base}/ajax/episode/list/${showId}`, watchUrl, anikotoRemaining(deadline));
  const episodes = parseEpisodeAnchors(String(episodeList?.result ?? ''));
  if (!episodes.length) return null;
  const targetNumber = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, slug);
  if (targetNumber == null || anikotoRemaining(deadline) <= 0) return null;
  const target = episodes.find((ep) => ep.num === targetNumber) ?? episodes.find((ep) => ep.num === episode);
  if (!target) {
    debug('episodio no encontrado', { targetNumber, episode, disponibles: episodes.slice(0, 5).map((ep) => ep.num) });
    return null;
  }
  debug('episodio', target.num, 'ids', Boolean(target.ids), 'sub', target.hasSub, 'dub', target.hasDub);

  const serverList = await fetchJson(`${base}/ajax/server/list?servers=${encodeURIComponent(target.ids)}`, watchUrl, anikotoRemaining(deadline));
  const servers = parseServerList(String(serverList?.result ?? ''));
  // Softsub primero (pistas separadas) y hardsub después: el vídeo limpio es preferible,
  // pero un hardsub sigue siendo mejor que no reproducir nada.
  const ordered = orderServersForAudio(servers, isDub);
  debug('servidores', servers.map((s) => `${s.type}:${s.name}`), 'elegidos', ordered.map((s) => `${s.type}:${s.name}`));

  for (const server of ordered.slice(0, 4)) {
    const left = anikotoRemaining(deadline);
    if (left <= 0) break;
    const resolved = await fetchJson(`${base}/ajax/server?get=${encodeURIComponent(server.linkId)}`, `${base}/`, left);
    const result = resolved?.result as { url?: string; skip_data?: { intro?: number[]; outro?: number[] } } | undefined;
    let embedUrl = result?.url;
    if (!embedUrl) continue;
    debug('embed', server.name, embedUrl);
    if (embedUrl.includes('#')) {
      try {
        const decoded = Buffer.from(embedUrl.split('#')[1], 'base64').toString('utf-8');
        if (decoded.includes('.m3u8') || /^https?:/.test(decoded)) embedUrl = decoded;
      } catch {
        // se queda el embed original
      }
    }

    let m3u8: string | null = null;
    let tracks: MegaPlayTrack[] = [];
    let origin = new URL(embedUrl).origin;
    let intro: { start: number; end: number } | null = null;
    let outro: { start: number; end: number } | null = null;
    if (result?.skip_data?.intro?.length === 2) intro = { start: Number(result.skip_data.intro[0]) || 0, end: Number(result.skip_data.intro[1]) || 0 };
    if (result?.skip_data?.outro?.length === 2) outro = { start: Number(result.skip_data.outro[0]) || 0, end: Number(result.skip_data.outro[1]) || 0 };

    if (/\.m3u8|\/m3u8\//i.test(embedUrl)) {
      m3u8 = embedUrl;
    } else if (canExtractMegaPlay(embedUrl)) {
      try {
        const details = await extractMegaPlayDetails(embedUrl, `${base}/`);
        m3u8 = details.sources[0]?.url ?? null;
        tracks = details.tracks;
        origin = details.origin;
        intro = details.intro ?? intro;
        outro = details.outro ?? outro;
      } catch {
        m3u8 = null;
      }
    }
    debug('m3u8', server.name, m3u8 ? m3u8.slice(0, 120) : null);
    if (!m3u8) continue;

    const referer = `${origin}/`;
    if (anikotoRemaining(deadline) <= 0) break;
    const master = await inspectMaster(m3u8, referer, deadline);
    if (codecPreference === 'h264' && /av01/i.test(master.codecs) && !/avc1/i.test(master.codecs)) continue;

    const quality = master.height ? `${master.height}p` : '1080p';
    const subtitles = tracks
      .filter((track): track is MegaPlayTrack & { file: string } => {
        if (!track.file) return false;
        // MegaPlay también lista miniaturas/previews como "tracks": no son subtítulos.
        if (/thumb|sprite|preview|image/i.test(`${track.label ?? ''} ${track.file} ${track.kind ?? ''}`)) return false;
        return !track.kind || /subtitle|caption/i.test(track.kind);
      })
      .map((track) => ({
        label: track.label || 'Subtítulos',
        lang: providerSubtitleLang(track.label || ''),
        src: toClientProxyUrl(track.file, referer),
        default: Boolean(track.default),
      }))
      .sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));

    const hardsub = server.type === 'hsub' || server.type === 'dsub';
    return {
      serverName: `Anikoto ${isDub ? 'Dub' : 'Sub'} (${server.name}${hardsub ? ' · hardsub' : ''})`,
      audioLanguage: isDub ? 'en' : 'ja',
      quality,
      qualityVerified: master.height > 0,
      serverType: 'fast',
      asset: {
        id: `anikoto-hls-${target.num}-${isDub ? 'dub' : 'sub'}`,
        kind: 'hls',
        src: getClientMediaUrl({ provider: 'anikoto-hls', targetUrl: m3u8, referer }),
        subtitles,
        markers: markersFrom(intro, outro),
        duration: master.duration || 1440,
        durationVerified: master.duration > 0,
      },
    };
  }
  return null;
}
