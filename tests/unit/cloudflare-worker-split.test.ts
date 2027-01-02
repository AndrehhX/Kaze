import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { buildSegmentSplit, getVpsSegmentBase, rewriteM3U8 } from '../../deploy/cloudflare-worker/orunei-stream-worker.js';

afterEach(() => vi.restoreAllMocks());

function playlist(count: number) {
  return `#EXTM3U\n${Array.from({ length: count }, (_, index) => `segment-${index}.ts`).join('\n')}`;
}

describe('reparto HLS entre Worker y VPS', () => {
  const split = {
    vpsBase: 'https://resolver.orunei.sbs/api/stream/seg',
    weights: { worker: 50, vps: 50 },
    exp: 1_800_000_000,
    sigs: new Map([['video.example', 'firma-de-prueba']]),
  };

  it('asigna exactamente 50/50 de cada 100 segmentos y conserva firmas', () => {
    const rewritten = rewriteM3U8(
      playlist(100),
      'https://video.example/hls/index.m3u8',
      'https://orunei.sbs/',
      'https://orunei.sbs',
      'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy',
      split,
    );
    const lines = rewritten.split('\n').filter((line) => line.includes('segment-'));

    expect(lines.filter((line) => line.startsWith(split.vpsBase))).toHaveLength(50);
    expect(lines.filter((line) => line.startsWith('https://orunei-stream.thealex230820.workers.dev/api/stream/proxy'))).toHaveLength(50);
    const signedLines = lines.filter((line) => line.startsWith(split.vpsBase));
    expect(signedLines).toHaveLength(50);
    expect(signedLines.every((line) => line.includes('exp=1800000000') && line.includes('&sig=firma-de-prueba'))).toBe(true);
  });

  it('si no hay VPS saludable, conserva todos los segmentos en el Worker', () => {
    const rewritten = rewriteM3U8(
      playlist(100),
      'https://video.example/hls/index.m3u8',
      '',
      '',
      'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy',
      { ...split, vpsBase: '', weights: { worker: 50, vps: 50 } },
    );
    const lines = rewritten.split('\n').filter((line) => line.includes('segment-'));

    expect(lines.filter((line) => line.startsWith('https://orunei-stream.thealex230820.workers.dev/api/stream/proxy'))).toHaveLength(100);
    expect(lines.some((line) => line.startsWith(split.vpsBase))).toBe(false);
  });

  it('sin firma, mantiene la entrega por el Worker', () => {
    const rewritten = rewriteM3U8(
      playlist(100),
      'https://video.example/hls/index.m3u8',
      '',
      '',
      'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy',
      { ...split, sigs: new Map(), weights: { worker: 50, vps: 50 } },
    );
    const lines = rewritten.split('\n').filter((line) => line.includes('segment-'));

    expect(lines.filter((line) => line.startsWith('https://orunei-stream.thealex230820.workers.dev/api/stream/proxy'))).toHaveLength(100);
    expect(lines.some((line) => line.startsWith(split.vpsBase))).toBe(false);
  });

  it('por defecto mantiene todos los segmentos en el Worker y no consulta la VPS', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    const base = 'https://resolver.orunei.sbs/api/stream/seg';
    const result = await buildSegmentSplit({ SEGMENT_SIGNING_KEY: 'test', VPS_SEGMENT_BASE: base }, playlist(4), 'https://test-streams.mux.dev/index.m3u8');
    expect(result?.weights).toEqual({ worker: 100, vps: 0 });
    expect(result?.vpsBase).toBe('');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ante un peso inválido también deja todos los segmentos en el Worker', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    const result = await buildSegmentSplit({
      SEGMENT_SIGNING_KEY: 'test',
      VPS_SEGMENT_BASE: 'https://resolver.orunei.sbs/api/stream/seg',
      VPS_SEGMENT_WEIGHT: 'invalid',
    }, playlist(4), 'https://test-streams.mux.dev/index.m3u8');
    expect(result?.weights).toEqual({ worker: 100, vps: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('solo reparte a la VPS si se configura explícitamente', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    const base = 'https://resolver.orunei.sbs/api/stream/seg';
    const result = await buildSegmentSplit({ SEGMENT_SIGNING_KEY: 'test', VPS_SEGMENT_BASE: base, VPS_SEGMENT_WEIGHT: '50' }, playlist(4), 'https://test-streams.mux.dev/index.m3u8');
    expect(result?.weights).toEqual({ worker: 50, vps: 50 });
    expect(result?.vpsBase).toBe(base);
    expect(getVpsSegmentBase({ VPS_SEGMENT_BASE: base })).toBe(base);
    expect(getVpsSegmentBase({ VPS_SEGMENT_BASE: 'https://other.example/api/stream/seg' })).toBe('');
    expect(getVpsSegmentBase({ VPS_SEGMENT_BASE: 'https://api.azurewebsites.net/api/stream/seg', VPS_SEGMENT_HOSTS: 'azurewebsites.net' })).toBe('');
  });

  it('un peso de VPS fuera de rango también cae al Worker', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    const result = await buildSegmentSplit({ SEGMENT_SIGNING_KEY: 'test', VPS_SEGMENT_BASE: 'https://resolver.orunei.sbs/api/stream/seg', VPS_SEGMENT_WEIGHT: '250' }, playlist(4), 'https://test-streams.mux.dev/index.m3u8');
    expect(result?.weights).toEqual({ worker: 100, vps: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(['https://myapp.azurewebsites.net/a.ts', 'https://media.example/a.ts'])('bloquea destinos Azure o configurados como backend: %s', async (target) => {
    const req = new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(target)}`);
    const spy = vi.spyOn(globalThis, 'fetch');
    const response = await worker.fetch(req, { AZURE_MEDIA_ORIGIN: target === 'https://media.example/a.ts' ? 'https://media.example' : '' });
    expect(response.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
  });

  it('rechaza una redirección que termina en Azure sin solicitar el destino', async () => {
    const source = 'https://test-streams.mux.dev/segment.ts';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, {
      status: 302,
      headers: { location: 'https://private-api.azurewebsites.net/segment.ts' },
    }));
    const response = await worker.fetch(new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(source)}`), {});
    expect(response.status).toBe(403);
    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(1);
  });

  it('conserva manifests, playlists anidadas y subtítulos fuera del reparto', () => {
    const manifest = `#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio.m3u8"\n#EXTINF:4,\nsegment.ts\ncaption.vtt`;
    const rewritten = rewriteM3U8(manifest, 'https://video.example/hls/index.m3u8', '', '', 'https://worker.example/api/stream/proxy', split);
    const lines = rewritten.split('\n');
    expect(lines[0]).toBe('#EXTM3U');
    expect(lines[1]).toContain('/stream.m3u8?url=');
    expect(lines[2]).toBe('#EXTINF:4,');
    expect(lines[3]).toMatch(/^https:\/\/worker\.example\/api\/stream\/proxy\?/);
    expect(lines[4]).toMatch(/^https:\/\/worker\.example\/api\/stream\/proxy\?/);
  });

  it('reescribe claves AES-128 e init segments de fMP4 (necesario en iOS)', () => {
    const manifest = `#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nsegment.m4s`;
    const rewritten = rewriteM3U8(manifest, 'https://video.example/hls/index.m3u8', '', '', '/api/stream/proxy');
    expect(rewritten).toContain('URI="/api/stream/proxy?url=https%3A%2F%2Fvideo.example%2Fhls%2Fkey.bin');
    expect(rewritten).toContain('URI="/api/stream/proxy?url=https%3A%2F%2Fvideo.example%2Fhls%2Finit.mp4');
    expect(rewritten).toContain('/api/stream/proxy?url=https%3A%2F%2Fvideo.example%2Fhls%2Fsegment.m4s');
  });

  it('permite que Gcore use el Worker como origen para /api/stream/seg', async () => {
    const source = 'https://test-streams.mux.dev/x36xhzz/segment.ts';
    const secret = 'test-secret';
    const exp = String(Math.floor(Date.now() / 1000) + 60);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signatureBytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`test-streams.mux.dev|${exp}`)));
    const signature = btoa(String.fromCharCode(...signatureBytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 32);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 206,
        headers: { 'content-range': 'bytes 0-2/3', 'content-type': 'video/mp2t' },
      }),
    );
    const requestUrl = new URL('https://orunei-stream.thealex230820.workers.dev/api/stream/seg');
    requestUrl.searchParams.set('url', source);
    requestUrl.searchParams.set('exp', exp);
    requestUrl.searchParams.set('sig', signature);
    const request = new Request(requestUrl, { headers: { Range: 'bytes=0-2' } });

    const response = await worker.fetch(request, { SEGMENT_SIGNING_KEY: secret });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 0-2/3');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(source);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('range')).toBe('bytes=0-2');
  });

  it('rechaza segmentos sin firma válida en la ruta de origen de Gcore', async () => {
    const request = new Request('https://orunei-stream.thealex230820.workers.dev/api/stream/seg?url=https%3A%2F%2Ftest-streams.mux.dev%2Fx36xhzz%2Fsegment.ts');
    const response = await worker.fetch(request, { SEGMENT_SIGNING_KEY: 'test-secret' });

    expect(response.status).toBe(403);
  });

  it('permite el CDN de AniDap: reescribe master.txt, sirve subtítulos y marca segmentos /uwu/ como video/mp2t', async () => {
    const origin = 'https://aniembed.se';
    const referer = 'https://aniembed.se/';
    const master = 'https://sc.123movieshd.se/uwu/v1.token.aaaa/master.txt';
    const params = `url=${encodeURIComponent(master)}&referer=${encodeURIComponent(referer)}&origin=${encodeURIComponent(origin)}`;
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n/uwu/v1.v.aaaa/variant.txt\n', {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0x47, 0x40]), {
        status: 206,
        headers: { 'content-type': 'image/jpeg' },
      }))
      .mockResolvedValueOnce(new Response('WEBVTT\n\n00:00.000 --> 00:01.000\nhola\n', {
        status: 200,
        headers: { 'content-type': 'text/vtt; charset=utf-8' },
      }));

    const manifestResponse = await worker.fetch(
      new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?${params}`),
      {},
    );
    expect(manifestResponse.status).toBe(200);
    const rewritten = await manifestResponse.text();
    expect(rewritten).toContain(`/api/stream/proxy?url=${encodeURIComponent('https://sc.123movieshd.se/uwu/v1.v.aaaa/variant.txt')}`);
    expect(rewritten).toContain(`referer=${encodeURIComponent(referer)}`);
    expect(rewritten).toContain(`origin=${encodeURIComponent(origin)}`);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('origin')).toBe(origin);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('referer')).toBe(referer);

    const segmentUrl = 'https://sc.123movieshd.se/uwu/v1.seg.aaaa/seg';
    const segResponse = await worker.fetch(
      new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(segmentUrl)}&referer=${encodeURIComponent(referer)}&origin=${encodeURIComponent(origin)}`),
      {},
    );
    expect(segResponse.status).toBe(206);
    expect(segResponse.headers.get('content-type')).toBe('video/mp2t');
    expect(new Headers(fetchSpy.mock.calls[1]?.[1]?.headers).get('origin')).toBe(origin);

    const subUrl = 'https://sc.123movieshd.se/uwu/v1.sub.aaaa/asset.txt';
    const subResponse = await worker.fetch(
      new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(subUrl)}&referer=${encodeURIComponent(referer)}&origin=${encodeURIComponent(origin)}`),
      {},
    );
    expect(subResponse.status).toBe(200);
    expect(subResponse.headers.get('content-type')).toContain('text/vtt');
    expect(await subResponse.text()).toContain('WEBVTT');
  });

  it('sirve subtítulos .ass de lostdreamland.cc con Referer de flixcloud y los convierte a WebVTT', async () => {
    const assUrl = 'https://lostdreamland.cc/subtitles/ep22/ep22_spa_10.ass';
    const assBody = '[Script Info]\nScriptType: v4.00+\n[Events]\nDialogue: 0,0:00:00.79,0:00:06.12,Gen_Main,yuuki,0,0,0,,{\\i1}Hola\\NSlime';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(assBody, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    );

    const response = await worker.fetch(
      new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(assUrl)}`),
      {},
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/vtt');
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('referer')).toBe('https://flixcloud.cc/');
    const vtt = await response.text();
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('00:00:00.790 --> 00:00:06.120');
    expect(vtt).toContain('Hola\nSlime');
  });

  it('convierte respuestas SRT con text/plain y sin extensión .srt (Wyzie) a WebVTT limpio', async () => {
    const wyzieUrl = 'https://sub.wyzie.io/translate?id=tt9054364&season=4&episode=22&target=Spanish';
    const srtBody = '1\n00:00:01,751 --> 00:00:02,961\n{\\an8}¿Esperaste mucho?';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(srtBody, {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      }),
    );

    const response = await worker.fetch(
      new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(wyzieUrl)}`),
      {},
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/vtt');
    const vtt = await response.text();
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('00:00:01.751 --> 00:00:02.961');
    expect(vtt).toContain('¿Esperaste mucho?');
    expect(vtt).not.toContain('{\\an8}');
  });

  it('conserva video/mp2t y cachea en edge segmentos disfrazados de MegaVid (.ico, .js, .html)', async () => {
    for (const ext of ['ico', 'js', 'html']) {
      const segUrl = `https://megavid.buzz/vid/demo/seg-1-f1-v1-a1.${ext}`;
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(new Uint8Array([0x47, 0x40, 0x00, 0x10]), {
          status: 200,
          headers: { 'content-type': 'video/mp2t' },
        }),
      );
      const response = await worker.fetch(
        new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(segUrl)}&referer=${encodeURIComponent('https://megavid.buzz/')}`),
        {},
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('video/mp2t');
      expect(response.headers.get('cache-control')).toContain('immutable');
    }
  });

  it('permite nekotube.cc para segmentos de MegaPlay con referer megaplay.buzz', async () => {
    const segUrl = 'https://nekotube.cc/anime/demo/seg-1-f1-v1-a1.jpg?mod=1';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Uint8Array([0x47, 0x40, 0x00, 0x10]), {
        status: 200,
        headers: { 'content-type': 'video/mp2t' },
      }),
    );
    const response = await worker.fetch(
      new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(segUrl)}`),
      {},
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('video/mp2t');
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('referer')).toBe('https://megaplay.buzz/');
  });

  it('descifra manifiestos FlixCloud _v8 con pk, selecciona pista de audio y propaga pk solo a sub-playlists', async () => {
    const keyBytes = new TextEncoder().encode('super-secret-playlist-key-32byte');
    const pk = Buffer.from(keyBytes).toString('base64');
    const xorEncode = (plain: string) => {
      const p = new TextEncoder().encode(plain);
      const out = new Uint8Array(p.length);
      for (let i = 0; i < p.length; i++) out[i] = p[i] ^ keyBytes[i % keyBytes.length];
      return Buffer.from(out).toString('base64');
    };

    const masterPlain = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Native",DEFAULT=YES,AUTOSELECT=YES,URI="audio/native.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="audio/english.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=5184,RESOLUTION=1920x1080,AUDIO="audio"',
      'video.m3u8',
    ].join('\n');

    const variantPlain = [
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x01',
      '#EXTINF:4.0,',
      'https://fernbucket.cc/demo/audio/seg-0-f1-a0-a1.png',
    ].join('\n');

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(xorEncode(masterPlain), {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }))
      .mockResolvedValueOnce(new Response(xorEncode(variantPlain), {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }));

    const masterUrl = 'https://fetch8.flixcloud.cc/_v8/abc/master.m3u8';
    const resMaster = await worker.fetch(
      new Request(
        `https://orunei-stream.thealex230820.workers.dev/api/stream/proxy/stream.m3u8?url=${encodeURIComponent(masterUrl)}&referer=${encodeURIComponent('https://flixcloud.cc/')}&pk=${encodeURIComponent(pk)}&audio=eng`,
      ),
      {},
    );
    expect(resMaster.status).toBe(200);
    const masterOut = await resMaster.text();
    expect(masterOut).toContain('#EXTM3U');
    expect(masterOut).toContain('LANGUAGE="eng",NAME="English",DEFAULT=YES,AUTOSELECT=YES');
    expect(masterOut).not.toContain('LANGUAGE="jpn"');
    expect(masterOut).toContain(`pk=${encodeURIComponent(pk)}`);

    const varUrl = 'https://fetch8.flixcloud.cc/_v8/abc/video.m3u8';
    const resVar = await worker.fetch(
      new Request(
        `https://orunei-stream.thealex230820.workers.dev/api/stream/proxy/stream.m3u8?url=${encodeURIComponent(varUrl)}&referer=${encodeURIComponent('https://flixcloud.cc/')}&pk=${encodeURIComponent(pk)}`,
      ),
      {},
    );
    expect(resVar.status).toBe(200);
    const varOut = await resVar.text();
    expect(varOut).toContain('#EXTM3U');
    const keyLine = varOut.split('\n').find((l) => l.includes('key.bin'));
    expect(keyLine).toBeTruthy();
    expect(keyLine).not.toContain('pk=');
    const segLine = varOut.split('\n').find((l) => l.includes('seg-0-f1-a0-a1.png'));
    expect(segLine).toBeTruthy();
    expect(segLine).not.toContain('pk=');
  });

  it('permite media2.anix.re para segmentos disfrazados de Anixo con referer anixo.buzz', async () => {
    const segUrl = 'https://media2.anix.re/anime/hash/ep/seg-1-f1-v1-a1.jpg';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Uint8Array([0x47, 0x40, 0x00, 0x10]), {
        status: 206,
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    const response = await worker.fetch(
      new Request(`https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=${encodeURIComponent(segUrl)}`),
      {},
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('video/mp2t');
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('referer')).toBe('https://anixo.buzz/');
  });

  it('permite /api/anidap/fetch para handshakes de reanime, flixcloud, anixo y megaplay con referer seguro', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('<html>ok</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    const response = await worker.fetch(
      new Request(
        `https://orunei-stream.thealex230820.workers.dev/api/anidap/fetch?url=${encodeURIComponent('https://reanime.to/api/flix/171018/1')}&referer=${encodeURIComponent('https://reanime.to/')}`,
      ),
      {},
    );
    expect(response.status).toBe(200);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('referer')).toBe('https://reanime.to/');

    const flixEmbedRes = await worker.fetch(
      new Request(
        `https://orunei-stream.thealex230820.workers.dev/api/anidap/fetch?url=${encodeURIComponent('https://flixcloud.cc/e/cx57cicyz5lv?v=2')}&referer=${encodeURIComponent('https://reanime.to/')}`,
      ),
      {},
    );
    expect(flixEmbedRes.status).toBe(200);
    const flixHeaders = new Headers(fetchSpy.mock.calls[1]?.[1]?.headers);
    expect(flixHeaders.get('sec-fetch-site')).toBe('cross-site');
    expect(flixHeaders.get('sec-fetch-dest')).toBe('iframe');

    const flixApiRes = await worker.fetch(
      new Request(
        `https://orunei-stream.thealex230820.workers.dev/api/anidap/fetch?url=${encodeURIComponent('https://flixcloud.cc/api/m3u8/tok')}&referer=${encodeURIComponent('https://flixcloud.cc/e/cx57cicyz5lv?v=2')}`,
      ),
      {},
    );
    expect(flixApiRes.status).toBe(200);
    const flixApiHeaders = new Headers(fetchSpy.mock.calls[2]?.[1]?.headers);
    expect(flixApiHeaders.get('origin')).toBe('https://flixcloud.cc');
    expect(flixApiHeaders.get('sec-fetch-site')).toBe('same-origin');
  });
});
