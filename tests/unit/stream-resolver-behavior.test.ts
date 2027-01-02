import { describe, expect, it, vi, afterEach } from 'vitest';
import { resetProviderStats } from '@/lib/media/circuit-breaker';

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

const originalFetch = globalThis.fetch;

afterEach(() => {
  vi.restoreAllMocks();
  resetProviderStats();
  globalThis.fetch = originalFetch;
});

/**
 * Caracterización del resolutor antes de trocear el archivo.
 * No valida el contenido de los streams: fija el ORDEN de proveedores
 * de la matriz audio x servidor para que el refactor no lo cambie.
 */
function recordFetchHosts(hosts: string[]) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : String((input as Request).url);
    try {
      hosts.push(new URL(url).hostname);
    } catch {
      // ignore malformed
    }
    return new Response('', { status: 404 });
  });
}

function providerHosts(hosts: string[]): string[] {
  return hosts.filter((h) => !h.includes('aniskip'));
}

function firstIndexOf(hosts: string[], host: string): number {
  return hosts.findIndex((h) => h === host || h.endsWith(`.${host}`));
}

function expectOrder(hosts: string[], expected: string[]) {
  const positions = expected.map((h) => firstIndexOf(hosts, h));
  expect(positions.every((p) => p >= 0), `faltan hosts: ${JSON.stringify({ expected, hosts })}`).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
}

describe('resolvePlayableStream — orden de fallback (caracterización)', () => {
  it('rechaza un slug no relacionado en el resolutor desplegado', async () => {
    const { matchBestSlug } = await import('../../deploy/resolver/src/providers/stream-resolver');
    expect(matchBestSlug(['natsu-e-no-tobira'], 'Kaiketsu Zorro', 'Kaiketsu Zorro')).toBeNull();
    expect(matchBestSlug(['kaiketsu-zorro'], 'Kaze to Ki no Uta', 'Kaze to Ki no Uta')).toBeNull();
    expect(matchBestSlug(['kaze-to-ki-no-uta'], 'Kaze to Ki no Uta', 'Kaze to Ki no Uta')).toBe('kaze-to-ki-no-uta');
    expect(matchBestSlug(['kaiketsu-zorro'], 'Kaiketsu Zorro', 'Kaiketsu Zorro')).toBe('kaiketsu-zorro');
  });

  it('el doblaje inglés consulta primero AniFlow, luego AniDap, MegaVid (si hay malId), GogoAnime y anikoto, nunca los proveedores en español', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const hosts: string[] = [];
    recordFetchHosts(hosts);

    const result = await resolvePlayableStream({
      anilistId: 990005,
      malId: 990005,
      title: 'Characterization English',
      titleRomaji: 'Characterization English',
      episodeNumber: 1,
      preferredAudio: 'ingles',
    });

    expect(result).toBeNull();
    const consulted = providerHosts(hosts);
    expect(consulted.length).toBeGreaterThan(0);
    expect(consulted.every((host) => /aniflow|megaplay|reanime|anixo|aniembed|anidap|megavid|gogoanime|anikoto/i.test(host))).toBe(true);
    expectOrder(consulted, ['api.aniflow.cc', 'megaplay.buzz', 'reanime.to', 'anixo.buzz', 'aniembed.se', 'megavid.buzz', 'gogoanime.by', 'anikototv.bz']);
    for (const spanish of ['jkanime.net', 'animeav1.com', 'monoschinos.st', 'www3.animeflv.net', 'latanime.org']) {
      expect(firstIndexOf(consulted, spanish)).toBe(-1);
    }
  });

  it('sub + fast solo consulta proveedores HLS: AniFlow → AniDap → MegaVid → GogoAnime → JKanime → AnimeAV1 → MonosChinos', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const hosts: string[] = [];
    recordFetchHosts(hosts);

    const result = await resolvePlayableStream({
      anilistId: 990001,
      malId: 990001,
      title: 'Characterization Alpha',
      titleRomaji: 'Characterization Alpha',
      episodeNumber: 1,
      preferredAudio: 'sub',
      preferredServer: 'fast',
    });

    expect(result).toBeNull();
    expectOrder(providerHosts(hosts), ['api.aniflow.cc', 'megaplay.buzz', 'reanime.to', 'anixo.buzz', 'aniembed.se', 'megavid.buzz', 'gogoanime.by', 'jkanime.net', 'animeav1.com', 'monoschinos.st']);
    expect(firstIndexOf(providerHosts(hosts), 'www3.animeflv.net')).toBe(-1);
  });

  it('sub + clean solo consulta proveedores MP4: AnimeAV1 → MonosChinos → MegaVid → GogoAnime → AnimeFLV', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const hosts: string[] = [];
    recordFetchHosts(hosts);

    const result = await resolvePlayableStream({
      anilistId: 990002,
      malId: 990002,
      title: 'Characterization Beta',
      titleRomaji: 'Characterization Beta',
      episodeNumber: 1,
      preferredAudio: 'sub',
      preferredServer: 'clean',
    });

    expect(result).toBeNull();
    expectOrder(providerHosts(hosts), ['animeav1.com', 'monoschinos.st', 'megavid.buzz', 'gogoanime.by', 'www3.animeflv.net']);
    expect(firstIndexOf(providerHosts(hosts), 'jkanime.net')).toBe(-1);
  });

  it('sub + clean con h264 (iOS): solo MP4 compatible con el códec', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const hosts: string[] = [];
    recordFetchHosts(hosts);

    const result = await resolvePlayableStream({
      anilistId: 990004,
      malId: 990004,
      title: 'Characterization Delta',
      titleRomaji: 'Characterization Delta',
      episodeNumber: 1,
      preferredAudio: 'sub',
      preferredServer: 'clean',
      codecPreference: 'h264',
    });

    expect(result).toBeNull();
    expectOrder(providerHosts(hosts), ['monoschinos.st', 'megavid.buzz', 'gogoanime.by', 'www3.animeflv.net']);
    expect(firstIndexOf(providerHosts(hosts), 'animeav1.com')).toBe(-1);
    expect(firstIndexOf(providerHosts(hosts), 'jkanime.net')).toBe(-1);
  });

  it('por defecto fast (sin idioma) y sin doblaje: AniFlow → AniDap → MegaVid → GogoAnime → JKanime → MonosChinos', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const hosts: string[] = [];
    recordFetchHosts(hosts);

    const result = await resolvePlayableStream({
      anilistId: 990003,
      malId: 990003,
      title: 'Characterization Gamma',
      titleRomaji: 'Characterization Gamma',
      episodeNumber: 1,
      preferredServer: 'fast',
    });

    expect(result).toBeNull();
    expectOrder(providerHosts(hosts), ['api.aniflow.cc', 'megaplay.buzz', 'reanime.to', 'anixo.buzz', 'aniembed.se', 'megavid.buzz', 'gogoanime.by', 'jkanime.net', 'monoschinos.st']);
    expect(firstIndexOf(providerHosts(hosts), 'www3.animeflv.net')).toBe(-1);
    expect(firstIndexOf(providerHosts(hosts), 'animeav1.com')).toBe(-1);
  });

  it('doblaje explícito que no aparece: solo Latanime/AnimeAV1, nunca cae a subtitulado', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const hosts: string[] = [];
    recordFetchHosts(hosts);

    // 127230 (AniList) → 44511 (MAL, Chainsaw Man), con doblaje latino verificado.
    // Aun así, el episodio 99 no existe: debe devolver null sin probar proveedores SUB.
    const result = await resolvePlayableStream({
      anilistId: 127230,
      title: 'Chainsaw Man',
      titleRomaji: 'Chainsaw Man',
      episodeNumber: 99,
      preferredAudio: 'latino',
      preferredServer: 'fast',
    });

    expect(result).toBeNull();
    const seen = providerHosts(hosts);
    expect(firstIndexOf(seen, 'latanime.org')).toBeGreaterThanOrEqual(0);
    expect(firstIndexOf(seen, 'animeav1.com')).toBeGreaterThanOrEqual(0);
    expect(firstIndexOf(seen, 'jkanime.net')).toBe(-1);
    expect(firstIndexOf(seen, 'monoschinos.st')).toBe(-1);
    expect(firstIndexOf(seen, 'www3.animeflv.net')).toBe(-1);
  });

  it('por defecto fast con doblaje conocido: Latanime → AnimeAV1 → AniFlow → AniDap → JKanime → MonosChinos', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const hosts: string[] = [];
    recordFetchHosts(hosts);

    // Sin preferredAudio: la carga por defecto intenta el doblaje primero y luego SUB.
    const result = await resolvePlayableStream({
      anilistId: 127231,
      malId: 44511,
      title: 'Chainsaw Man',
      titleRomaji: 'Chainsaw Man',
      episodeNumber: 99,
      preferredServer: 'fast',
    });

    expect(result).toBeNull();
    expectOrder(providerHosts(hosts), [
      'latanime.org',
      'animeav1.com',
      'api.aniflow.cc',
      'megaplay.buzz',
      'reanime.to',
      'anixo.buzz',
      'aniembed.se',
      'megavid.buzz',
      'gogoanime.by',
      'jkanime.net',
      'monoschinos.st',
    ]);
    expect(firstIndexOf(providerHosts(hosts), 'www3.animeflv.net')).toBe(-1);
  });

  it('preserva prioridad estricta en paralelo cuando un respaldo inferior responde antes que el principal', async () => {
    const { resolvePlayableStream } = await import('@/lib/media/providers/stream-resolver');
    const masterUrl = 'https://api.aniflow.cc/stream/master.m3u8';
    const variantUrl = 'https://api.aniflow.cc/stream/index.m3u8';
    const masterPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080,CODECS="avc1.640032,mp4a.40.2"\n${variantUrl}\n`;
    const variantPlaylist = '#EXTM3U\n#EXTINF:6.0,\nhttps://api.aniflow.cc/stream/seg0.ts\n';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String((input as Request).url);
      // AniFlow (#1) tarda 60ms mientras los demás responden 404 al instante; aun así debe ganar AniFlow.
      if (url.includes('/api/anime/play') && url.includes('api.aniflow.cc')) {
        await new Promise((r) => setTimeout(r, 60));
        return new Response(JSON.stringify({
          success: true,
          serverName: 'Katana Dub',
          fullM3u8: masterUrl,
          refDuration: 1440,
          subtitles: [{ language: 'Spanish', label: 'Spanish', subtitleUrl: '/api/proxy/subtitles?url=es.vtt' }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('master.m3u8')) return new Response(masterPlaylist, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
      if (url.includes('index.m3u8')) return new Response(variantPlaylist, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
      if (url.includes('seg0.ts')) return new Response(new Uint8Array([0x47, 0x40]), { status: 206, headers: { 'content-type': 'video/mp2t' } });
      return new Response('', { status: 404 });
    });

    const result = await resolvePlayableStream({
      anilistId: 990009,
      malId: 990009,
      title: 'Priority Test',
      titleRomaji: 'Priority Test',
      episodeNumber: 1,
      preferredAudio: 'ingles',
      preferredServer: 'fast',
    });

    expect(result).not.toBeNull();
    expect(result?.asset.id).toContain('aniflow');
  });
});
