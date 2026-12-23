import { describe, expect, it } from 'vitest';
import { resolveFromAniFlow } from '@/lib/media/providers/stream/providers/aniflow';

/**
 * Prueba en vivo de AniFlow (red real, API de terceros).
 * Se salta salvo KAZE_ANIFLOW_LIVE=1.
 */
const live = process.env.KAZE_ANIFLOW_LIVE === '1';

describe.runIf(live)('aniflow live', () => {
  it('resuelve Jujutsu Kaisen 1 en japonés con HLS 1080p y subtítulos en español', async () => {
    const resolved = await resolveFromAniFlow(113415, 1, 'sub');
    console.log('ANIFLOW', JSON.stringify({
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
    const resolved = await resolveFromAniFlow(113415, 1, 'ingles');
    console.log('ANIFLOW-EN', JSON.stringify({ serverName: resolved?.serverName, audio: resolved?.audioLanguage, subs: resolved?.asset.subtitles.map((s) => s.lang) }));
    expect(resolved?.audioLanguage).toBe('en');
  }, 120000);
});
