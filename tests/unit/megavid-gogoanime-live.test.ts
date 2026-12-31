import { describe, expect, it } from 'vitest';
import { withDirectPlayback } from '@/lib/media/direct-playback';
import { resolveFromGogoAnime } from '@/lib/media/providers/stream/providers/gogoanime';
import { resolveFromMegaVid } from '@/lib/media/providers/stream/providers/megavid';

/**
 * Pruebas en vivo de MegaVid y GogoAnime (red real).
 * Se saltan salvo KAZE_MEGAVID_LIVE=1.
 */
const live = process.env.KAZE_MEGAVID_LIVE === '1';

describe.runIf(live)('megavid & gogoanime live', () => {
  it('MegaVid resuelve Dandadan 1 en inglés con HLS y subtítulos en español', async () => {
    const resolved = await resolveFromMegaVid(57334, 1, 'ingles', 'fast');
    expect(resolved).not.toBeNull();
    expect(resolved?.asset.kind).toBe('hls');
    expect(resolved?.audioLanguage).toBe('en');
    expect(resolved?.qualityVerified).toBe(true);
    expect(resolved?.asset.subtitles.some((s) => s.lang === 'es')).toBe(true);
  }, 30000);

  it('MegaVid resuelve Slime S4 ep22 en sub clean (MP4 R2 directo)', async () => {
    const resolved = await resolveFromMegaVid(59970, 22, 'sub', 'clean');
    expect(resolved).not.toBeNull();
    expect(resolved?.asset.kind).toBe('mp4');
    expect(withDirectPlayback(resolved!.asset).direct).toContain('cdn.anihoshi.tv');
  }, 30000);

  it('GogoAnime resuelve Frieren ep1 en japonés e inglés HLS (MegaPlay) y MP4 clean (AniHoshi)', async () => {
    const [subHls, dubHls, subClean] = await Promise.all([
      resolveFromGogoAnime('Frieren', 1, 'sub', 'Sousou no Frieren', 'fast'),
      resolveFromGogoAnime('Frieren', 1, 'ingles', 'Sousou no Frieren', 'fast'),
      resolveFromGogoAnime('Frieren', 1, 'sub', 'Sousou no Frieren', 'clean'),
    ]);
    expect(subHls?.asset.kind).toBe('hls');
    expect(subHls?.qualityVerified).toBe(true);
    expect(dubHls?.asset.kind).toBe('hls');
    expect(dubHls?.audioLanguage).toBe('en');
    expect(subClean?.asset.kind).toBe('mp4');
  }, 45000);
});
