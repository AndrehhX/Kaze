import { providerSubtitleLang } from '../../subtitle-languages';
import type { SubtitleTrackAsset } from '../../types';
import { USER_AGENT, fetchWithWorkerFallback, toClientProxyUrl } from './http';

export type HlsMasterInfo = {
  height: number;
  codecs: string;
  duration: number;
  firstSegmentUrl?: string;
  audioLanguages?: string[];
};

export type InspectHlsOptions = {
  decode?: (raw: string) => string;
};

function decodeIfNeeded(raw: string, decode?: (raw: string) => string): string {
  if (!decode) return raw;
  try {
    return decode(raw);
  } catch {
    return raw;
  }
}

export type RawTrackInput = {
  file?: string;
  url?: string;
  label?: string;
  srclang?: string;
  lang?: string;
  kind?: string;
  default?: boolean;
};

/**
 * Descarga e inspecciona un manifiesto HLS maestro: obtiene la resolución máxima
 * real, los códecs declarados y la duración sumando los `#EXTINF` de la variante.
 */
export async function inspectHlsMaster(
  url: string,
  referer: string,
  timeoutMs = 4500,
  options?: InspectHlsOptions,
): Promise<HlsMasterInfo | null> {
  try {
    const res = await fetchWithWorkerFallback(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/vnd.apple.mpegurl,text/plain,*/*',
        ...(referer ? { Referer: referer } : {}),
      },
      timeoutMs,
      referer,
    });
    if (!res.ok) return null;
    const text = decodeIfNeeded(await res.text(), options?.decode);
    if (!text.trimStart().startsWith('#EXTM3U')) return null;

    let height = 0;
    let codecs = '';
    let variantUrl: string | null = null;
    let pendingVariant: string | null = null;
    const audioLanguages: string[] = [];
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/i.test(line)) {
        const lang = line.match(/LANGUAGE="([^"]+)"/i)?.[1]?.trim().toLowerCase();
        const name = line.match(/NAME="([^"]+)"/i)?.[1]?.trim().toLowerCase();
        if (lang && !audioLanguages.includes(lang)) audioLanguages.push(lang);
        if (name && !audioLanguages.includes(name)) audioLanguages.push(name);
        continue;
      }
      if (line.startsWith('#EXT-X-STREAM-INF')) {
        const h = Number(line.match(/RESOLUTION=\d+x(\d+)/i)?.[1] ?? 0);
        const codec = line.match(/CODECS="([^"]+)"/i)?.[1] ?? '';
        pendingVariant = line;
        if (h > height) {
          height = h;
          codecs = codec;
          variantUrl = null;
        } else if (codec) {
          codecs += `,${codec}`;
        }
        continue;
      }
      const trimmed = line.trim();
      if (pendingVariant && trimmed && !trimmed.startsWith('#')) {
        if (!variantUrl && (!height || pendingVariant.includes(`x${height}`))) {
          variantUrl = new URL(trimmed, url).href;
        }
        pendingVariant = null;
      }
    }

    let duration = 0;
    let firstSegmentUrl: string | undefined;
    const firstMedia = text
      .split(/\r?\n/)
      .find((line) => line.trim() && !line.trim().startsWith('#'));
    const variant = variantUrl ?? (firstMedia ? new URL(firstMedia.trim(), url).href : null);
    if (variant) {
      try {
        const vRes = await fetchWithWorkerFallback(variant, {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/vnd.apple.mpegurl,text/plain,*/*',
            ...(referer ? { Referer: referer } : {}),
          },
          timeoutMs,
          referer,
        });
        if (vRes.ok) {
          const variantText = decodeIfNeeded(await vRes.text(), options?.decode);
          for (const m of variantText.matchAll(/#EXTINF:([\d.]+)/g)) {
            duration += Number(m[1]) || 0;
          }
          const segLine = variantText
            .split(/\r?\n/)
            .find((line) => line.trim() && !line.trim().startsWith('#'));
          if (segLine) {
            firstSegmentUrl = new URL(segLine.trim(), variant).href;
          }
        }
      } catch {
        // duración opcional
      }
    }

    return {
      height,
      codecs,
      duration: Math.round(duration),
      ...(firstSegmentUrl ? { firstSegmentUrl } : {}),
      ...(audioLanguages.length ? { audioLanguages } : {}),
    };
  } catch {
    return null;
  }
}

/** Filtra pistas de miniaturas/thumbnails, normaliza idiomas y prioriza español. */
export function normalizeSoftsubTracks(tracks: RawTrackInput[] | undefined, referer: string): SubtitleTrackAsset[] {
  if (!Array.isArray(tracks) || !tracks.length) return [];
  const seen = new Set<string>();
  const out: SubtitleTrackAsset[] = [];
  for (const track of tracks) {
    const file = (track.file ?? track.url ?? '').trim();
    if (!file) continue;
    const kind = (track.kind ?? '').toLowerCase();
    if (kind === 'thumbnails' || /thumb|sprite|preview|storyboard/i.test(`${track.label ?? ''} ${file}`)) {
      continue;
    }
    if (kind && !/subtitles?|captions?/i.test(kind)) continue;
    if (seen.has(file)) continue;
    seen.add(file);
    const label = (track.label || track.lang || track.srclang || 'Subtítulos').trim();
    const lang = providerSubtitleLang(track.srclang || track.lang || label);
    out.push({
      label,
      lang,
      src: toClientProxyUrl(file, referer),
      default: Boolean(track.default),
    });
  }
  return out.sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));
}
