import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveFromAniFlow } from '@/lib/media/providers/stream/providers/aniflow';

/**
 * AniFlow se prueba con fetch simulado: su API real es de terceros y no
 * debe depender de la red en la batería unitaria. La prueba en vivo vive en
 * aniflow-live.test.ts (KAZE_ANIFLOW_LIVE=1).
 */

const MASTER = 'https://api.aniflow.cc/api/proxy/m3u8?url=https%3A%2F%2Fcdn.example%2Fmaster.m3u8&audio=ja';
const VARIANT = 'https://api.aniflow.cc/api/proxy/m3u8?url=https%3A%2F%2Fcdn.example%2Findex.m3u8&audio=ja';

const MASTER_TEXT = `#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=1632760,RESOLUTION=1920x1080,FRAME-RATE=23.974,CODECS="avc1.640032,mp4a.40.2"
${VARIANT}
`;

const VARIANT_TEXT = `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXTINF:10.0,
seg-1.ts
#EXTINF:5.5,
seg-2.ts
`;

function playJson(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    success: true,
    serverName: 'Katana Sub',
    fullM3u8: MASTER,
    refDuration: 1440,
    intro: { start: 55, end: 143 },
    outro: { start: 1338, end: 1428 },
    subtitles: [
      { language: 'English', label: 'English', subtitleUrl: '/api/proxy/subtitles?url=en.vtt', isDefault: true },
      { language: 'Spanish (- Espanol)', label: 'Spanish', subtitleUrl: '/api/proxy/subtitles?url=es.vtt' },
      // Buzz lista las miniaturas como si fueran "English": no deben colarse.
      { language: 'English', label: 'English', subtitleUrl: 'https://cdn.example/preview/thumbnails.vtt' },
    ],
    ...overrides,
  });
}

function mockFetch(handler: (url: string) => Response | null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    return handler(url) ?? new Response('', { status: 404 });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AniFlow', () => {
  it('resuelve Katana en japonés: HLS 1080p verificado, subtítulos ES primero y marcas', async () => {
    mockFetch((url) => {
      if (url.includes('/api/anime/play')) return new Response(playJson(), { status: 200 });
      if (url === MASTER) return new Response(MASTER_TEXT, { status: 200 });
      if (url === VARIANT) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniFlow(113415, 1, 'sub');
    expect(resolved?.asset.kind).toBe('hls');
    expect(resolved?.asset.id).toBe('aniflow-hls-katana-1-sub');
    expect(resolved?.serverName).toBe('AniFlow Katana Sub');
    expect(resolved?.audioLanguage).toBe('ja');
    expect(resolved?.quality).toBe('1080p');
    expect(resolved?.qualityVerified).toBe(true);
    expect(resolved?.asset.duration).toBe(16);
    expect(resolved?.asset.durationVerified).toBe(true);
    expect(resolved?.asset.markers.map((m) => m.kind)).toEqual(['intro', 'outro']);

    const outer = new URL(resolved!.asset.src);
    expect(outer.searchParams.get('url')).toBe(MASTER);
    expect(outer.searchParams.get('referer')).toBe('https://api.aniflow.cc/');

    expect(resolved?.asset.subtitles.map((s) => s.lang)).toEqual(['es', 'en']);
  });

  it('pide el doblaje inglés con audio=en y completa los idiomas que falten desde el sub', async () => {
    const calls: string[] = [];
    mockFetch((url) => {
      calls.push(url);
      if (url.includes('/api/anime/play')) {
        if (url.includes('audio=jp')) {
          return new Response(playJson({
            subtitles: [
              { language: 'Spanish', label: 'Spanish', subtitleUrl: '/api/proxy/subtitles?url=es-sub.vtt' },
              { language: 'Russian', label: 'Russian', subtitleUrl: '/api/proxy/subtitles?url=ru-sub.vtt' },
            ],
          }), { status: 200 });
        }
        return new Response(playJson({
          serverName: 'Katana Dub',
          subtitles: [
            { language: 'English', label: 'English', subtitleUrl: '/api/proxy/subtitles?url=en-dub.vtt' },
            { language: 'Spanish', label: 'Spanish', subtitleUrl: '/api/proxy/subtitles?url=es-dub.vtt' },
          ],
        }), { status: 200 });
      }
      if (url === MASTER) return new Response(MASTER_TEXT, { status: 200 });
      if (url === VARIANT) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniFlow(113415, 1, 'ingles');
    expect(calls[0]).toContain('audio=en');
    expect(calls.some((url) => url.includes('audio=jp'))).toBe(true);
    expect(resolved?.audioLanguage).toBe('en');
    expect(resolved?.asset.id).toBe('aniflow-hls-katana-1-en');
    expect(resolved?.asset.subtitles.map((s) => s.lang)).toEqual(['es', 'en', 'ru']);
  });

  it('no intenta doblaje español (AniFlow no lo tiene) y no gasta peticiones', async () => {
    const spy = mockFetch(() => null);
    expect(await resolveFromAniFlow(113415, 1, 'latino')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('cae a Buzz cuando Katana no devuelve stream', async () => {
    mockFetch((url) => {
      if (url.includes('server=katana')) return new Response(JSON.stringify({ success: false }), { status: 200 });
      if (url.includes('server=buzz')) return new Response(playJson({ serverName: 'Buzz (Sub)' }), { status: 200 });
      if (url === MASTER) return new Response(MASTER_TEXT, { status: 200 });
      if (url === VARIANT) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniFlow(113415, 1, 'sub');
    expect(resolved?.asset.id).toBe('aniflow-hls-buzz-1-sub');
    expect(resolved?.serverName).toBe('AniFlow Buzz (Sub)');
  });

  it('respeta excludeAssetIds y pasa al siguiente servidor', async () => {
    const calls: string[] = [];
    mockFetch((url) => {
      calls.push(url);
      if (url.includes('/api/anime/play')) return new Response(playJson(), { status: 200 });
      if (url === MASTER) return new Response(MASTER_TEXT, { status: 200 });
      if (url === VARIANT) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniFlow(113415, 1, 'sub', undefined, ['aniflow-hls-katana-1-sub']);
    expect(calls[0]).toContain('server=buzz');
    expect(resolved?.asset.id).toBe('aniflow-hls-buzz-1-sub');
  });
});
