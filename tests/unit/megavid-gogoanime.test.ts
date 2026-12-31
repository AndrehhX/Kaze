import { afterEach, describe, expect, it, vi } from 'vitest';
import { isProviderAvailable, resetProviderStats } from '@/lib/media/circuit-breaker';
import { withDirectPlayback } from '@/lib/media/direct-playback';
import { isAuthorizedCdnUrl } from '@/lib/media/stream-policy';
import {
  extractAniHoshiFromHtml,
  parseGogoServers,
  pickGogoEpisodeLink,
  resetGogoAnimeCache,
  resolveFromGogoAnime,
} from '@/lib/media/providers/stream/providers/gogoanime';
import { resetMegaVidCache, resolveFromMegaVid } from '@/lib/media/providers/stream/providers/megavid';

const MASTER_1080 = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=2133455,CODECS="avc1.64001f,mp4a.40.2",RESOLUTION=1280x720
https://cp.megavid.buzz/hls/ep1/720p/video.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4500000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x1080
https://cp.megavid.buzz/hls/ep1/1080p/video.m3u8
`;

const MASTER_AV1 = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=3000000,CODECS="av01.0.08M.08,mp4a.40.2",RESOLUTION=1920x1080
https://cp.megavid.buzz/hls/ep1/av1/video.m3u8
`;

const VARIANT = `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXTINF:12.5,
seg1.ts
#EXTINF:12.5,
seg2.ts
`;

afterEach(() => {
  vi.restoreAllMocks();
  resetProviderStats();
  resetMegaVidCache();
  resetGogoAnimeCache();
});

describe('MegaVid — softsubs HLS y MP4 directo R2', () => {
  it('resuelve HLS multi-calidad con softsubs priorizando español y filtrando thumbnails', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://megavid.buzz/mal/57334/1/dub/source') {
        return Response.json({
          status: 'ok',
          type: 'hls',
          source: 'https://cp.megavid.buzz/hls/ep1/playlist.m3u8',
          tracks: [
            { file: 'https://megavid.buzz/sub/thumbs/thumbnails.vtt', label: '', kind: 'captions' },
            { file: 'https://megavid.buzz/sub/eng-2.vtt', label: 'English', kind: 'captions', default: true },
            { file: 'https://megavid.buzz/sub/spa-4.vtt', label: 'Spanish (- Spanish(Latin America))', kind: 'captions' },
          ],
          chapters: [{ title: 'Intro', start: 10, end: 100 }],
        });
      }
      if (url === 'https://cp.megavid.buzz/hls/ep1/playlist.m3u8') return new Response(MASTER_1080);
      if (url === 'https://cp.megavid.buzz/hls/ep1/1080p/video.m3u8') return new Response(VARIANT);
      return new Response('', { status: 404 });
    });

    const stream = await resolveFromMegaVid(57334, 1, 'ingles', 'fast');
    expect(stream).not.toBeNull();
    expect(stream!.audioLanguage).toBe('en');
    expect(stream!.quality).toBe('1080p');
    expect(stream!.qualityVerified).toBe(true);
    expect(stream!.asset.kind).toBe('hls');
    expect(stream!.asset.duration).toBe(25);
    expect(stream!.asset.markers).toEqual([{ kind: 'intro', start: 10, end: 100 }]);
    expect(stream!.asset.subtitles).toHaveLength(2);
    expect(stream!.asset.subtitles[0].lang).toBe('es');
    expect(stream!.asset.subtitles[0].src).toContain('referer=https%3A%2F%2Fmegavid.buzz%2F');
    expect(stream!.asset.subtitles[1].lang).toBe('en');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('devuelve MP4 R2 directo (cdn.anihoshi.tv) en modo clean con CORS y direct playback', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://megavid.buzz/mal/52991/1/sub/source') {
        return Response.json({
          status: 'ok',
          type: 'mp4',
          source: 'https://cdn.anihoshi.tv/521/1/sub/video.mp4?exp=1&sig=x',
          tracks: [{ file: 'https://play.anihoshi.tv/m/2725/english.vtt?expires=1&signature=y', label: 'English', kind: 'captions', default: true }],
        });
      }
      return new Response('', { status: 404 });
    });

    // En modo fast no acepta un MP4
    expect(await resolveFromMegaVid(52991, 1, 'sub', 'fast')).toBeNull();
    // En modo clean sí devuelve el MP4 y se marca como reproducible directo sin proxy
    const stream = await resolveFromMegaVid(52991, 1, 'sub', 'clean');
    expect(stream).not.toBeNull();
    expect(stream!.asset.kind).toBe('mp4');
    const directAsset = withDirectPlayback(stream!.asset);
    expect(directAsset.direct).toBe('https://cdn.anihoshi.tv/521/1/sub/video.mp4?exp=1&sig=x');
    expect(isAuthorizedCdnUrl(directAsset.direct!)).toBe(true);
    expect(stream!.asset.subtitles[0].src).toContain('referer=https%3A%2F%2Fplay.anihoshi.tv%2F');
  });

  it('nunca responde audio español (latino/castellano) y filtra av01 en h264', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/source')) {
        return Response.json({ status: 'ok', type: 'hls', source: 'https://cp.megavid.buzz/hls/ep1/playlist.m3u8', tracks: [] });
      }
      if (url.endsWith('playlist.m3u8')) return new Response(MASTER_AV1);
      if (url.endsWith('av1/video.m3u8')) return new Response(VARIANT);
      return new Response('', { status: 404 });
    });

    expect(await resolveFromMegaVid(52991, 1, 'latino', 'fast')).toBeNull();
    expect(await resolveFromMegaVid(52991, 1, 'castellano', 'clean')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(await resolveFromMegaVid(52991, 1, 'sub', 'fast', 'h264')).toBeNull();
  });

  it('abre el disyuntor tras 3 fallos HTTP 503 seguidos', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 503 }));
    await resolveFromMegaVid(1, 1, 'sub', 'fast');
    await resolveFromMegaVid(2, 1, 'sub', 'fast');
    expect(isProviderAvailable('megavid')).toBe(true);
    await resolveFromMegaVid(3, 1, 'sub', 'fast');
    expect(isProviderAvailable('megavid')).toBe(false);
  });
});

describe('GogoAnime — WordPress API, #w-servers y AniHoshi', () => {
  it('separa estrictamente servidores SUB y DUB en #w-servers y elige el episodio exacto', () => {
    const html = `
      <div id="w-servers"><div class="ws-in"><div class="servers">
        <div class="type" data-type="sub">
          <li class="player-type-link" data-src="https://gogoanime.by/player/?a=1&amp;b=2"><span>HD-1</span></li>
          <li class="player-type-link" data-src="https://gogoanime.by/player/?a=3"><span>Hoshi</span></li>
        </div>
        <div class="type" data-type="dub">
          <li class="player-type-link" data-src="https://gogoanime.by/player/?d=1"><span>Vidstream-2</span></li>
        </div>
      </div></div></div>
    `;
    const subServers = parseGogoServers(html, false);
    const dubServers = parseGogoServers(html, true);
    expect(subServers).toEqual([
      { name: 'HD-1', playerUrl: 'https://gogoanime.by/player/?a=1&b=2', type: 'sub' },
      { name: 'Hoshi', playerUrl: 'https://gogoanime.by/player/?a=3', type: 'sub' },
    ]);
    expect(dubServers).toEqual([
      { name: 'Vidstream-2', playerUrl: 'https://gogoanime.by/player/?d=1', type: 'dub' },
    ]);

    expect(
      pickGogoEpisodeLink(
        [
          { slug: 'frieren-episode-10-english-subbed', link: 'https://gogoanime.by/ep10/' },
          { slug: 'frieren-episode-1-english-subbed', link: 'https://gogoanime.by/ep1/' },
        ],
        1,
      ),
    ).toBe('https://gogoanime.by/ep1/');
  });

  it('extrae MP4 directo R2, subtítulos y skip markers desde AniHoshi HTML', () => {
    const html = `<script>(() => { const cfg = {
      audios: {"sub":{"audio":"sub","duration":1440.5,"providers":[{"type":"r2","parts":[{"url":"https:\\/\\/cdn.anihoshi.tv\\/521\\/1\\/sub\\/video.mp4?exp=1&sig=z","duration":1440.5}]}],"subtitles":[{"file":"https:\\/\\/play.anihoshi.tv\\/m\\/2725\\/english.vtt","label":"English","default":true}],"skip":{"intro":[15,105],"outro":[1310,1400]}}}, start: "sub"
    }; })();</script>`;

    const parsed = extractAniHoshiFromHtml(html, 'sub');
    expect(parsed).toEqual({
      mp4Url: 'https://cdn.anihoshi.tv/521/1/sub/video.mp4?exp=1&sig=z',
      duration: 1441,
      tracks: [{ file: 'https://play.anihoshi.tv/m/2725/english.vtt', label: 'English', default: true }],
      markers: [
        { kind: 'intro', start: 15, end: 105 },
        { kind: 'outro', start: 1310, end: 1400 },
      ],
    });
    expect(extractAniHoshiFromHtml(html, 'dub')).toBeNull();
  });

  it('resuelve modo clean completo desde WP REST → Hoshi → R2 MP4 con softsubs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/wp-json/wp/v2/categories')) {
        return Response.json([{ id: 24, slug: 'sousou-no-frieren', name: 'Sousou no Frieren' }]);
      }
      if (url.includes('/wp-json/wp/v2/posts')) {
        return Response.json([{ slug: 'sousou-no-frieren-episode-1-english-subbed', link: 'https://gogoanime.by/sousou-no-frieren-episode-1-english-subbed/' }]);
      }
      if (url === 'https://gogoanime.by/sousou-no-frieren-episode-1-english-subbed/') {
        return new Response(`
          <div id="w-servers"><div class="ws-in"><div class="servers">
            <div class="type" data-type="sub">
              <li data-src="https://gogoanime.by/player/?srv=hoshi"><span>Hoshi</span></li>
            </div>
          </div></div></div>
        `);
      }
      if (url === 'https://gogoanime.by/player/?srv=hoshi') {
        return new Response('<iframe class="player-iframe" src="https://play.anihoshi.tv/embed/hv/521/1/sub"></iframe>');
      }
      if (url === 'https://play.anihoshi.tv/embed/hv/521/1/sub') {
        return new Response(`<script>const cfg = { audios: {"sub":{"duration":1440,"providers":[{"type":"r2","parts":[{"url":"https://cdn.anihoshi.tv/521/1/sub/video.mp4?exp=1","duration":1440}]}],"subtitles":[{"file":"https://play.anihoshi.tv/m/1/es.vtt","label":"Spanish"}]}}, start: "sub" };</script>`);
      }
      return new Response('', { status: 404 });
    });

    const stream = await resolveFromGogoAnime('Frieren', 1, 'sub', 'Sousou no Frieren', 'clean');
    expect(stream).not.toBeNull();
    expect(stream!.serverName).toContain('AniHoshi MP4 Directo');
    expect(stream!.asset.kind).toBe('mp4');
    expect(stream!.asset.subtitles[0].lang).toBe('es');
    expect(withDirectPlayback(stream!.asset).direct).toBe('https://cdn.anihoshi.tv/521/1/sub/video.mp4?exp=1');
  });
});
