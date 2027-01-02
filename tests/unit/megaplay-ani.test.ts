import { afterEach, describe, expect, it, vi } from 'vitest';
import { isProviderAvailable, resetProviderStats } from '@/lib/media/circuit-breaker';

const { extractMegaPlayDetailsMock } = vi.hoisted(() => ({
  extractMegaPlayDetailsMock: vi.fn(),
}));

vi.mock('@/lib/media/providers/stream/megaplay', () => ({
  canExtractMegaPlay: (u: string) => /megaplay\.[^/]+\/stream\//i.test(u),
  extractMegaPlayDetails: extractMegaPlayDetailsMock,
}));

import { resolveFromMegaPlayAni } from '@/lib/media/providers/stream/providers/megaplay-ani';

const MASTER_MULTI = `#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=3000000,RESOLUTION=1920x1080,CODECS="avc1.640032,mp4a.40.2"
https://fetch1.nexabloom.top/anime/abc/1080.m3u8
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=600000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"
https://fetch1.nexabloom.top/anime/abc/360.m3u8
`;

const MASTER_AV1_ONLY = `#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=1800000,RESOLUTION=1920x1080,CODECS="av01.0.04M.08,mp4a.40.2"
https://fetch1.nexabloom.top/anime/abc/av1.m3u8
`;

const VARIANT = `#EXTM3U
#EXTINF:10.0,
seg1.ts
#EXTINF:12.0,
seg2.ts
`;

afterEach(() => {
  vi.restoreAllMocks();
  extractMegaPlayDetailsMock.mockReset();
  resetProviderStats('megaplay-ani');
});

describe('MegaPlay Directo (AniList ID)', () => {
  it('resuelve japonés sub con multi-calidad, multi-idioma (sin thumbnails) y marcadores', async () => {
    extractMegaPlayDetailsMock.mockResolvedValue({
      origin: 'https://megaplay.buzz',
      sources: [{ url: 'https://fetch1.nexabloom.top/anime/abc/master.m3u8', variant: 'modern' }],
      tracks: [
        { file: 'https://mysubsplay.com/en.vtt', label: 'English', kind: 'captions', default: true },
        { file: 'https://mysubsplay.com/pt.vtt', label: 'Portuguese (- Portugues(Brasil))', kind: 'captions' },
        { file: 'https://mysubsplay.com/fr.vtt', label: 'French (- Francais(France))', kind: 'captions' },
        { file: 'https://mysubsplay.com/es.vtt', label: 'Spanish (- Espanol)', kind: 'captions' },
        { file: 'https://mysubsplay.com/thumb.vtt', kind: 'thumbnails' },
      ],
      intro: { start: 55, end: 143 },
      outro: { start: 1320, end: 1410 },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('master.m3u8')) return new Response(MASTER_MULTI, { status: 200 });
      if (url.endsWith('1080.m3u8')) return new Response(VARIANT, { status: 200 });
      return new Response('', { status: 404 });
    });

    const stream = await resolveFromMegaPlayAni(113415, 1, 'sub');
    expect(extractMegaPlayDetailsMock).toHaveBeenCalledWith('https://megaplay.buzz/stream/ani/113415/1/sub', 'https://megaplay.buzz/');
    expect(stream?.audioLanguage).toBe('ja');
    expect(stream?.quality).toBe('1080p');
    expect(stream?.qualityVerified).toBe(true);
    expect(stream?.asset.duration).toBe(22);
    expect(stream?.asset.markers.map((m) => m.kind)).toEqual(['intro', 'outro']);
    expect(stream?.asset.subtitles.map((t) => t.lang)).toEqual(['es', 'en', 'pt', 'fr']);
  });

  it('en dub inglés enriquece pistas multi-idioma desde /sub conservando English', async () => {
    extractMegaPlayDetailsMock
      .mockResolvedValueOnce({
        origin: 'https://megaplay.buzz',
        sources: [{ url: 'https://fetch1.nexabloom.top/anime/abc/master.m3u8', variant: 'modern' }],
        tracks: [{ file: 'https://mysubsplay.com/en-dub.vtt', label: 'English', kind: 'captions' }],
        intro: { start: 55, end: 143 },
        outro: null,
      })
      .mockResolvedValueOnce({
        origin: 'https://megaplay.buzz',
        sources: [],
        tracks: [
          { file: 'https://mysubsplay.com/es-sub.vtt', label: 'Spanish (- Espanol)', kind: 'captions' },
          { file: 'https://mysubsplay.com/de-sub.vtt', label: 'German (- Deutsch)', kind: 'captions' },
          { file: 'https://mysubsplay.com/pt-sub.vtt', label: 'Portuguese', kind: 'captions' },
        ],
        intro: null,
        outro: null,
      });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('master.m3u8')) return new Response(MASTER_MULTI, { status: 200 });
      if (url.endsWith('1080.m3u8')) return new Response(VARIANT, { status: 200 });
      return new Response('', { status: 404 });
    });

    const stream = await resolveFromMegaPlayAni(113415, 1, 'ingles');
    expect(extractMegaPlayDetailsMock).toHaveBeenCalledTimes(2);
    expect(stream?.audioLanguage).toBe('en');
    expect(stream?.asset.subtitles.map((t) => t.lang)).toEqual(['es', 'en', 'de', 'pt']);
  });

  it('respeta excludeAssetIds, rechaza AV1 puro cuando se pide h264 y no llama en latino', async () => {
    expect(await resolveFromMegaPlayAni(113415, 1, 'latino')).toBeNull();
    expect(await resolveFromMegaPlayAni(113415, 1, 'sub', undefined, ['megaplay-ani-hls-113415-1-sub'])).toBeNull();
    expect(extractMegaPlayDetailsMock).not.toHaveBeenCalled();

    extractMegaPlayDetailsMock.mockResolvedValue({
      origin: 'https://megaplay.buzz',
      sources: [{ url: 'https://fetch1.nexabloom.top/anime/abc/av1-master.m3u8', variant: 'modern' }],
      tracks: [],
      intro: null,
      outro: null,
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).endsWith('av1-master.m3u8')) return new Response(MASTER_AV1_ONLY, { status: 200 });
      return new Response(VARIANT, { status: 200 });
    });

    expect(await resolveFromMegaPlayAni(113415, 1, 'sub', 'h264')).toBeNull();
  });

  it('abre el disyuntor tras fallos 503 repetidos y distingue 404 como empty', async () => {
    extractMegaPlayDetailsMock.mockRejectedValueOnce(new Error('MegaPlay HTTP 404'));
    expect(await resolveFromMegaPlayAni(113415, 1, 'sub')).toBeNull();
    expect(isProviderAvailable('megaplay-ani')).toBe(true);

    extractMegaPlayDetailsMock.mockRejectedValue(new Error('MegaPlay HTTP 503'));
    await resolveFromMegaPlayAni(113415, 1, 'sub');
    await resolveFromMegaPlayAni(113415, 2, 'sub');
    expect(isProviderAvailable('megaplay-ani')).toBe(true);
    await resolveFromMegaPlayAni(113415, 3, 'sub');
    expect(isProviderAvailable('megaplay-ani')).toBe(false);
  });
});
