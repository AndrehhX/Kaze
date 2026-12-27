import { describe, expect, it } from 'vitest';
import { resolveFromAniDap } from '@/lib/media/providers/stream/providers/anidap';

/**
 * Prueba en vivo de AniDap (red real, API de terceros).
 * Se salta salvo KAZE_ANIDAP_LIVE=1.
 */
const live = process.env.KAZE_ANIDAP_LIVE === '1';

describe.runIf(live)('anidap live', () => {
  it('resuelve Jujutsu Kaisen 1 en japonés con HLS y subtítulos en español', async () => {
    const resolved = await resolveFromAniDap(113415, 1, 'sub');
    console.log('ANIDAP', JSON.stringify({
      serverName: resolved?.serverName,
      quality: resolved?.quality,
      verified: resolved?.qualityVerified,
      subs: resolved?.asset.subtitles.map((s) => s.lang),
      markers: resolved?.asset.markers,
    }));
    expect(resolved?.asset.kind).toBe('hls');
    expect(resolved?.qualityVerified).toBe(true);
    expect(resolved?.asset.subtitles.some((s) => s.lang === 'es')).toBe(true);
  }, 120000);

  it('resuelve el doblaje inglés', async () => {
    const resolved = await resolveFromAniDap(113415, 1, 'ingles');
    console.log('ANIDAP-EN', JSON.stringify({
      serverName: resolved?.serverName,
      audio: resolved?.audioLanguage,
      subs: resolved?.asset.subtitles.map((s) => s.lang),
    }));
    expect(resolved?.audioLanguage).toBe('en');
  }, 120000);
});
