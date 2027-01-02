import { describe, expect, it } from 'vitest';
import {
  chooseClipWindow,
  chooseStreamOffset,
  isCleanHeroStreamSource,
  normalizeHeroFranchise,
  pickHlsSegments,
  selectTopHeroMedia,
} from '../../scripts/build-hero-clips.mjs';

describe('build-hero-clips helpers', () => {
  it('deduplica franquicias repetidas manteniendo hasta 6 títulos con banner', () => {
    const trending = [
      { id: 1, title: { english: 'Black Clover' }, bannerImage: 'https://img/1.jpg' },
      { id: 2, title: { english: 'Black Clover Season 2' }, bannerImage: 'https://img/2.jpg' },
      { id: 3, title: { english: 'DAN DA DAN' }, bannerImage: null },
      { id: 4, title: { english: 'Fool Night' }, bannerImage: 'https://img/4.jpg' },
    ];
    const season = [
      { id: 4, title: { english: 'Fool Night' }, bannerImage: 'https://img/4.jpg' },
      { id: 5, title: { english: 'Overgeared' }, bannerImage: 'https://img/5.jpg' },
      { id: 6, title: { english: 'One Piece' }, bannerImage: 'https://img/6.jpg' },
      { id: 7, title: { english: 'Devils Crest' }, bannerImage: 'https://img/7.jpg' },
      { id: 8, title: { english: 'Witch Hat Atelier' }, bannerImage: 'https://img/8.jpg' },
      { id: 9, title: { english: 'Extra' }, bannerImage: 'https://img/9.jpg' },
    ];

    const picked = selectTopHeroMedia(trending, season, 6);
    expect(picked.map((x: { id: number }) => x.id)).toEqual([1, 4, 5, 6, 7, 8]);
    expect(normalizeHeroFranchise('Black Clover 2nd Season')).toBe('black clover');
  });

  it('calcula ventanas de 15s dentro de la duración del tráiler', () => {
    expect(chooseClipWindow(90)).toEqual({ start: 10, duration: 15 });
    expect(chooseClipWindow(28)).toEqual({ start: 6, duration: 15 });
    expect(chooseClipWindow(14)).toEqual({ start: 2, duration: 12 });
  });

  it('acepta solo streams limpios sin subtítulos quemados y salta el opening con AniSkip', () => {
    expect(isCleanHeroStreamSource({
      serverName: 'MegaPlay Sub (Multi)',
      asset: { src: 'https://orunei-stream.orunei2.workers.dev/api/stream/proxy/stream.m3u8?url=x' },
    })).toBe(true);
    expect(isCleanHeroStreamSource({
      serverName: 'AnimeAV1 HLS',
      asset: { src: 'https://orunei-stream.orunei2.workers.dev/api/stream/proxy/stream.m3u8?url=x' },
    })).toBe(false);

    expect(chooseStreamOffset({
      asset: { markers: [{ kind: 'intro', start: 28.78, end: 118.78 }] },
    })).toBe(131);
    expect(chooseStreamOffset({ asset: { markers: [] } })).toBe(140);
  });

  it('selecciona solo los segmentos HLS posteriores al offset incluso con extensiones disfrazadas', () => {
    const m3u8 = `#EXTM3U
#EXTINF:10.0,
https://worker/proxy?url=seg1.txt
#EXTINF:10.0,
https://worker/proxy?url=seg2.png
#EXTINF:10.0,
https://worker/proxy?url=seg3.webp
#EXTINF:10.0,
https://worker/proxy?url=seg4.ico
`;
    expect(pickHlsSegments(m3u8, 'https://worker/master.m3u8', 15, 18)).toEqual([
      'https://worker/proxy?url=seg2.png',
      'https://worker/proxy?url=seg3.webp',
    ]);
    expect(pickHlsSegments('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\n', 'https://w/m.m3u8', 10)).toBeNull();
  });
});
