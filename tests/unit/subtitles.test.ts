import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  configuredSubtitleLangs,
  isSubtitleForLang,
  mergeSubtitleTracks,
  normalizeSubtitleTitle,
  parseSubtitleEndSeconds,
  scoreSpanishTrack,
  spanishTracksFrom,
  subtitleApiPath,
  tracksForLang,
} from '@/lib/media/subtitles';
import { orderServersForAudio, parseEpisodeAnchors, parseServerList } from '@/lib/media/providers/stream/providers/anikoto';

afterEach(() => vi.unstubAllEnvs());

describe('subtítulos en español', () => {
  const payload = {
    subtitles: [
      { lang: 'eng', url: 'https://subs5.strem.io/en/1', subtitleFileName: 'Naruto 01.srt' },
      { lang: 'spa', url: 'https://subs5.strem.io/es/1', subtitleFileName: 'Naruto Shippuuden 01-02.srt' },
      { lang: 'spa', url: 'https://subs5.strem.io/es/2', subtitleFileName: 'Naruto 01.srt' },
      { lang: 'spa', url: 'https://subs5.strem.io/es/2', subtitleFileName: 'Naruto 01 duplicado.srt' },
    ],
  };

  it('solo devuelve pistas en español, sin duplicados por URL', () => {
    const tracks = spanishTracksFrom(payload, { title: 'Naruto', episodeNumber: 1 });
    expect(tracks).toHaveLength(2);
    expect(tracks.every((track) => track.lang === 'spa')).toBe(true);
    expect(new Set(tracks.map((track) => track.url)).size).toBe(2);
  });

  it('penaliza secuelas etiquetadas con el show equivocado y premia el episodio', () => {
    const correct = scoreSpanishTrack({ subtitleFileName: 'Naruto 01.srt' }, { title: 'Naruto', episodeNumber: 1 });
    const wrong = scoreSpanishTrack({ subtitleFileName: 'Naruto Shippuuden 01-02.srt' }, { title: 'Naruto', episodeNumber: 1 });
    expect(correct).toBeGreaterThan(wrong);
    expect(spanishTracksFrom(payload, { title: 'Naruto', episodeNumber: 1 })[0].subtitleFileName).toBe('Naruto 01.srt');
  });

  it('lee el último timestamp de un SRT/VTT', () => {
    const srt = `1\n00:00:01,000 --> 00:00:03,500\nHola\n\n2\n00:01:20,500 --> 00:01:23,800\nAdiós`;
    expect(parseSubtitleEndSeconds(srt)).toBeCloseTo(83.8, 3);
    expect(parseSubtitleEndSeconds('')).toBe(0);
  });

  it('normaliza títulos y construye la ruta del conversor', () => {
    expect(normalizeSubtitleTitle('Shingeki no Kyojin: ¡El final!')).toBe('shingeki no kyojin el final');
    expect(subtitleApiPath('https://subs5.strem.io/es/1')).toBe('/api/subtitles?url=https%3A%2F%2Fsubs5.strem.io%2Fes%2F1');
  });

  it('solo pide los idiomas configurados que el vídeo no traiga ya', () => {
    vi.stubEnv('KAZE_SUBTITLE_LANGS', 'es,en,pt');
    expect(configuredSubtitleLangs(['en-US'])).toEqual(['es', 'pt']);
    vi.stubEnv('KAZE_SPANISH_SUBS_ENABLED', '0');
    expect(configuredSubtitleLangs([])).toEqual([]);
  });

  it('mapea cada idioma a su código ISO-639-2 de OpenSubtitles', () => {
    expect(isSubtitleForLang({ lang: 'spa', url: 'u' }, 'es')).toBe(true);
    expect(isSubtitleForLang({ lang: 'eng', url: 'u' }, 'en')).toBe(true);
    expect(isSubtitleForLang({ lang: 'eng', url: 'u' }, 'es')).toBe(false);
    expect(isSubtitleForLang({ lang: 'spa' }, 'es')).toBe(false);
    expect(tracksForLang(payload, 'en', { title: 'Naruto', episodeNumber: 1 })[0].lang).toBe('eng');
  });

  it('fusiona pistas dejando primero las de español y sin repetir URL', () => {
    const merged = mergeSubtitleTracks(
      [{ label: 'English', lang: 'en', src: '/en.vtt' }, { label: 'Español', lang: 'es', src: '/es.vtt' }],
      [{ label: 'Español (alt)', lang: 'es', src: '/es2.vtt' }],
    );
    expect(merged.map((track) => track.src)).toEqual(['/es2.vtt', '/es.vtt', '/en.vtt']);
  });

  it('busca IMDb sin sufijo Season X, pasa temporada real y consulta Wyzie en el Worker aunque falte malId', async () => {
    const { resolveSubtitleTracks } = await import('@/lib/media/subtitles');
    const seenUrls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : String((input as Request).url);
      seenUrls.push(url);
      if (url.includes('graphql.anilist.co')) {
        return new Response(JSON.stringify({
          data: { Media: { title: { english: 'Unique Multi Show Season 4', romaji: 'Unique Multi Show 4th Season', native: '' }, format: 'TV', externalLinks: [] } },
        }), { status: 200 });
      }
      if (url.includes('v3.sg.media-imdb.com/suggestion/x/unique%20multi%20show.json')) {
        return new Response(JSON.stringify({ d: [{ id: 'tt9991234', q: 'TV series' }] }), { status: 200 });
      }
      if (url.includes('opensubtitles-v3.strem.io/subtitles/series/tt9991234:4:22.json')) {
        return new Response(JSON.stringify({ subtitles: [] }), { status: 200 });
      }
      if (url.includes('/api/subtitles/search') && url.includes('imdbId=tt9991234') && url.includes('season=4') && url.includes('episode=22')) {
        return new Response(JSON.stringify({
          provider: 'wyzie',
          subtitles: [{ url: 'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy?url=sub1', lang: 'es', name: 'Spanish' }],
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    });

    const tracks = await resolveSubtitleTracks({ anilistId: 987654, malId: null, episodeNumber: 22, existingLangs: ['en'] });
    fetchSpy.mockRestore();

    expect(tracks).toHaveLength(1);
    expect(tracks[0].lang).toBe('es');
    expect(seenUrls.some((u) => u.includes('tt9991234:4:22.json'))).toBe(true);
    expect(seenUrls.some((u) => u.includes('/api/subtitles/search') && u.includes('season=4'))).toBe(true);
  });
});

describe('parseo de anikoto', () => {
  it('lee los anclajes de episodios con sus atributos', () => {
    const html = `<ul class="ep-range">
      <li><a href="https://anikototv.bz/watch/one-piece/1" data-num="1" data-ids="111" data-mal="21" data-timestamp="1700" data-slug="one-piece" data-sub="1" data-dub="1">1</a></li>
      <li><a href="/watch/one-piece/2" data-num="2" data-ids="222" data-sub="1" data-dub="0">2</a></li>
    </ul>`;
    const episodes = parseEpisodeAnchors(html);
    expect(episodes).toHaveLength(2);
    expect(episodes[0]).toMatchObject({ num: 1, ids: '111', mal: '21', hasSub: true, hasDub: true });
    expect(episodes[1]).toMatchObject({ num: 2, ids: '222', hasSub: true, hasDub: false });
  });

  it('separa servidores por tipo (sub/dub/dl)', () => {
    const html = `
      <div class="type" data-type="sub"><ul>
        <li data-link-id="abc" data-sv-id="1">Vidstream-2</li>
        <li data-link-id="def" data-sv-id="2">HD-2</li>
      </ul></div>
      <div class="type" data-type="dub"><ul>
        <li data-link-id="ghi" data-sv-id="3">Vidstream-2</li>
      </ul></div>
      <div class="type" data-type="dl"><ul>
        <li data-link-id="jkl" data-sv-id="4">Kiwi</li>
      </ul></div>`;
    const servers = parseServerList(html);
    expect(servers.map((server) => `${server.type}:${server.name}`)).toEqual(['sub:Vidstream-2', 'sub:HD-2', 'dub:Vidstream-2', 'dl:Kiwi']);
    expect(servers[0]).toMatchObject({ linkId: 'abc', svId: '1' });
  });

  it('prefiere softsub sobre hardsub sin perder el hardsub como respaldo', () => {
    const servers = [
      { linkId: '1', svId: '', name: 'HD-2', type: 'hsub' },
      { linkId: '2', svId: '', name: 'Vidstream', type: 'sub' },
      { linkId: '3', svId: '', name: 'Dub', type: 'dub' },
      { linkId: '4', svId: '', name: 'Dub hard', type: 'dsub' },
    ];
    expect(orderServersForAudio(servers, false).map((server) => server.name)).toEqual(['Vidstream', 'HD-2']);
    expect(orderServersForAudio(servers, true).map((server) => server.name)).toEqual(['Dub', 'Dub hard']);
  });
});
