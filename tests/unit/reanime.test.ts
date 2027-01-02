import { afterEach, describe, expect, it, vi } from 'vitest';
import { isProviderAvailable, resetProviderStats } from '@/lib/media/circuit-breaker';
import { decryptFlixPlaylist } from '@/lib/media/providers/stream/flixcloud';

const { extractFlixcloudMock } = vi.hoisted(() => ({
  extractFlixcloudMock: vi.fn(),
}));

vi.mock('@/lib/media/providers/stream/flixcloud', async () => {
  const actual = await vi.importActual<typeof import('@/lib/media/providers/stream/flixcloud')>(
    '@/lib/media/providers/stream/flixcloud',
  );
  return {
    ...actual,
    extractFlixcloud: extractFlixcloudMock,
  };
});

import { resolveFromReanime } from '@/lib/media/providers/stream/providers/reanime';

const KEY = Buffer.from('flixcloud-test-playlist-key-32by').toString('base64');

function xorEncode(plain: string): string {
  const key = Buffer.from(KEY, 'base64');
  const src = Buffer.from(plain, 'utf8');
  const out = Buffer.alloc(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i] ^ key[i % key.length];
  return out.toString('base64');
}

const DUAL_MASTER = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Native",DEFAULT=YES,AUTOSELECT=YES,URI="../audio/native.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="../audio/english.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=5184,RESOLUTION=1920x1080,AUDIO="audio",CODECS="avc1.64001f,mp4a.40.2"',
  '../video.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=1024,RESOLUTION=854x480,AUDIO="audio",CODECS="avc1.64001f,mp4a.40.2"',
  '../video-480p.m3u8',
].join('\n');

const SUB_ONLY_MASTER = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Native",DEFAULT=YES,AUTOSELECT=YES,URI="../audio/audio.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=5184,RESOLUTION=1920x1080,AUDIO="audio",CODECS="avc1.64001f,mp4a.40.2"',
  '../video.m3u8',
].join('\n');

const VARIANT = '#EXTM3U\n#EXTINF:4.0,\nseg0.png\n#EXTINF:4.0,\nseg1.webp\n';

afterEach(() => {
  vi.restoreAllMocks();
  extractFlixcloudMock.mockReset();
  resetProviderStats('reanime');
});

describe('Reanime + FlixCloud HD-2', () => {
  it('descifra playlists XOR con decryptFlixPlaylist e ignora manifiestos en texto plano', () => {
    expect(decryptFlixPlaylist(xorEncode(DUAL_MASTER), KEY)).toBe(DUAL_MASTER);
    expect(decryptFlixPlaylist('#EXTM3U\n#EXTINF:4,\na.ts', KEY)).toBe('#EXTM3U\n#EXTINF:4,\na.ts');
  });

  it('resuelve sub japonés y dub inglés usando HD-2 con softsubs multi-idioma y marcadores', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('reanime.to/api/flix/792/1')) {
        return Response.json({
          success: true,
          servers: [
            { serverName: 'HD-1', dataLink: 'https://flixcloud.cc/e/8m6q?v=1', dataType: 'sub' },
            { serverName: 'HD-2', dataLink: 'https://flixcloud.cc/e/8m6q?v=2', dataType: 'sub' },
            { serverName: 'HD-2', dataLink: 'https://flixcloud.cc/e/8m6q?v=2', dataType: 'dub' },
          ],
        });
      }
      if (url.endsWith('/master.m3u8')) return new Response(xorEncode(DUAL_MASTER), { status: 200 });
      if (url.endsWith('/video.m3u8')) return new Response(xorEncode(VARIANT), { status: 200 });
      return new Response('', { status: 404 });
    });

    extractFlixcloudMock.mockResolvedValue({
      url: 'https://fetch8.flixcloud.cc/_v8/hash/master.m3u8',
      playlistKey: KEY,
      audioType: 'dual',
      intro: { start: 3, end: 90 },
      outro: { start: 1320, end: 1410 },
      subtitles: [
        { url: 'https://fernbucket.cc/subtitles/id/ara.ass', language: 'Arabic ([ara] OgiSan)', format: 'ass' },
        { url: 'https://fernbucket.cc/subtitles/id/eng.ass', language: 'English ([eng] Exiled)', format: 'ass', default: true },
        { url: 'https://fernbucket.cc/subtitles/id/spa.ass', language: 'Spanish ([spa] Animelliure)', format: 'ass' },
      ],
    });

    const subStream = await resolveFromReanime(792, 1, 'sub');
    expect(extractFlixcloudMock).toHaveBeenCalledWith('https://flixcloud.cc/e/8m6q?v=2', 'https://reanime.to/', expect.any(Number));
    expect(subStream?.audioLanguage).toBe('ja');
    expect(subStream?.quality).toBe('1080p');
    expect(subStream?.asset.duration).toBe(8);
    expect(subStream?.asset.markers.map((m) => m.kind)).toEqual(['intro', 'outro']);
    expect(subStream?.asset.subtitles.map((t) => t.lang)).toEqual(['es', 'ar', 'en']);
    const srcUrl = new URL(subStream!.asset.src);
    expect(srcUrl.searchParams.get('pk')).toBe(KEY);
    expect(srcUrl.searchParams.get('audio')).toBe('jpn');

    const dubStream = await resolveFromReanime(792, 1, 'ingles');
    expect(dubStream?.audioLanguage).toBe('en');
    expect(new URL(dubStream!.asset.src).searchParams.get('audio')).toBe('eng');
  });

  it('rechaza latino/castellano, evita URLs con token ligado a IP y exige pista eng en dub', async () => {
    expect(await resolveFromReanime(792, 1, 'latino')).toBeNull();
    expect(await resolveFromReanime(792, 1, 'castellano')).toBeNull();
    expect(isProviderAvailable('reanime')).toBe(true);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('reanime.to/api/flix/')) {
        return Response.json({
          success: true,
          servers: [
            { serverName: 'HD-1', dataLink: 'https://flixcloud.cc/e/tok?v=1', dataType: 'dub' },
            { serverName: 'HD-2', dataLink: 'https://flixcloud.cc/e/subonly?v=2', dataType: 'dub' },
          ],
        });
      }
      if (url.endsWith('/master.m3u8')) return new Response(xorEncode(SUB_ONLY_MASTER), { status: 200 });
      if (url.endsWith('/video.m3u8')) return new Response(xorEncode(VARIANT), { status: 200 });
      return new Response('', { status: 404 });
    });

    extractFlixcloudMock
      .mockResolvedValueOnce({
        url: 'https://fetch8.flixcloud.cc/_v8/subonly/master.m3u8',
        playlistKey: KEY,
        audioType: 'sub',
        intro: null,
        outro: null,
        subtitles: [],
      })
      .mockResolvedValueOnce({
        url: 'https://fetch9.flixcloud.cc/_v7/tok/master.m3u8?token=ip_bound',
        playlistKey: KEY,
        audioType: 'dub',
        intro: null,
        outro: null,
        subtitles: [],
      });

    expect(await resolveFromReanime(130003, 1, 'ingles')).toBeNull();
  });
});
