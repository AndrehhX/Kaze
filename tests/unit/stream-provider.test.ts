import { describe, expect, it, vi, afterEach } from 'vitest';

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));
import { isAuthorizedCdnUrl, rewriteM3U8, normalizeSubtitleToVtt } from '@/lib/media/stream-policy';
import { isMalIdDubbedInSpanish, resolveMalId, isEpisodeInDubRange } from '@/lib/media/dub-catalog';
import { buildGenreProfile } from '@/lib/recommend';
import { createPlaybackGrant } from '@/lib/media/provider';
import { animeStreamingProvider } from '@/lib/media/anime-provider';
import type { LibraryEntry } from '@/lib/library/types';

describe('Stream Security Policy & SSRF Protection', () => {
  it('permite dominios CDN autorizados', () => {
    expect(isAuthorizedCdnUrl('https://megavid.buzz/hls/master.m3u8')).toBe(true);
    expect(isAuthorizedCdnUrl('https://cdn.megavid.buzz/ep1.ts')).toBe(true);
    expect(isAuthorizedCdnUrl('https://anixo.buzz/stream.m3u8')).toBe(true);
    expect(isAuthorizedCdnUrl('https://api.aniflow.cc/api/proxy/m3u8?url=x')).toBe(true);
    expect(isAuthorizedCdnUrl('https://sc.123movieshd.se/uwu/token/master.txt')).toBe(true);
    expect(isAuthorizedCdnUrl('https://sv.123movieshd.se/uwu/token/asset.txt')).toBe(true);
    expect(isAuthorizedCdnUrl('https://www3.animeflv.net/video.mp4')).toBe(true);
    expect(isAuthorizedCdnUrl('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8')).toBe(true);
  });

  it('rechaza tajantemente URLs locales y privadas (prevención SSRF)', () => {
    expect(isAuthorizedCdnUrl('http://localhost:3000/api')).toBe(false);
    expect(isAuthorizedCdnUrl('http://127.0.0.1:8080/secret')).toBe(false);
    expect(isAuthorizedCdnUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAuthorizedCdnUrl('http://192.168.1.1/admin')).toBe(false);
    expect(isAuthorizedCdnUrl('http://10.0.0.1/internal')).toBe(false);
    expect(isAuthorizedCdnUrl('ftp://example.com/file')).toBe(false);
    expect(isAuthorizedCdnUrl('not-a-url')).toBe(false);
  });

  it('rewriteM3U8 reescribe rutas relativas y llaves cifradas a través del proxy', () => {
    const sampleM3U8 = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-KEY:METHOD=AES-128,URI="key.php"
#EXTINF:10.0,
segment1.ts
https://bunnycdn.com/segment2.ts`;

    const rewritten = rewriteM3U8(sampleM3U8, 'https://bunnycdn.com/hls/playlist.m3u8', '', '', '/api/stream/proxy');
    expect(rewritten).toContain('URI="/api/stream/proxy?url=https%3A%2F%2Fbunnycdn.com%2Fhls%2Fkey.php');
    expect(rewritten).toContain('/api/stream/proxy?url=https%3A%2F%2Fbunnycdn.com%2Fhls%2Fsegment1.ts');
    expect(rewritten).toContain('/api/stream/proxy?url=https%3A%2F%2Fbunnycdn.com%2Fsegment2.ts');
  });

  it('normalizeSubtitleToVtt convierte formato SRT a WebVTT', () => {
    const srt = `1\n00:01:20,500 --> 00:01:23,800\nHola mundo`;
    const vtt = normalizeSubtitleToVtt(srt);
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('00:01:20.500 --> 00:01:23.800');
    expect(vtt).toContain('Hola mundo');
  });
});

describe('Spanish Dub Catalog', () => {
  it('identifica animes con doblaje oficial en español', () => {
    expect(isMalIdDubbedInSpanish('44511')).toBe(true); // Chainsaw Man
    expect(isMalIdDubbedInSpanish('52991')).toBe(true); // Frieren
    expect(isMalIdDubbedInSpanish('40748')).toBe(true); // Jujutsu Kaisen
  });

  it('resuelve correctamente IDs de AniList a MyAnimeList', () => {
    expect(resolveMalId('127230')).toBe('44511'); // Chainsaw Man AniList -> MAL
    expect(resolveMalId('154587')).toBe('52991'); // Frieren AniList -> MAL
  });

  it('valida límites de lotes en animes con doblaje parcial', () => {
    expect(isEpisodeInDubRange('21', 100)).toBe(true); // One Piece ep 100 sí doblado
    expect(isEpisodeInDubRange('21', 999)).toBe(false); // One Piece ep 999 no doblado aún
  });
});

describe('Algorithm with Time Decay', () => {
  it('pondera con más fuerza los títulos recientes frente a títulos de hace más de 90 días', () => {
    const now = Date.now();
    const snap = (genres: string[]): LibraryEntry['media'] => ({
      title: 'T',
      titleNative: null,
      cover: null,
      banner: null,
      color: null,
      episodes: 12,
      format: 'TV',
      year: 2024,
      genres,
      averageScore: 85,
      studio: 'Studio',
      duration: 24,
    });

    const recentEntry: LibraryEntry = {
      mediaId: 1,
      status: 'COMPLETED',
      progress: 12,
      score: 90,
      notes: '',
      favorite: false,
      startedAt: null,
      completedAt: null,
      repeat: 0,
      createdAt: now - 864e5,
      updatedAt: now - 864e5, // Visto ayer
      media: snap(['Cyberpunk']),
    };

    const oldEntry: LibraryEntry = {
      mediaId: 2,
      status: 'COMPLETED',
      progress: 12,
      score: 90,
      notes: '',
      favorite: false,
      startedAt: null,
      completedAt: null,
      repeat: 0,
      createdAt: now - 180 * 864e5,
      updatedAt: now - 180 * 864e5, // Visto hace 6 meses
      media: snap(['Mecha']),
    };

    const profile = buildGenreProfile([recentEntry, oldEntry]);
    expect(profile.weights['Cyberpunk']).toBeGreaterThan(profile.weights['Mecha']);
  });
});


describe('Stream Resolver Season Matching', () => {
  it('detecta correctamente temporadas y partes', async () => {
    const { parseSeasonInfo } = await import('@/lib/media/providers/stream-resolver');
    expect(parseSeasonInfo('Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season').season).toBe(2);
    expect(parseSeasonInfo('Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2').season).toBe(2);
    expect(parseSeasonInfo('Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2').part).toBe(2);
    expect(parseSeasonInfo('Shingeki no Kyojin: The Final Season').season).toBe(4);
    expect(parseSeasonInfo('Jujutsu Kaisen Season 2').season).toBe(2);
    expect(parseSeasonInfo('Kimetsu no Yaiba: Mugen Ressha-hen Movie').isMovieOrOva).toBe(true);
  });

  it('mapea Parte 2 al número continuo del proveedor cuando el catálogo no separa la parte', async () => {
    const { sourceEpisodeForSlug } = await import('@/lib/media/providers/stream/episodes');
    const title = 'Re:ZERO -Starting Life in Another World- Season 2 Part 2';
    const romaji = 'Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2';
    const genericSlug = 'rezero-kara-hajimeru-isekai-seikatsu-2nd-season';

    expect(sourceEpisodeForSlug(1, 13, title, romaji, 'TV', genericSlug)).toBe(14);
    expect(sourceEpisodeForSlug(1, 13, title, romaji, 'TV', `${genericSlug}-part-2`)).toBe(1);
    expect(sourceEpisodeForSlug(1, 13, title, romaji, 'TV', `${genericSlug}-part-1`)).toBeNull();
  });

  it('pide a AnimeAV1 el episodio global 14 para Re:Zero Parte 2 en catálogo continuo', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/catalogo?search=')) {
        return new Response('<a href="/media/rezero-kara-hajimeru-isekai-seikatsu-2nd-season/">Re:Zero</a>', { status: 200 });
      }
      if (url.endsWith('/media/rezero-kara-hajimeru-isekai-seikatsu-2nd-season/14')) {
        return new Response('SUB: [{"url":"https://player.zilla-networks.com/play/episode14"}]', { status: 200 });
      }
      if (url.includes('/media/rezero-kara-hajimeru-isekai-seikatsu-2nd-season/1')) {
        return new Response('SUB: [{"url":"https://player.zilla-networks.com/play/episode1"}]', { status: 200 });
      }
      return new Response('', { status: 404 });
    });

    const { resolveFromAnimeAV1 } = await import('@/lib/media/providers/stream/providers/animeav1');
    const result = await resolveFromAnimeAV1(
      'Re:ZERO -Starting Life in Another World- Season 2 Part 2',
      1,
      'sub',
      'Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2',
      'fast',
      'TV',
      13,
    );

    expect(result?.asset.id).toBe('av1-hls-14-sub');
    expect(fetchSpy.mock.calls.some(([input]) => String(input).endsWith('/14'))).toBe(true);
    expect(fetchSpy.mock.calls.some(([input]) => String(input).endsWith('/1'))).toBe(false);
    fetchSpy.mockRestore();
  });

  it('no intenta un resultado ajeno de JKanime cuando no hay coincidencia fiable', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/buscar/')) {
        return new Response('<a href="https://jkanime.net/otra-serie-2nd-season/">Otra serie</a>', { status: 200 });
      }
      if (url.includes('/otra-serie-2nd-season/1/')) {
        return new Response('<iframe src="https://jkanime.net/jkplayer/um?e=otro"></iframe>', { status: 200 });
      }
      if (url.includes('/jkplayer/')) {
        return new Response('https://cdn.example/episode.m3u8', { status: 200 });
      }
      return new Response('', { status: 404 });
    });
    const { resolveFromJKanime } = await import('@/lib/media/providers/stream/providers/jkanime');

    const result = await resolveFromJKanime(
      '39587',
      'Re:ZERO -Starting Life in Another World- Season 2',
      1,
      'Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season',
      'TV',
    );

    expect(result).toBeNull();
    expect(spy.mock.calls.some(([input]) => String(input).includes('/otra-serie-2nd-season/1/'))).toBe(false);
    spy.mockRestore();
  });

  it('asigna el mejor slug para la temporada solicitada', async () => {
    const { matchBestSlug } = await import('@/lib/media/providers/stream-resolver');
    const candidates = [
      'rezero-kara-hajimeru-isekai-seikatsu-s3',
      'rezero-kara-hajimeru-isekai-seikatsu-2nd-season',
      're-zero-kara-hajimeru-isekai-seikatsu',
    ];
    const bestS1 = matchBestSlug(candidates, 'Re:Zero kara Hajimeru Isekai Seikatsu', 'Re:Zero kara Hajimeru Isekai Seikatsu');
    expect(bestS1).toBe('re-zero-kara-hajimeru-isekai-seikatsu');

    const bestS2 = matchBestSlug(candidates, 'Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season', 'Re:Zero kara Hajimeru Isekatsu 2nd Season');
    expect(bestS2).toBe('rezero-kara-hajimeru-isekai-seikatsu-2nd-season');
  });

  it('rechaza candidatos que no comparten el título consultado', async () => {
    const { matchBestSlug } = await import('@/lib/media/providers/stream-resolver');
    expect(matchBestSlug(['natsu-e-no-tobira'], 'Kaiketsu Zorro', 'Kaiketsu Zorro')).toBeNull();
    expect(matchBestSlug(['kaiketsu-zorro'], 'Kaze to Ki no Uta', 'Kaze to Ki no Uta')).toBeNull();
    expect(matchBestSlug(['kaze-to-ki-no-uta'], 'Kaze to Ki no Uta', 'Kaze to Ki no Uta')).toBe('kaze-to-ki-no-uta');
    expect(matchBestSlug(['kaiketsu-zorro'], 'Kaiketsu Zorro', 'Kaiketsu Zorro')).toBe('kaiketsu-zorro');
  });

  it('rechaza resultados que solo coinciden en la etiqueta de temporada', async () => {
    const { matchBestSlug } = await import('@/lib/media/providers/stream-resolver');
    expect(
      matchBestSlug(
        ['another-anime-2nd-season'],
        'Re:ZERO -Starting Life in Another World- Season 2',
        'Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season',
      ),
    ).toBeNull();
  });

  it('detecta secuelas sin número explícito y evita falsos positivos numéricos en T1', async () => {
    const { parseSeasonInfo } = await import('@/lib/media/providers/stream-resolver');
    expect(parseSeasonInfo('Tokyo Ghoul √A', 'Tokyo Ghoul √A').season).toBe(2);
    expect(parseSeasonInfo('Tokyo Ghoul:re 2', 'Tokyo Ghoul:re 2').season).toBe(2);
    expect(parseSeasonInfo('Boku no Hero Academia 7', 'Boku no Hero Academia 7').season).toBe(7);
    expect(parseSeasonInfo('Kaiju No. 8', 'Kaijuu 8-gou').season).toBe(1);
    expect(parseSeasonInfo('March comes in like a lion', '3-gatsu no Lion').season).toBe(1);
    expect(parseSeasonInfo('The Quintessential Quintuplets', '5-toubun no Hanayome').season).toBe(1);
  });

  it('resuelve correctamente todas las temporadas de Tokyo Ghoul sin confundir :re o √A con la T1', async () => {
    const { matchBestSlug } = await import('@/lib/media/providers/stream-resolver');

    const av1 = [
      'tokyo-ghoul',
      'tokyo-ghoulre-2nd-season',
      'tokyo-ghoulre',
      'tokyo-ghoul-pinto',
      'tokyo-ghoul-jack',
      'tokyo-ghoul-a',
    ];
    expect(matchBestSlug(av1, 'Tokyo Ghoul', 'Tokyo Ghoul')).toBe('tokyo-ghoul');
    expect(matchBestSlug(av1, 'Tokyo Ghoul √A', 'Tokyo Ghoul √A')).toBe('tokyo-ghoul-a');
    expect(matchBestSlug(av1, 'Tokyo Ghoul:re', 'Tokyo Ghoul:re')).toBe('tokyo-ghoulre');
    expect(matchBestSlug(av1, 'Tokyo Ghoul:re 2', 'Tokyo Ghoul:re 2')).toBe('tokyo-ghoulre-2nd-season');

    const jk = [
      'tokyo-ghoul',
      'tokyo-ghoul-2',
      'tokyo-ghoul-jack',
      'tokyo-ghoul-pinto',
      'tokyo-ghoulre',
      'tokyo-ghoulre-2nd-season',
    ];
    expect(matchBestSlug(jk, 'Tokyo Ghoul', 'Tokyo Ghoul')).toBe('tokyo-ghoul');
    expect(matchBestSlug(jk, 'Tokyo Ghoul √A', 'Tokyo Ghoul √A')).toBe('tokyo-ghoul-2');
    expect(matchBestSlug(jk, 'Tokyo Ghoul:re', 'Tokyo Ghoul:re')).toBe('tokyo-ghoulre');
    expect(matchBestSlug(jk, 'Tokyo Ghoul:re 2', 'Tokyo Ghoul:re 2')).toBe('tokyo-ghoulre-2nd-season');

    const lat = [
      'tokyo-ghoul-latino',
      'tokyo-ghoul-a-latino',
      'tokyo-ghoulre-s3-latino',
      'tokyo-ghoul-jack-y-pinto-latino',
    ];
    expect(matchBestSlug(lat, 'Tokyo Ghoul', 'Tokyo Ghoul')).toBe('tokyo-ghoul-latino');
    expect(matchBestSlug(lat, 'Tokyo Ghoul √A', 'Tokyo Ghoul √A')).toBe('tokyo-ghoul-a-latino');
    expect(matchBestSlug(lat, 'Tokyo Ghoul:re', 'Tokyo Ghoul:re')).toBe('tokyo-ghoulre-s3-latino');

    // Reporte real: "Tokyo Ghoul: [PINTO]" (OVA) perdía [PINTO] en cleanSearchTitle y caía en T1 ("tokyo-ghoul").
    expect(matchBestSlug(av1, 'Tokyo Ghoul: [PINTO]', 'Tokyo Ghoul: [PINTO]', 'OVA')).toBe('tokyo-ghoul-pinto');
    expect(matchBestSlug(jk, 'Tokyo Ghoul: [PINTO]', 'Tokyo Ghoul: [PINTO]', 'OVA')).toBe('tokyo-ghoul-pinto');
    expect(matchBestSlug(lat, 'Tokyo Ghoul: [PINTO]', 'Tokyo Ghoul: [PINTO]', 'OVA')).toBe('tokyo-ghoul-jack-y-pinto-latino');
    expect(matchBestSlug(['tokyo-ghoul'], 'Tokyo Ghoul: [PINTO]', 'Tokyo Ghoul: [PINTO]', 'OVA')).toBeNull();
    expect(matchBestSlug(['oshi-no-ko', 'oshi-no-ko-2nd-season'], '[Oshi no Ko]', 'Oshi no Ko')).toBe('oshi-no-ko');
  });

  it('soporta temporadas >5, sufijos numéricos finales y títulos con romaji distinto al inglés', async () => {
    const { matchBestSlug } = await import('@/lib/media/providers/stream-resolver');

    expect(
      matchBestSlug(
        ['kono-subarashii-sekai-ni-shukufuku-wo', 'kono-subarashii-sekai-ni-shukufuku-wo-2', 'kono-subarashii-sekai-ni-shukufuku-wo-3'],
        'KonoSuba 2',
        'Kono Subarashii Sekai ni Shukufuku wo! 2',
      ),
    ).toBe('kono-subarashii-sekai-ni-shukufuku-wo-2');

    expect(
      matchBestSlug(
        ['boku-no-hero-academia', 'boku-no-hero-academia-7th-season', 'boku-no-hero-academia-final-season'],
        'My Hero Academia Season 7',
        'Boku no Hero Academia 7',
      ),
    ).toBe('boku-no-hero-academia-7th-season');

    expect(
      matchBestSlug(
        ['sousou-no-frieren', 'sousou-no-frieren-2nd-season'],
        "Frieren: Beyond Journey's End",
        'Sousou no Frieren',
      ),
    ).toBe('sousou-no-frieren');

    expect(
      matchBestSlug(
        ['sousou-no-frieren', 'sousou-no-frieren-2nd-season'],
        "Frieren: Beyond Journey's End Season 2",
        'Sousou no Frieren 2',
      ),
    ).toBe('sousou-no-frieren-2nd-season');

    expect(
      matchBestSlug(
        ['sword-art-online', 'sword-art-online-ii', 'sword-art-online-alicization'],
        'Sword Art Online II',
        'Sword Art Online II',
      ),
    ).toBe('sword-art-online-ii');
  });

  it('descarta streamingEpisodes contaminados de T1 en secuelas como Tokyo Ghoul √A y :re', async () => {
    const kitsuMod = await import('@/lib/media/kitsu');
    vi.spyOn(kitsuMod, 'getKitsuSeasonEpisodes').mockResolvedValue(null);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            Media: {
              id: 100240,
              idMal: 36511,
              isAdult: false,
              episodes: 12,
              duration: 24,
              title: { romaji: 'Tokyo Ghoul:re', english: 'Tokyo Ghoul:re', native: '東京喰種:re' },
              coverImage: { extraLarge: null, large: 'https://cover.test/re.jpg', color: '#111111' },
              bannerImage: null,
              streamingEpisodes: [{ title: 'Episode 1 - Tragedy', thumbnail: 'https://cr.test/s1-ep1.jpg', url: 'https://crunchyroll.com/1' }],
              relations: { edges: [{ relationType: 'PREQUEL', node: { id: 20850, type: 'ANIME', title: { romaji: 'Tokyo Ghoul √A' } } }] },
            },
          },
        }),
        { status: 200 },
      ),
    );
    const series = await animeStreamingProvider.getSeries('100240');
    expect(series?.episodes[0]?.title).toBe('Episodio 1');
    expect(series?.episodes[0]?.thumbnail).not.toBe('https://cr.test/s1-ep1.jpg');
    fetchSpy.mockRestore();
  });

  it('usa el formato MOVIE/OVA para priorizar películas como Jujutsu Kaisen 0 y Overlord sobre la serie TV', async () => {
    const { parseSeasonInfo, matchBestSlug } = await import('@/lib/media/providers/stream-resolver');

    expect(parseSeasonInfo('JUJUTSU KAISEN 0', 'Jujutsu Kaisen 0', 'MOVIE').isMovieOrOva).toBe(true);
    expect(parseSeasonInfo('OVERLORD: The Sacred Kingdom', 'Overlord: Sei Oukoku-hen', 'MOVIE').isMovieOrOva).toBe(true);
    expect(parseSeasonInfo('Jujutsu Kaisen', 'Jujutsu Kaisen', 'TV').isMovieOrOva).toBe(false);

    expect(
      matchBestSlug(
        ['jujutsu-kaisen', 'jujutsu-kaisen-0-movie', 'jujutsu-kaisen-2nd-season'],
        'JUJUTSU KAISEN 0',
        'Jujutsu Kaisen 0',
        'MOVIE',
      ),
    ).toBe('jujutsu-kaisen-0-movie');

    expect(
      matchBestSlug(
        ['kaguya-sama-wa-kokurasetai', 'kaguya-sama-wa-kokurasetai-first-kiss-wa-owaranai-movie'],
        'Kaguya-sama: Love is War -The First Kiss That Never Ends-',
        'Kaguya-sama wa Kokurasetai: First Kiss wa Owaranai',
        'MOVIE',
      ),
    ).toBe('kaguya-sama-wa-kokurasetai-first-kiss-wa-owaranai-movie');

    // A regular TV entry must still reject movie slugs
    expect(
      matchBestSlug(
        ['overlord-movie-1-fushisha-no-ou', 'overlord'],
        'Overlord',
        'Overlord',
        'TV',
      ),
    ).toBe('overlord');

    // Movie entry (JJK 0 prequel) discards leaked TV Season 1 streamingEpisodes ("Ryomen Sukuna")
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            Media: {
              id: 131573,
              idMal: 48561,
              format: 'MOVIE',
              isAdult: false,
              episodes: 1,
              duration: 105,
              title: { romaji: 'Jujutsu Kaisen 0', english: 'JUJUTSU KAISEN 0', native: '呪術廻戦 0' },
              coverImage: { extraLarge: null, large: 'https://cover.test/jjk0.jpg', color: '#111111' },
              bannerImage: 'https://banner.test/jjk0.jpg',
              streamingEpisodes: [{ title: 'Episode 1 - Ryomen Sukuna', thumbnail: 'https://cr.test/jjk-s1.jpg', url: 'https://crunchyroll.com/1' }],
              relations: { edges: [{ relationType: 'SEQUEL', node: { id: 113415, type: 'ANIME', title: { romaji: 'Jujutsu Kaisen' } } }] },
            },
          },
        }),
        { status: 200 },
      ),
    );
    const jjk0Series = await animeStreamingProvider.getSeries('131573');
    expect(jjk0Series?.format).toBe('MOVIE');
    expect(jjk0Series?.episodes[0]?.title).toBe('Episodio 1');
    expect(jjk0Series?.episodes[0]?.thumbnail).toBe('https://banner.test/jjk0.jpg');
    fetchSpy.mockRestore();
  });

  it('extractMP4Upload extrae <video src="...video.mp4"> sin confundir m4.css?15 por ".mp4upload"', async () => {
    const resolverMod = (await import('@/lib/media/providers/stream-resolver')) as Record<string, unknown>;
    const extractMP4Upload = resolverMod.extractMP4Upload as (url: string) => Promise<string | null>;
    expect(typeof extractMP4Upload).toBe('function');

    const vjs10Html = `<!DOCTYPE html><html><head>
      <link rel="stylesheet" href="https://www.mp4upload.com/player/vjs10/m4.css?15">
      <script type="module" src="https://www.mp4upload.com/player/vjs10/player.js?4"></script>
    </head><body>
      <video src="https://a1.mp4upload.com:183/d/abc123/video.mp4" preload="metadata"></video>
    </body></html>`;

    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(vjs10Html, { status: 200 }));
    expect(await extractMP4Upload('https://www.mp4upload.com/embed-tmpwu8nvan2t.html')).toBe(
      'https://a1.mp4upload.com:183/d/abc123/video.mp4',
    );
    spy.mockRestore();

    const brokenHtml = `<!DOCTYPE html><html><head>
      <link rel="stylesheet" href="https://www.mp4upload.com/player/vjs10/m4.css?15">
    </head><body>File was deleted</body></html>`;
    const spy2 = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(brokenHtml, { status: 200 }));
    expect(await extractMP4Upload('https://www.mp4upload.com/embed-deleted.html')).toBeNull();
    spy2.mockRestore();
  });
});

describe('reparto entre Workers', () => {
  it('reparte de forma estable entre los Workers configurados', async () => {
    const { proxyBaseFor } = await import('@/lib/media/providers/stream/http');
    const a = 'https://a.workers.dev/api/stream/proxy';
    const b = 'https://b.workers.dev/api/stream/proxy';
    expect(proxyBaseFor('https://cdn.example/one.m3u8', [a])).toBe(a);
    const urls = Array.from({ length: 20 }, (_, i) => `https://cdn.example/ep-${i}.m3u8`);
    const picked = new Set(urls.map((url) => proxyBaseFor(url, [a, b])));
    expect([...picked].sort()).toEqual([a, b].sort());
    for (const url of urls) expect(proxyBaseFor(url, [a, b])).toBe(proxyBaseFor(url, [a, b]));
  });
});

describe('createPlaybackGrant guards & hybrid resolver', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    globalThis.fetch = originalFetch;
  });

  it('permite que el resolver JSON esté en Azure pero rechaza que el grant envíe video a Azure', async () => {
    vi.stubEnv('STREAM_RESOLVER_URL', 'https://resolver-test.azurewebsites.net/api/stream/resolve');
    vi.stubEnv('AZURE_MEDIA_ORIGIN', 'https://video-backend.example');
    vi.spyOn(animeStreamingProvider, 'getSeries').mockResolvedValue({
      id: '999997', title: 'Test Anime', titleRomaji: 'Test Anime', titleJp: 'テスト', description: 'desc', banner: null, cover: null,
      color: '#a597ff', provider: 'anime-streaming', license: { name: 'Test', url: '', attribution: '' }, anilistId: 999997,
      malId: null, demo: false, episodes: [{ id: '1', number: 1, title: 'Episodio 1', synopsis: '', thumbnail: null,
        asset: { id: 'a1', kind: 'hls', src: '', subtitles: [], markers: [], duration: 1440 } }],
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      asset: { id: 'resolved', kind: 'mp4', src: 'https://video-backend.example/api/stream/proxy?url=https%3A%2F%2Fsource.example%2Fa.mp4', subtitles: [], markers: [], duration: 10 },
    }), { status: 200 }));

    const result = await createPlaybackGrant('999997', '1', null, 'sub');
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('resolver-test.azurewebsites.net');
    expect(result).toEqual({ ok: false, entitlement: { allowed: false, reason: 'not-licensed' }, status: 404 });
  });

  it('returns 404 unknown-episode instead of throwing TypeError on missing episodeId', async () => {
    vi.spyOn(animeStreamingProvider, 'getSeries').mockResolvedValue({
      id: '999998',
      title: 'Test Anime',
      titleRomaji: 'Test Anime',
      titleJp: 'テスト',
      description: 'desc',
      banner: null,
      cover: null,
      color: '#a597ff',
      provider: 'anime-streaming',
      license: { name: 'Test', url: '', attribution: '' },
      anilistId: 999998,
      malId: null,
      demo: false,
      episodes: [
        {
          id: '1',
          number: 1,
          title: 'Episodio 1',
          synopsis: '',
          thumbnail: null,
          asset: { id: 'a1', kind: 'hls', src: '', subtitles: [], markers: [], duration: 1440 },
        },
      ],
    });

    const res = await createPlaybackGrant('999998', '999', null);
    expect(res).toEqual({
      ok: false,
      entitlement: { allowed: false, reason: 'unknown-episode' },
      status: 404,
    });
  });

  it('respects VPS resolver notFound: true without throwing or double-scraping', async () => {
    vi.spyOn(animeStreamingProvider, 'getSeries').mockResolvedValue({
      id: '999999',
      title: 'Test Anime',
      titleRomaji: 'Test Anime',
      titleJp: 'テスト',
      description: 'desc',
      banner: null,
      cover: null,
      color: '#a597ff',
      provider: 'anime-streaming',
      license: { name: 'Test', url: '', attribution: '' },
      anilistId: 999999,
      malId: null,
      demo: false,
      episodes: [
        {
          id: '1',
          number: 1,
          title: 'Episodio 1',
          synopsis: '',
          thumbnail: null,
          asset: { id: 'a1', kind: 'hls', src: '', subtitles: [], markers: [], duration: 1440 },
        },
      ],
    });

    const resolverModule = await import('@/lib/media/providers/stream-resolver');
    const localSpy = vi.spyOn(resolverModule, 'resolvePlayableStream');
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ notFound: true }), { status: 200 }),
    ) as typeof fetch;

    const res = await createPlaybackGrant('999999', '1', null, 'sub');
    expect(res).toEqual({
      ok: false,
      entitlement: { allowed: false, reason: 'not-licensed' },
      status: 404,
    });
    expect(localSpy).not.toHaveBeenCalled();
  });
});

describe('entrega directa opt-in por proveedor', () => {
  it.each([
    ['zilla-hls', 'https://player.zilla-networks.com/m3u8/a1'],
    ['jkanime-hls', 'https://jkanime.net/a1.m3u8'],
    ['okru', 'https://cdn.ok.ru/video.mp4'],
    ['mp4upload', 'https://a1.mp4upload.com/video.mp4'],
    ['yourupload', 'https://cdn.yourupload.com/video.mp4'],
  ] as const)('mantiene %s en el Worker cuando el flag está vacío', async (provider, targetUrl) => {
    const { getClientMediaUrl } = await import('@/lib/media/providers/stream-resolver');
    const result = getClientMediaUrl({ provider, targetUrl, referer: 'https://ref.example/' }, '');
    expect(result).toContain('/api/stream/proxy');
    expect(result).toContain(encodeURIComponent(targetUrl));
  });

  it('envía la ruta /m3u8/ de Zilla al reescritor de playlists HLS', async () => {
    const { getClientMediaUrl } = await import('@/lib/media/providers/stream-resolver');
    const result = getClientMediaUrl({
      provider: 'zilla-hls',
      targetUrl: 'https://player.zilla-networks.com/m3u8/a1',
      referer: 'https://player.zilla-networks.com/play/a1',
    }, '');

    expect(result).toContain('/stream.m3u8?url=');
  });

  it('solo saca del proxy al proveedor expresamente habilitado', async () => {
    const { getClientMediaUrl } = await import('@/lib/media/providers/stream-resolver');
    expect(getClientMediaUrl({ provider: 'mp4upload', targetUrl: 'https://a.mp4upload.com/v.mp4' }, 'mp4upload')).toBe('https://a.mp4upload.com/v.mp4');
    expect(getClientMediaUrl({ provider: 'yourupload', targetUrl: 'https://cdn.yourupload.com/v.mp4' }, 'mp4upload')).toContain('/api/stream/proxy');
    expect(getClientMediaUrl({ provider: 'jkanime-hls', targetUrl: 'https://mcloud.to/video.m3u8' }, 'jkanime-hls')).toBe('https://mcloud.to/video.m3u8');
  });

  it('no permite que un flag convierta un host arbitrario en URL directa', async () => {
    const { getClientMediaUrl } = await import('@/lib/media/providers/stream-resolver');
    expect(getClientMediaUrl({ provider: 'mp4upload', targetUrl: 'https://attacker.example/v.mp4' }, 'mp4upload')).toContain('/api/stream/proxy');
  });
});

describe('reglas de audio, prioridad MP4/HLS y AnimeHeaven', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('AnimeAV1 devuelve null si se pide castellano (no mezcla latino) y AnimeHeaven está apagado por defecto', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const { resolveFromAnimeAV1 } = await import('@/lib/media/providers/stream/providers/animeav1');
    const { resolveFromAnimeHeaven } = await import('@/lib/media/providers/stream/providers/animeheaven');
    const { resolveFromAnikoto } = await import('@/lib/media/providers/stream/providers/anikoto');

    expect(await resolveFromAnimeAV1('Chainsaw Man', 1, 'castellano')).toBeNull();
    expect(await resolveFromAnimeHeaven('Code Geass', 1)).toBeNull();
    expect(await resolveFromAnikoto('Chainsaw Man', 1, 'latino')).toBeNull();
    expect(await resolveFromAnikoto('Chainsaw Man', 1, 'castellano')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('providerSubtitleLang clasifica árabe, alemán e italiano correctamente (no como inglés)', async () => {
    const { providerSubtitleLang } = await import('@/lib/media/subtitle-languages');
    expect(providerSubtitleLang('Spanish (- Espanol)')).toBe('es');
    expect(providerSubtitleLang('Arabic')).toBe('ar');
    expect(providerSubtitleLang('German')).toBe('de');
    expect(providerSubtitleLang('Italian')).toBe('it');
    expect(providerSubtitleLang('Portuguese')).toBe('pt');
  });

  it('createPlaybackGrant arranca en HLS para sub/ingles y en MP4 Directo para latino, manteniendo ambas opciones', async () => {
    vi.spyOn(animeStreamingProvider, 'getSeries').mockResolvedValue({
      id: '999996',
      title: 'Test Priority',
      titleRomaji: 'Test Priority',
      titleJp: 'テスト',
      description: 'desc',
      banner: null,
      cover: null,
      color: '#a597ff',
      provider: 'anime-streaming',
      license: { name: 'Test', url: '', attribution: '' },
      anilistId: 999996,
      malId: 44511,
      demo: false,
      episodes: [
        {
          id: '1',
          number: 1,
          title: 'Episodio 1',
          synopsis: '',
          thumbnail: null,
          asset: { id: 'a1', kind: 'hls', src: '', subtitles: [], markers: [], duration: 1440 },
        },
      ],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('master.m3u8')) {
        return new Response('#EXTM3U\n#EXTINF:10.0,\nhttps://api.aniflow.cc/seg.ts\n', { status: 200 });
      }
      if (url.includes('seg.ts') || url.includes('video.mp4')) {
        return new Response(new Uint8Array([0x00]), { status: 206, headers: { 'Content-Type': 'video/mp4' } });
      }
      if (!url.includes('/api/stream/resolve')) return new Response('', { status: 404 });
      const parsed = new URL(url);
      const server = parsed.searchParams.get('server');
      const audio = parsed.searchParams.get('audio');
      if (server === 'clean') {
        return new Response(JSON.stringify({
          serverName: 'HD (1080p)',
          serverType: 'clean',
          audioLanguage: audio === 'latino' ? 'es-419' : 'ja',
          quality: '1080p',
          asset: {
            id: `mp4-${audio}`,
            kind: 'mp4',
            src: 'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=https%3A%2F%2Fa1.mp4upload.com%2Fvideo.mp4',
            subtitles: [],
            markers: [],
            duration: 1440,
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        serverName: 'AniFlow Buzz',
        serverType: 'fast',
        audioLanguage: audio === 'ingles' ? 'en' : 'ja',
        quality: '1080p',
        qualityVerified: true,
        asset: {
          id: `hls-${audio}`,
          kind: 'hls',
          src: 'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy/stream.m3u8?url=https%3A%2F%2Fapi.aniflow.cc%2Fmaster.m3u8',
          subtitles: [{ label: 'Spanish', lang: 'es', src: '/api/subtitles?url=es.vtt', default: true }],
          markers: [],
          duration: 1440,
        },
      }), { status: 200 });
    });

    const subGrant = await createPlaybackGrant('999996', '1', null, 'sub');
    expect(subGrant.ok).toBe(true);
    if (subGrant.ok) {
      expect(subGrant.grant.currentServer).toBe('fast');
      expect(subGrant.grant.asset.kind).toBe('hls');
      expect(subGrant.grant.availableServers?.map((s) => s.id)).toEqual(['fast', 'clean']);
    }

    const latGrant = await createPlaybackGrant('999996', '1', null, 'latino');
    expect(latGrant.ok).toBe(true);
    if (latGrant.ok) {
      expect(latGrant.grant.currentServer).toBe('clean');
      expect(latGrant.grant.asset.kind).toBe('mp4');
      expect(latGrant.grant.availableServers?.map((s) => s.id)).toEqual(['clean', 'fast']);
    }
  });

  it('en sub japonés, si HLS (AniFlow/AniDap) no trae subtítulos en español, prefiere MP4 en español por defecto', async () => {
    vi.spyOn(animeStreamingProvider, 'getSeries').mockResolvedValue({
      id: '999995',
      title: 'Test NoEsSubs',
      titleRomaji: 'Test NoEsSubs',
      titleJp: 'テスト',
      description: 'desc',
      banner: null,
      cover: null,
      color: '#a597ff',
      provider: 'anime-streaming',
      license: { name: 'Test', url: '', attribution: '' },
      anilistId: 999995,
      malId: null,
      demo: false,
      episodes: [
        {
          id: '1',
          number: 1,
          title: 'Episodio 1',
          synopsis: '',
          thumbnail: null,
          asset: { id: 'a1', kind: 'hls', src: '', subtitles: [], markers: [], duration: 1440 },
        },
      ],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('master.m3u8')) {
        return new Response('#EXTM3U\n#EXTINF:10.0,\nhttps://api.aniflow.cc/seg.ts\n', { status: 200 });
      }
      if (url.includes('seg.ts') || url.includes('video.mp4')) {
        return new Response(new Uint8Array([0x00]), { status: 206, headers: { 'Content-Type': 'video/mp4' } });
      }
      if (!url.includes('/api/stream/resolve')) return new Response('', { status: 404 });
      const server = new URL(url).searchParams.get('server');
      if (server === 'clean') {
        return new Response(JSON.stringify({
          serverName: 'HD (1080p)',
          serverType: 'clean',
          audioLanguage: 'ja',
          quality: '1080p',
          asset: {
            id: 'mp4-sub-es',
            kind: 'mp4',
            src: 'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=https%3A%2F%2Fa1.mp4upload.com%2Fvideo.mp4',
            subtitles: [],
            markers: [],
            duration: 1440,
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        serverName: 'AniFlow Buzz (Sub)',
        serverType: 'fast',
        audioLanguage: 'ja',
        quality: '1080p',
        qualityVerified: true,
        asset: {
          id: 'hls-only-en',
          kind: 'hls',
          src: 'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy/stream.m3u8?url=https%3A%2F%2Fapi.aniflow.cc%2Fmaster.m3u8',
          subtitles: [{ label: 'English', lang: 'en', src: '/api/subtitles?url=en.vtt', default: true }],
          markers: [],
          duration: 1440,
        },
      }), { status: 200 });
    });

    const grant = await createPlaybackGrant('999995', '1', null, 'sub');
    expect(grant.ok).toBe(true);
    if (grant.ok) {
      expect(grant.grant.currentServer).toBe('clean');
      expect(grant.grant.asset.kind).toBe('mp4');
      expect(grant.grant.availableServers?.map((s) => s.id)).toEqual(['clean', 'fast']);
    }
  });
});
