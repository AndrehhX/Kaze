import { BoundedTtlCache } from '@/lib/bounded-cache';
import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { sourceEpisodeForSlug } from '../episodes';
import { inspectHlsMaster, normalizeSoftsubTracks, type RawTrackInput } from '../hls';
import { USER_AGENT, toClientProxyUrl } from '../http';
import { canExtractMegaPlay, extractMegaPlayDetails } from '../megaplay';
import { SLUG_CACHE_TTL_MS } from '../slug-catalog';
import { cleanSearchTitle, matchBestSlug } from '../title';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: GogoAnime (gogoanime.by — API REST WordPress + MegaPlay/AniHoshi).
 *
 * Flujo sin heurísticas frágiles de búsqueda HTML:
 *   /wp-json/wp/v2/categories?search=<título> → /wp-json/wp/v2/posts?categories=<id>
 *   → página del episodio (#w-servers con data-type="sub" | "dub")
 *   → player iframe → MegaPlay (HLS multi-calidad + softsubs) o AniHoshi (R2 MP4 + .vtt).
 *
 * Solo sirve audio japonés (sub) y doblaje inglés (dub); nunca doblaje español.
 */

const GOGO_ORIGIN = 'https://gogoanime.by';
const ANIHOSHI_ORIGIN = 'https://play.anihoshi.tv';
const GOGO_TIMEOUT_MS = 5000;
const GOGO_TOTAL_BUDGET_MS = 12000;

type GogoCategory = { id: number; slug: string };
type GogoServer = { name: string; playerUrl: string; type: string };

const categoryCache = new BoundedTtlCache<string, GogoCategory | null>(300, SLUG_CACHE_TTL_MS);

/** Interruptor de producción: apágalo con KAZE_GOGOANIME_ENABLED=0 sin desplegar. */
export function gogoanimeEnabled(): boolean {
  return process.env.KAZE_GOGOANIME_ENABLED !== '0';
}

export function resetGogoAnimeCache(): void {
  categoryCache.clear();
}

function remaining(deadline: number, cap = GOGO_TIMEOUT_MS): number {
  return Math.max(0, Math.min(cap, deadline - Date.now()));
}

async function fetchText(
  url: string,
  referer: string,
  deadline: number,
  onTransientFailure?: () => void,
): Promise<string | null> {
  const timeout = remaining(deadline);
  if (timeout <= 0) return null;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/json,*/*',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(Math.max(1, timeout)),
    });
    if (!res.ok) {
      if (res.status === 403 || res.status === 429 || res.status >= 500) onTransientFailure?.();
      return null;
    }
    return await res.text();
  } catch {
    onTransientFailure?.();
    return null;
  }
}

async function findGogoCategory(
  title: string,
  romajiTitle: string,
  format: string | null | undefined,
  deadline: number,
  onTransientFailure?: () => void,
): Promise<GogoCategory | null> {
  const cacheKey = `${title}:${romajiTitle}:${format ?? ''}`;
  const cached = categoryCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const queries = [...new Set([romajiTitle, title].map((q) => cleanSearchTitle(q)).filter(Boolean))];
  const slugToCat = new Map<string, GogoCategory>();

  for (const q of queries) {
    if (remaining(deadline) <= 0) break;
    const raw = await fetchText(
      `${GOGO_ORIGIN}/wp-json/wp/v2/categories?search=${encodeURIComponent(q)}&per_page=25&_fields=id,slug,name`,
      `${GOGO_ORIGIN}/`,
      deadline,
      onTransientFailure,
    );
    if (!raw) continue;
    try {
      const items = JSON.parse(raw) as Array<{ id?: number; slug?: string }>;
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (item.id && item.slug) slugToCat.set(item.slug, { id: item.id, slug: item.slug });
      }
    } catch {
      // ignora respuesta no JSON
    }
    if (slugToCat.size > 0) {
      const matched = matchBestSlug([...slugToCat.keys()], title, romajiTitle, format);
      if (matched) {
        const hit = slugToCat.get(matched) ?? null;
        categoryCache.set(cacheKey, hit);
        return hit;
      }
    }
  }

  const best = slugToCat.size ? matchBestSlug([...slugToCat.keys()], title, romajiTitle, format) : null;
  const hit = best ? slugToCat.get(best) ?? null : null;
  if (hit) categoryCache.set(cacheKey, hit);
  return hit;
}

export function pickGogoEpisodeLink(
  posts: Array<{ slug?: string; link?: string }>,
  episodeNumber: number,
): string | null {
  const exactRe = new RegExp(`-episode-0*${episodeNumber}(?:-english-(?:sub|dub)bed)?$`, 'i');
  const flexRe = new RegExp(`-episode-0*${episodeNumber}(?:-|$)`, 'i');
  const exact = posts.find((p) => p.slug && p.link && exactRe.test(p.slug));
  if (exact?.link) return exact.link;
  const flex = posts.find((p) => p.slug && p.link && flexRe.test(p.slug));
  return flex?.link ?? null;
}

export function parseGogoServers(html: string, isDub: boolean): GogoServer[] {
  const sectionStart = html.indexOf('id="w-servers"');
  if (sectionStart < 0) return [];
  const section = html.slice(sectionStart, sectionStart + 12000);
  const targetType = isDub ? 'dub' : 'sub';
  const servers: GogoServer[] = [];

  for (const block of section.matchAll(/<div\s+class="type"\s+data-type="([^"]+)"[^>]*>([\s\S]*?)<\/div>/gi)) {
    const type = block[1].toLowerCase();
    if (type !== targetType) continue;
    for (const li of block[2].matchAll(/<li[^>]+data-src="([^"]+)"[^>]*>([\s\S]*?)<\/li>/gi)) {
      const playerUrl = li[1].replace(/&amp;/g, '&').trim();
      const name = li[2].replace(/<[^>]+>/g, '').trim() || 'Servidor';
      if (playerUrl) servers.push({ name, playerUrl, type });
    }
  }
  return servers;
}

function orderGogoServers(servers: GogoServer[], serverPref: 'fast' | 'clean'): GogoServer[] {
  const rank = (name: string) => {
    const lower = name.toLowerCase();
    if (serverPref === 'fast') {
      if (lower === 'hd-1') return 0;
      if (lower.startsWith('vidstream')) return 1;
      if (lower === 'vidplay') return 2;
      if (lower === 'hoshi') return 9;
      return 3;
    }
    if (lower === 'hoshi') return 0;
    if (lower === 'mega') return 1;
    return 5;
  };
  return [...servers].sort((a, b) => rank(a.name) - rank(b.name));
}

type AniHoshiAudioEntry = {
  duration?: number;
  providers?: Array<{ type?: string; parts?: Array<{ url?: string; duration?: number }> }>;
  subtitles?: RawTrackInput[];
  skip?: { intro?: [number, number]; outro?: [number, number] };
};

export function extractAniHoshiFromHtml(
  html: string,
  targetAudio: 'sub' | 'dub',
): { mp4Url: string; duration: number; tracks: RawTrackInput[]; markers: { kind: 'intro' | 'outro'; start: number; end: number }[] } | null {
  const audiosMatch = html.match(/\baudios:\s*(\{[\s\S]*?\}),\s*start:/);
  if (!audiosMatch) return null;
  try {
    const audios = JSON.parse(audiosMatch[1]) as Record<string, AniHoshiAudioEntry>;
    const entry = audios[targetAudio];
    if (!entry) return null;
    const r2Provider = (entry.providers ?? []).find((p) => p.type === 'r2' && Array.isArray(p.parts) && p.parts.length === 1);
    const mp4Url = r2Provider?.parts?.[0]?.url;
    if (!mp4Url || !/^https?:\/\//i.test(mp4Url)) return null;
    const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
    if (Array.isArray(entry.skip?.intro) && entry.skip.intro.length === 2) {
      markers.push({ kind: 'intro', start: Number(entry.skip.intro[0]) || 0, end: Number(entry.skip.intro[1]) || 0 });
    }
    if (Array.isArray(entry.skip?.outro) && entry.skip.outro.length === 2) {
      markers.push({ kind: 'outro', start: Number(entry.skip.outro[0]) || 0, end: Number(entry.skip.outro[1]) || 0 });
    }
    return {
      mp4Url,
      duration: Math.round(Number(entry.duration ?? r2Provider?.parts?.[0]?.duration ?? 0)) || 1440,
      tracks: Array.isArray(entry.subtitles) ? entry.subtitles : [],
      markers,
    };
  } catch {
    return null;
  }
}

export async function resolveFromGogoAnime(
  animeTitle: string,
  episode: number,
  preferredAudio: string = 'sub',
  romajiTitle = '',
  preferredServer: 'fast' | 'clean' = 'fast',
  format?: string | null,
  sourceEpisodeOffset = 0,
  codecPreference?: 'av1' | 'h264',
): Promise<ResolvedStream | null> {
  if (!gogoanimeEnabled()) return null;
  if (preferredAudio === 'latino' || preferredAudio === 'castellano') return null;
  if (!isProviderAvailable('gogoanime')) return null;

  const isDub = preferredAudio === 'ingles';
  const targetAudio: 'sub' | 'dub' = isDub ? 'dub' : 'sub';
  const deadline = Date.now() + GOGO_TOTAL_BUDGET_MS;
  let transientFailures = 0;
  const markTransient = () => {
    transientFailures++;
  };

  const category = await findGogoCategory(animeTitle, romajiTitle, format, deadline, markTransient);
  if (!category) {
    recordProviderOutcome('gogoanime', transientFailures > 0 ? 'failed' : 'empty');
    return null;
  }

  const targetEp = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, category.slug);
  if (targetEp == null) return null;

  let epLink: string | null = null;
  const postsRaw = await fetchText(
    `${GOGO_ORIGIN}/wp-json/wp/v2/posts?categories=${category.id}&per_page=100&_fields=slug,link`,
    `${GOGO_ORIGIN}/category/${category.slug}/`,
    deadline,
    markTransient,
  );
  if (postsRaw) {
    try {
      const posts = JSON.parse(postsRaw) as Array<{ slug?: string; link?: string }>;
      if (Array.isArray(posts)) epLink = pickGogoEpisodeLink(posts, targetEp);
    } catch {
      // sigue con búsqueda puntual
    }
  }
  if (!epLink && remaining(deadline) > 0) {
    const searchRaw = await fetchText(
      `${GOGO_ORIGIN}/wp-json/wp/v2/posts?categories=${category.id}&search=${encodeURIComponent(`episode-${targetEp}`)}&per_page=20&_fields=slug,link`,
      `${GOGO_ORIGIN}/category/${category.slug}/`,
      deadline,
      markTransient,
    );
    if (searchRaw) {
      try {
        const posts = JSON.parse(searchRaw) as Array<{ slug?: string; link?: string }>;
        if (Array.isArray(posts)) epLink = pickGogoEpisodeLink(posts, targetEp);
      } catch {
        // ignora
      }
    }
  }

  if (!epLink) {
    recordProviderOutcome('gogoanime', transientFailures > 0 ? 'failed' : 'empty');
    return null;
  }

  const epHtml = await fetchText(epLink, `${GOGO_ORIGIN}/category/${category.slug}/`, deadline, markTransient);
  if (!epHtml) {
    recordProviderOutcome('gogoanime', 'failed');
    return null;
  }

  const servers = orderGogoServers(parseGogoServers(epHtml, isDub), preferredServer);
  if (!servers.length) {
    recordProviderOutcome('gogoanime', 'empty');
    return null;
  }

  for (const srv of servers.slice(0, 4)) {
    if (remaining(deadline) <= 0) break;
    const playerHtml = await fetchText(srv.playerUrl, epLink, deadline, markTransient);
    if (!playerHtml) continue;
    const iframeSrc = playerHtml.match(/<iframe[^>]+src="([^"]+)"/i)?.[1]?.replace(/&amp;/g, '&');
    if (!iframeSrc) continue;

    if (preferredServer === 'fast' && canExtractMegaPlay(iframeSrc)) {
      try {
        const details = await extractMegaPlayDetails(iframeSrc, `${GOGO_ORIGIN}/`);
        const m3u8 = details.sources[0]?.url;
        if (!m3u8) continue;
        const referer = `${details.origin}/`;
        const master = await inspectHlsMaster(m3u8, referer, remaining(deadline, 4500));
        if (!master) continue;
        if (codecPreference === 'h264' && /av01/i.test(master.codecs) && !/avc1/i.test(master.codecs)) continue;

        const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
        if (details.intro && (details.intro.start || details.intro.end)) {
          markers.push({ kind: 'intro', start: Number(details.intro.start) || 0, end: Number(details.intro.end) || 0 });
        }
        if (details.outro && (details.outro.start || details.outro.end)) {
          markers.push({ kind: 'outro', start: Number(details.outro.start) || 0, end: Number(details.outro.end) || 0 });
        }

        recordProviderOutcome('gogoanime', 'found');
        return {
          serverName: `GogoAnime ${isDub ? 'Dub' : 'Sub'} (${srv.name})`,
          audioLanguage: isDub ? 'en' : 'ja',
          quality: master.height ? `${master.height}p` : '1080p',
          qualityVerified: master.height > 0,
          serverType: 'fast',
          asset: {
            id: `gogoanime-hls-${category.id}-${targetEp}-${targetAudio}`,
            kind: 'hls',
            src: toClientProxyUrl(m3u8, referer),
            subtitles: normalizeSoftsubTracks(details.tracks, referer),
            markers,
            duration: master.duration || 1440,
            durationVerified: master.duration > 0,
          },
        };
      } catch {
        continue;
      }
    }

    if (preferredServer === 'clean' && /anihoshi\.tv\/embed\//i.test(iframeSrc)) {
      const hoshiHtml = await fetchText(iframeSrc, `${GOGO_ORIGIN}/`, deadline, markTransient);
      if (!hoshiHtml) continue;
      const extracted = extractAniHoshiFromHtml(hoshiHtml, targetAudio);
      if (!extracted) continue;
      recordProviderOutcome('gogoanime', 'found');
      return {
        serverName: `GogoAnime ${isDub ? 'Dub' : 'Sub'} (AniHoshi MP4 Directo)`,
        audioLanguage: isDub ? 'en' : 'ja',
        quality: '1080p',
        qualityVerified: false,
        serverType: 'clean',
        asset: {
          id: `gogoanime-mp4-${category.id}-${targetEp}-${targetAudio}`,
          kind: 'mp4',
          src: toClientProxyUrl(extracted.mp4Url, `${ANIHOSHI_ORIGIN}/`),
          subtitles: normalizeSoftsubTracks(extracted.tracks, `${ANIHOSHI_ORIGIN}/`),
          markers: extracted.markers,
          duration: extracted.duration,
          durationVerified: extracted.duration > 0,
        },
      };
    }
  }

  recordProviderOutcome('gogoanime', transientFailures > 0 ? 'failed' : 'empty');
  return null;
}
