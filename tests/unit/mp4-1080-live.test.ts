import { describe, expect, it } from 'vitest';
import { resolvePlayableStream } from '@/lib/media/providers/stream-resolver';

/**
 * Prueba VIVA (toca la red de verdad) del criterio "MP4 1080p antes que HLS".
 *
 * Se salta por defecto para no depender de sitios de terceros en CI. Para lanzarla:
 *   $env:ORUNEI_MP4_1080_LIVE="1"; npx vitest run tests/unit/mp4-1080-live.test.ts
 *
 * Comprobado el 13/12/2026: AnimeAV1 sirve el episodio en un único MP4 1920x1080
 * (AV1 + AAC estéreo) alojado en mp4upload, así que el reproductor no necesita ni
 * proxy ni segmentos.
 */
const isLiveRun = process.env.ORUNEI_MP4_1080_LIVE === '1';

const CASES = [
  { name: 'Frieren sub (clean)', anilistId: 154587, malId: 52991, title: 'Sousou no Frieren', romaji: 'Sousou no Frieren', audio: 'sub' as const },
  { name: 'Frieren latino (clean)', anilistId: 154587, malId: 52991, title: 'Sousou no Frieren', romaji: 'Sousou no Frieren', audio: 'latino' as const },
  { name: 'Shingeki no Kyojin sub (clean)', anilistId: 16498, malId: 16498, title: 'Shingeki no Kyojin', romaji: 'Shingeki no Kyojin', audio: 'sub' as const },
  { name: 'Jujutsu Kaisen latino (clean)', anilistId: 113415, malId: 40748, title: 'Jujutsu Kaisen', romaji: 'Jujutsu Kaisen', audio: 'latino' as const },
];

describe('MP4 1080p en vivo', () => {
  it.skipIf(!isLiveRun)('el servidor "clean" entrega MP4 1080p cuando existe', async () => {
    const rows: Array<Record<string, string | number>> = [];

    for (const testCase of CASES) {
      const resolved = await resolvePlayableStream({
        anilistId: testCase.anilistId,
        malId: testCase.malId,
        title: testCase.title,
        titleRomaji: testCase.romaji,
        episodeNumber: 1,
        preferredAudio: testCase.audio,
        preferredServer: 'clean',
        codecPreference: 'av1',
        format: 'TV',
      });

      rows.push({
        caso: testCase.name,
        tipo: resolved?.asset.kind ?? 'sin fuente',
        calidad: resolved?.quality ?? '—',
        servidor: resolved?.serverName ?? '—',
        url: resolved?.asset.src ? new URL(resolved.asset.src).searchParams.get('url')?.slice(0, 60) ?? resolved.asset.src.slice(0, 60) : '—',
      });
    }

    console.table(rows);
    const frierenSub = rows[0];
    expect(frierenSub.tipo).toBe('mp4');
    expect(frierenSub.calidad).toBe('1080p');
  }, 180_000);
});
