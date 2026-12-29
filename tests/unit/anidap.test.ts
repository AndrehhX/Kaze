import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetProviderStats } from '@/lib/media/circuit-breaker';
import {
  anidapAssetUrl,
  anidapSubtitleLang,
  parseAniDapEmbed,
  resolveFromAniDap,
} from '@/lib/media/providers/stream/providers/anidap';

/**
 * AniDap se prueba con fetch simulado: el embed, la API y los CDN son de
 * terceros y la batería unitaria no debe depender de la red.
 */

const hex = 'a'.repeat(64);
const tok = (id: string) => `v1.${id}.${hex}`;

const sc = (token: string, file: 'master' | 'asset') => `https://sc.123movieshd.se/uwu/${token}/${file}.txt`;
const sv = (token: string, file: 'master' | 'asset') => `https://sv.123movieshd.se/uwu/${token}/${file}.txt`;
const variantOf = (host: 'sc' | 'sv', token: string) => `https://${host}.123movieshd.se/uwu/${token}/variant.txt`;

const VARIANT_TEXT = `#EXTM3U
#EXT-X-TARGETDURATION:8
#EXTINF:10.0,
/uwu/${tok('seg')}/seg1.ts
#EXTINF:6.4,
/uwu/${tok('seg')}/seg2.ts
`;

function masterWithVariants(highVariantToken: string, codecs = 'avc1.640032,mp4a.40.2') {
  return `#EXTM3U
#EXT-X-VERSION:4
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,AUTOSELECT=YES,URI="/uwu/${tok('audio')}/asset.txt"
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=1632760,RESOLUTION=1280x720,CODECS="${codecs}"
/uwu/${tok('variant720')}/variant.txt
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=3000000,RESOLUTION=1920x1080,CODECS="${codecs}"
/uwu/${highVariantToken}/variant.txt
`;
}

function embedHtml(options: { id?: string; sub?: string[]; dub?: string[] } = {}) {
  const sub = options.sub ?? ['nero', 'beep', 'kite', 'yuki', 'zuna', 'sora'];
  const dub = options.dub ?? ['nero', 'kite', 'yuki', 'sora'];
  const item = (id: string) => `{id:"${id}",default:false,tip:"x"}`;
  return `<!DOCTYPE html><html><body>
<script>
kit.start(app, element, {
  data: [null,{type:"data",data:{servers:{
    subProviders:[${sub.map(item).join(',')}],
    dubProviders:[${dub.map(item).join(',')}]
  },id:"${options.id ?? 'jujutsu-kaisen-6acxd'}",anilistId:113415,malId:40748,epNum:1,hasSub:!0}}]
});
</script></body></html>`;
}

type FetchCall = { url: string; init?: RequestInit };
let calls: FetchCall[] = [];

function mockFetch(handler: (url: string, call: FetchCall) => Response | null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const call: FetchCall = { url, init };
    calls.push(call);
    return handler(url, call) ?? new Response('', { status: 404 });
  });
}

function apiCalls(): URL[] {
  return calls.filter((call) => call.url.startsWith('https://pp.animex.one/')).map((call) => new URL(call.url));
}

function headersOf(call: FetchCall | undefined): Record<string, string> {
  return (call?.init?.headers ?? {}) as Record<string, string>;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetProviderStats('anidap');
  calls = [];
});

describe('AniDap — utilidades', () => {
  it('parsea el payload SvelteKit del embed con claves sin comillas', () => {
    const parsed = parseAniDapEmbed(embedHtml());
    expect(parsed).toEqual({
      slug: 'jujutsu-kaisen-6acxd',
      subProviders: ['nero', 'beep', 'kite', 'yuki', 'zuna', 'sora'],
      dubProviders: ['nero', 'kite', 'yuki', 'sora'],
    });
    expect(parseAniDapEmbed('<html>sin datos</html>')).toBeNull();
  });

  it('construye URLs de master/asset: Zuna usa sv y el resto sc; rechaza tokens y hosts ajenos', () => {
    const token = tok('t1');
    expect(anidapAssetUrl('kite', token, 'master')).toBe(sc(token, 'master'));
    expect(anidapAssetUrl('yuki', token, 'asset')).toBe(sc(token, 'asset'));
    expect(anidapAssetUrl('beep', token, 'master')).toBe(sc(token, 'master'));
    expect(anidapAssetUrl('zuna', token, 'master')).toBe(sv(token, 'master'));
    expect(anidapAssetUrl('zuna', token, 'asset')).toBe(sv(token, 'asset'));
    expect(anidapAssetUrl('kite', 'https://sc.123movieshd.se/uwu/x/asset.txt', 'asset')).toBe(
      'https://sc.123movieshd.se/uwu/x/asset.txt',
    );
    expect(anidapAssetUrl('kite', 'no-es-un-token', 'master')).toBeNull();
    expect(anidapAssetUrl('kite', `v1.malo.${'z'.repeat(64)}`, 'master')).toBeNull();
    expect(anidapAssetUrl('kite', 'https://evil.example/master.txt', 'master')).toBeNull();
    expect(anidapAssetUrl('kite', 'http://sc.123movieshd.se/uwu/x/master.txt', 'master')).toBeNull();
  });

  it('normaliza los idiomas de las pistas (códigos y nombres de Yuki)', () => {
    expect(anidapSubtitleLang('en')).toBe('en');
    expect(anidapSubtitleLang('english')).toBe('en');
    expect(anidapSubtitleLang('es')).toBe('es');
    expect(anidapSubtitleLang('spanish (- espanol)')).toBe('es');
    expect(anidapSubtitleLang('Spanish (- Espanol(Espana))')).toBe('es');
    expect(anidapSubtitleLang('german (- deutsch)')).toBe('de');
    expect(anidapSubtitleLang('portuguese (- portugues(brasil))')).toBe('pt');
    expect(anidapSubtitleLang('arabic')).toBe('ar');
    expect(anidapSubtitleLang('russian')).toBe('ru');
    expect(anidapSubtitleLang('french (- francais(france))')).toBe('fr');
    expect(anidapSubtitleLang('')).toBe('und');
  });
});

describe('AniDap — proveedor', () => {
  it('resuelve Kite en sub: HLS 1080p verificado, subtítulos ES primero, marcas y Origin/Referer', async () => {
    const masterToken = tok('masterKite');
    const highVariant = tok('variant1080');
    const trackEs = tok('trackEs');
    const trackEn = tok('trackEn');
    const trackThumb = tok('trackThumb');
    const thumbField = tok('thumbField');
    const variant = variantOf('sc', highVariant);

    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response(embedHtml(), { status: 200 });
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
        const query = new URL(url).searchParams;
        if (query.get('providerId') !== 'kite' || query.get('type') !== 'sub') return new Response('', { status: 404 });
        expect(query.get('id')).toBe('jujutsu-kaisen-6acxd');
        expect(query.get('epNum')).toBe('1');
        return new Response(JSON.stringify({
          sources: [{ url: masterToken, type: 'application/vnd.apple.mpegurl', quality: 'auto' }],
          tracks: [
            { url: trackEn, kind: 'captions', lang: 'en', label: 'English', default: true },
            { url: trackEs, kind: 'captions', lang: 'es', label: 'Spanish', default: false },
            { url: trackThumb, kind: 'thumbnails', lang: '', label: '' },
            { url: tok('trackStory'), kind: 'captions', lang: 'en', label: 'Storyboard' },
          ],
          thumbnails: thumbField,
          chapters: [
            { title: 'Intro', start: 55, end: 143 },
            { title: 'Outro', start: 1353, end: 1428 },
          ],
        }), { status: 200 });
      }
      if (url === sc(masterToken, 'master')) return new Response(masterWithVariants(highVariant), { status: 200 });
      if (url === variant) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'sub');
    expect(resolved?.asset.kind).toBe('hls');
    expect(resolved?.asset.id).toBe('anidap-hls-kite-1-sub');
    expect(resolved?.serverName).toBe('AniDap Kite Sub');
    expect(resolved?.audioLanguage).toBe('ja');
    expect(resolved?.serverType).toBe('fast');
    expect(resolved?.quality).toBe('1080p');
    expect(resolved?.qualityVerified).toBe(true);
    expect(resolved?.asset.duration).toBe(16);
    expect(resolved?.asset.durationVerified).toBe(true);
    expect(resolved?.asset.markers).toEqual([
      { kind: 'intro', start: 55, end: 143 },
      { kind: 'outro', start: 1353, end: 1428 },
    ]);

    const outer = new URL(resolved!.asset.src);
    expect(outer.searchParams.get('url')).toBe(sc(masterToken, 'master'));
    expect(outer.searchParams.get('referer')).toBe('https://aniembed.se/');
    expect(outer.searchParams.get('origin')).toBe('https://aniembed.se');

    const subtitles = resolved!.asset.subtitles;
    expect(subtitles.map((s) => s.lang)).toEqual(['es', 'en']);
    expect(subtitles.map((s) => s.label)).toEqual(['Spanish', 'English']);
    expect(subtitles[0].default).toBe(false);
    expect(subtitles[1].default).toBe(true);
    const subUrl = new URL(subtitles[0].src);
    expect(subUrl.searchParams.get('url')).toBe(sc(trackEs, 'asset'));
    expect(subUrl.searchParams.get('referer')).toBe('https://aniembed.se/');
    expect(subUrl.searchParams.get('origin')).toBe('https://aniembed.se');
    expect(JSON.stringify(subtitles)).not.toContain(trackThumb);
    expect(JSON.stringify(subtitles)).not.toContain(thumbField);

    const masterCall = calls.find((call) => call.url === sc(masterToken, 'master'));
    expect(headersOf(masterCall).Origin).toBe('https://aniembed.se');
    expect(headersOf(masterCall).Referer).toBe('https://aniembed.se/');
    const variantCall = calls.find((call) => call.url === variant);
    expect(headersOf(variantCall).Origin).toBe('https://aniembed.se');
    expect(headersOf(variantCall).Referer).toBe('https://aniembed.se/');
  });

  it('cae a Yuki si Kite falla y descarta miniaturas/storyboards de las pistas', async () => {
    const masterToken = tok('masterYuki');
    const highVariant = tok('yukiVariant');
    const yukiTrackEs = tok('yukiEs');
    const yukiTrackEn = tok('yukiEn');
    const yukiThumb = tok('yukiThumb');

    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response(embedHtml(), { status: 200 });
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
        const provider = new URL(url).searchParams.get('providerId');
        if (provider !== 'yuki') return new Response('', { status: 404 });
        return new Response(JSON.stringify({
          sources: [{ url: masterToken, type: 'video/mpegurl', quality: 'auto' }],
          tracks: [
            { url: yukiThumb, kind: 'thumbnails', lang: '', label: '' },
            { url: yukiTrackEs, kind: 'captions', lang: 'spanish (- espanol)', label: 'Spanish (- Espanol)' },
            { url: yukiTrackEn, kind: 'captions', lang: 'english', label: 'English', default: true },
          ],
          thumbnails: tok('yukiThumbField'),
        }), { status: 200 });
      }
      if (url === sc(masterToken, 'master')) {
        return new Response(`#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=1632760,RESOLUTION=1920x1080,FRAME-RATE=23.974,CODECS="avc1.640032,mp4a.40.2"
/uwu/${highVariant}/variant.txt
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=43319,RESOLUTION=640x360,CODECS="avc1.64001e",URI="/uwu/${tok('iframe')}/variant.txt"
`, { status: 200 });
      }
      if (url === variantOf('sc', highVariant)) {
        return new Response(`#EXTM3U\n#EXTINF:12.2,\nseg1.ts\n#EXTINF:3.3,\nseg2.ts\n`, { status: 200 });
      }
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'sub');
    expect(resolved?.asset.id).toBe('anidap-hls-yuki-1-sub');
    expect(resolved?.serverName).toBe('AniDap Yuki Sub');
    expect(resolved?.quality).toBe('1080p');
    expect(resolved?.asset.duration).toBe(16);
    expect(resolved?.asset.markers).toEqual([]);

    const subtitles = resolved!.asset.subtitles;
    expect(subtitles.map((s) => s.lang)).toEqual(['es', 'en']);
    expect(subtitles.map((s) => s.label)).toEqual(['Spanish (- Espanol)', 'English']);
    expect(subtitles[0].src).toContain(encodeURIComponent(sc(yukiTrackEs, 'asset')));
    expect(JSON.stringify(subtitles)).not.toContain(yukiThumb);
    expect(apiCalls().map((u) => u.searchParams.get('providerId'))).toEqual(['kite', 'yuki']);
  });

  it('Zuna usa el CDN sv.123movieshd.se para master y subtítulos', async () => {
    const masterToken = tok('masterZuna');
    const variantToken = tok('zunaVariant');
    const trackEn = tok('zunaEn');

    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response(embedHtml(), { status: 200 });
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
        if (new URL(url).searchParams.get('providerId') !== 'zuna') return new Response('', { status: 404 });
        return new Response(JSON.stringify({
          sources: [{ url: masterToken, type: 'video/mpegurl', quality: 'auto' }],
          tracks: [{ url: trackEn, kind: 'captions', lang: 'en', label: 'English', default: true }],
        }), { status: 200 });
      }
      if (url === sv(masterToken, 'master')) {
        return new Response(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1040000,RESOLUTION=640x360
/uwu/${tok('zuna360')}/variant.txt
#EXT-X-STREAM-INF:BANDWIDTH=5300000,RESOLUTION=1920x1080
/uwu/${variantToken}/variant.txt
`, { status: 200 });
      }
      if (url === variantOf('sv', variantToken)) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'sub');
    expect(resolved?.asset.id).toBe('anidap-hls-zuna-1-sub');
    expect(resolved?.serverName).toBe('AniDap Zuna Sub');
    expect(resolved?.quality).toBe('1080p');
    expect(new URL(resolved!.asset.src).searchParams.get('url')).toBe(sv(masterToken, 'master'));
    expect(new URL(resolved!.asset.subtitles[0].src).searchParams.get('url')).toBe(sv(trackEn, 'asset'));
    expect(apiCalls().map((u) => u.searchParams.get('providerId'))).toEqual(['kite', 'yuki', 'zuna']);
  });

  it('Beep acepta una playlist multimedia directa y calcula la duración de sus EXTINF', async () => {
    const masterToken = tok('masterBeep');

    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response(embedHtml(), { status: 200 });
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
        if (new URL(url).searchParams.get('providerId') !== 'beep') return new Response('', { status: 404 });
        return new Response(JSON.stringify({
          sources: [{ url: masterToken, type: 'application/vnd.apple.mpegurl', quality: 'auto' }],
          tracks: [{ url: tok('beepEn'), kind: 'captions', lang: 'en', label: 'English', default: true }],
        }), { status: 200 });
      }
      if (url === sc(masterToken, 'master')) {
        return new Response(`#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:0
#EXTINF:6.000000,
/uwu/${tok('beepSeg')}/seg
#EXTINF:4.000000,
/uwu/${tok('beepSeg')}/seg
`, { status: 200 });
      }
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'sub');
    expect(resolved?.asset.id).toBe('anidap-hls-beep-1-sub');
    expect(resolved?.serverName).toBe('AniDap Beep Sub');
    expect(resolved?.quality).toBe('1080p');
    expect(resolved?.qualityVerified).toBe(false);
    expect(resolved?.asset.duration).toBe(10);
    expect(resolved?.asset.durationVerified).toBe(true);
    expect(apiCalls().map((u) => u.searchParams.get('providerId'))).toEqual(['kite', 'yuki', 'zuna', 'beep']);
    expect(calls.filter((call) => call.url.includes('123movieshd.se'))).toHaveLength(1);
  });

  it('doblaje inglés: pide lang=dub/type=dub, solo prueba proveedores de dub y marca audio en', async () => {
    const masterToken = tok('masterDub');
    const highVariant = tok('dubVariant');

    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) {
        expect(new URL(url).searchParams.get('lang')).toBe('dub');
        return new Response(embedHtml(), { status: 200 });
      }
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
        const query = new URL(url).searchParams;
        if (query.get('type') === 'sub') return new Response('', { status: 404 });
        expect(query.get('type')).toBe('dub');
        if (query.get('providerId') !== 'kite') return new Response('', { status: 404 });
        return new Response(JSON.stringify({
          sources: [{ url: masterToken, type: 'application/vnd.apple.mpegurl', quality: 'auto' }],
          tracks: [{ url: tok('dubEn'), kind: 'captions', lang: 'en', label: 'English', default: true }],
        }), { status: 200 });
      }
      if (url === sc(masterToken, 'master')) return new Response(masterWithVariants(highVariant), { status: 200 });
      if (url === variantOf('sc', highVariant)) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'ingles');
    expect(resolved?.asset.id).toBe('anidap-hls-kite-1-en');
    expect(resolved?.serverName).toBe('AniDap Kite Dub');
    expect(resolved?.audioLanguage).toBe('en');
    expect(apiCalls().filter((u) => u.searchParams.get('type') === 'dub').map((u) => u.searchParams.get('providerId'))).toEqual(['kite']);
  });

  it('no intenta doblaje español ni gasta peticiones', async () => {
    const spy = mockFetch(() => null);
    expect(await resolveFromAniDap(113415, 1, 'latino')).toBeNull();
    expect(await resolveFromAniDap(113415, 1, 'castellano')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('respeta excludeAssetIds y salta al siguiente proveedor', async () => {
    const masterToken = tok('masterExclude');
    const highVariant = tok('excludeVariant');

    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response(embedHtml(), { status: 200 });
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
        if (new URL(url).searchParams.get('providerId') !== 'yuki') return new Response('', { status: 404 });
        return new Response(JSON.stringify({
          sources: [{ url: masterToken, type: 'video/mpegurl', quality: 'auto' }],
          tracks: [],
        }), { status: 200 });
      }
      if (url === sc(masterToken, 'master')) return new Response(masterWithVariants(highVariant), { status: 200 });
      if (url === variantOf('sc', highVariant)) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'sub', undefined, ['anidap-hls-kite-1-sub']);
    expect(resolved?.asset.id).toBe('anidap-hls-yuki-1-sub');
    expect(apiCalls().map((u) => u.searchParams.get('providerId'))).toEqual(['yuki']);
  });

  it('con preferencia h264 descarta un master solo AV1 y acepta H.264', async () => {
    const masterToken = tok('masterCodec');
    const highVariant = tok('codecVariant');

    const mockWithCodecs = (codecs: string) => {
      mockFetch((url) => {
        if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response(embedHtml(), { status: 200 });
        if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
          if (new URL(url).searchParams.get('providerId') !== 'kite') return new Response('', { status: 404 });
          return new Response(JSON.stringify({
            sources: [{ url: masterToken, type: 'application/vnd.apple.mpegurl', quality: 'auto' }],
            tracks: [],
          }), { status: 200 });
        }
        if (url === sc(masterToken, 'master')) return new Response(masterWithVariants(highVariant, codecs), { status: 200 });
        if (url === variantOf('sc', highVariant)) return new Response(VARIANT_TEXT, { status: 200 });
        return null;
      });
    };

    mockWithCodecs('av01.0.04M.10,opus');
    expect(await resolveFromAniDap(113415, 1, 'sub', 'h264')).toBeNull();

    vi.restoreAllMocks();
    calls = [];
    mockWithCodecs('avc1.640032,mp4a.40.2');
    const resolved = await resolveFromAniDap(113415, 1, 'sub', 'h264');
    expect(resolved?.asset.id).toBe('anidap-hls-kite-1-sub');
  });

  it('reintenta handshake y master vía Worker cuando la IP directa recibe 403', async () => {
    const masterToken = tok('masterFallback');
    const highVariant = tok('variantFallback');
    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response('', { status: 403 });
      if (url.includes('/api/anidap/fetch') && url.includes('aniembed.se')) {
        return new Response(embedHtml(), { status: 200 });
      }
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) return new Response('', { status: 403 });
      if (url.includes('/api/anidap/fetch') && url.includes('pp.animex.one')) {
        const inner = new URL(decodeURIComponent(new URL(url).searchParams.get('url') || ''));
        if (inner.searchParams.get('providerId') !== 'kite') return new Response('', { status: 404 });
        return new Response(JSON.stringify({
          sources: [{ url: masterToken, type: 'application/vnd.apple.mpegurl', quality: 'auto' }],
          tracks: [],
        }), { status: 200 });
      }
      if (url === sc(masterToken, 'master')) return new Response('', { status: 403 });
      if (url.includes('/api/stream/proxy') && url.includes(encodeURIComponent(sc(masterToken, 'master')))) {
        return new Response(masterWithVariants(highVariant), { status: 200 });
      }
      if (url === variantOf('sc', highVariant)) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'sub');
    expect(resolved?.asset.id).toBe('anidap-hls-kite-1-sub');
    expect(resolved?.quality).toBe('1080p');
  });

  it('enriquece el doblaje inglés (dub) con subtítulos en español de la pista sub cuando dub no trae español', async () => {
    const masterToken = tok('masterDub');
    const highVariant = tok('variantDub');
    const trackEn = tok('trackDubEn');
    const trackEs = tok('trackSubEs');

    mockFetch((url) => {
      if (url.startsWith('https://aniembed.se/e/113415/1')) return new Response(embedHtml(), { status: 200 });
      if (url.startsWith('https://pp.animex.one/rest/api/sources')) {
        const parsed = new URL(url);
        if (parsed.searchParams.get('providerId') !== 'kite') return new Response('', { status: 404 });
        if (parsed.searchParams.get('type') === 'dub') {
          return new Response(JSON.stringify({
            sources: [{ url: masterToken, type: 'application/vnd.apple.mpegurl', quality: 'auto' }],
            tracks: [{ url: trackEn, kind: 'captions', lang: 'en', label: 'English', default: true }],
          }), { status: 200 });
        }
        if (parsed.searchParams.get('type') === 'sub') {
          return new Response(JSON.stringify({
            sources: [],
            tracks: [{ url: trackEs, kind: 'captions', lang: 'es', label: 'Spanish', default: false }],
          }), { status: 200 });
        }
      }
      if (url === sc(masterToken, 'master')) return new Response(masterWithVariants(highVariant), { status: 200 });
      if (url === variantOf('sc', highVariant)) return new Response(VARIANT_TEXT, { status: 200 });
      return null;
    });

    const resolved = await resolveFromAniDap(113415, 1, 'ingles');
    expect(resolved).not.toBeNull();
    expect(resolved?.asset.subtitles.map((s) => s.lang)).toEqual(['es', 'en']);
  });
});
