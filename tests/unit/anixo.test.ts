import { afterEach, describe, expect, it, vi } from 'vitest';
import { isProviderAvailable, resetProviderStats } from '@/lib/media/circuit-breaker';
import { resolveFromAnixo } from '@/lib/media/providers/stream/providers/anixo';

function embedHtml(payload: unknown): string {
  return `<!doctype html><html><body><script>window.__INITIAL_STREAM__ = ${JSON.stringify(payload)};</script></body></html>`;
}

const MASTER_1080 = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1632760,RESOLUTION=1920x1080,CODECS="avc1.640032,mp4a.40.2"\nhttps://anixo.buzz/api/stream/m3u8?t=var\n';
const VAR_SUB = '#EXTM3U\n#EXTINF:5.0,\nhttps://media2.anix.re/anime/show/sub1/seg-1-f1-v1-a1.jpg\n#EXTINF:5.0,\nhttps://media2.anix.re/anime/show/sub1/seg-2-f1-v1-a1.jpg\n';
const VAR_DUB = '#EXTM3U\n#EXTINF:5.0,\nhttps://media2.anix.re/anime/show/dub1/seg-1-f1-v1-a1.jpg\n';

afterEach(() => {
  vi.restoreAllMocks();
  resetProviderStats('anixo');
});

describe('Anixo Directo (Anistream / AniList ID)', () => {
  it('resuelve sub japonés con 1080p, subs multi-idioma (priorizando español) y marcadores', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('embed/ani/113415/1') && url.includes('track=sub')) {
        return new Response(
          embedHtml({
            success: true,
            server: 'Server 1 (Titan Edge)',
            streamUrl: 'https://anixo.buzz/api/stream/m3u8?t=submaster',
            subtitles: [
              { url: 'https://anixo.buzz/api/stream/vtt?t=ar', label: 'Arabic', kind: 'captions' },
              { url: 'https://anixo.buzz/api/stream/vtt?t=en', label: 'English', kind: 'captions', default: true },
              { url: 'https://anixo.buzz/api/stream/vtt?t=es', label: 'Spanish (- Espanol)', kind: 'captions' },
              { url: 'https://anixo.buzz/api/stream/vtt?t=es2', label: 'Spanish (- Espanol(Espana))', kind: 'captions' },
            ],
            intro: { start: 55, end: 143 },
            outro: { start: 1320, end: 1410 },
          }),
          { status: 200 },
        );
      }
      if (url.includes('t=submaster')) return new Response(MASTER_1080, { status: 200 });
      if (url.includes('t=var')) return new Response(VAR_SUB, { status: 200 });
      return new Response('', { status: 404 });
    });

    const stream = await resolveFromAnixo(113415, 1, 'sub');
    expect(stream?.audioLanguage).toBe('ja');
    expect(stream?.quality).toBe('1080p');
    expect(stream?.asset.duration).toBe(10);
    expect(stream?.asset.markers.map((m) => m.kind)).toEqual(['intro', 'outro']);
    expect(stream?.asset.subtitles.map((t) => t.lang)).toEqual(['es', 'es', 'ar', 'en']);
  });

  it('en dub inglés enriquece subtítulos desde sub cuando dub es auténtico', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('track=dub')) {
        return new Response(
          embedHtml({
            success: true,
            streamUrl: 'https://anixo.buzz/api/stream/m3u8?t=dubmaster',
            subtitles: [{ url: 'https://anixo.buzz/api/stream/vtt?t=en-dub', label: 'English', kind: 'captions' }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('track=sub')) {
        return new Response(
          embedHtml({
            success: true,
            streamUrl: 'https://anixo.buzz/api/stream/m3u8?t=submaster',
            subtitles: [
              { url: 'https://anixo.buzz/api/stream/vtt?t=es-sub', label: 'Spanish (- Espanol)', kind: 'captions' },
              { url: 'https://anixo.buzz/api/stream/vtt?t=fr-sub', label: 'French (- Francais(France))', kind: 'captions' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('t=dubmaster')) return new Response(MASTER_1080.replace('t=var', 't=vardub'), { status: 200 });
      if (url.includes('t=submaster')) return new Response(MASTER_1080.replace('t=var', 't=varsub'), { status: 200 });
      if (url.includes('t=vardub')) return new Response(VAR_DUB, { status: 200 });
      if (url.includes('t=varsub')) return new Response(VAR_SUB, { status: 200 });
      return new Response('', { status: 404 });
    });

    const stream = await resolveFromAnixo(113415, 1, 'ingles');
    expect(stream?.audioLanguage).toBe('en');
    expect(stream?.asset.subtitles.map((t) => t.lang)).toEqual(['es', 'en', 'fr']);
  });

  it('rechaza dub si silenciosamente devuelve el mismo stream japonés que sub', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('track=dub')) {
        return new Response(embedHtml({ success: true, streamUrl: 'https://anixo.buzz/api/stream/m3u8?t=dubmaster' }), { status: 200 });
      }
      if (url.includes('track=sub')) {
        return new Response(embedHtml({ success: true, streamUrl: 'https://anixo.buzz/api/stream/m3u8?t=submaster' }), { status: 200 });
      }
      if (url.includes('t=dubmaster')) return new Response(MASTER_1080.replace('t=var', 't=vardub'), { status: 200 });
      if (url.includes('t=submaster')) return new Response(MASTER_1080.replace('t=var', 't=varsub'), { status: 200 });
      if (url.includes('t=vardub') || url.includes('t=varsub')) return new Response(VAR_SUB, { status: 200 });
      return new Response('', { status: 404 });
    });

    expect(await resolveFromAnixo(130003, 1, 'ingles')).toBeNull();
    expect(await resolveFromAnixo(130003, 1, 'latino')).toBeNull();
    expect(isProviderAvailable('anixo')).toBe(true);
  });
});
