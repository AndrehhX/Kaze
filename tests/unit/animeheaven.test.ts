import { describe, expect, it } from 'vitest';
import { HEAVEN_PLACEHOLDER_KEY, extractHeavenSource } from '@/lib/media/providers/stream/providers/animeheaven';

const EPISODE_KEY = '79c81032b105ffee6ab8f4fd9f88c5ce';

// Forma real del gate de AnimeHeaven (recortada): primero van los avisos comentados
// con el placeholder fijo y después los <source> reales con la clave del episodio.
const GATE_HTML = `
<script>
window.addEventListener('beforeunload', unl);
</script>
<!-- <video><source src='https://ct.animeheaven.me/video.mp4?${HEAVEN_PLACEHOLDER_KEY}&eed805517af9a226eed805517af9a226' type='video/mp4' onerror="xhr()"></video>  --><!-- <video id='vid' onloadeddata='unm2()' onkeydown='arrows2()' class='videodiv' controls autoplay playsinline crossOrigin='anonymous' onerror="xhr4()"><source src='https://ct.animeheaven.me/video.mp4?${EPISODE_KEY}&bot' type='video/mp4' onerror="xhr()"></video>  --><h1><div class='linetitle3 c'><a href='anime.php?5blly' class='c2 ac2'>Blue Exorcist</a> Episode 12</div></h1>
<video id='vid' onloadeddata='unm2()' onkeydown='arrows2()' class='videodiv' controls autoplay playsinline crossOrigin='anonymous' onerror="xhr4()">
<source src='https://cz.animeheaven.me/video.mp4?${EPISODE_KEY}&df1784298b1664ca9efd1732e254b6ca' type='video/mp4' onerror="xhr()" onstalled="xhr3()">
<source src='https://ct.animeheaven.me/video.mp4?${EPISODE_KEY}&df1784298b1664ca9efd1732e254b6ca&error' type='video/mp4' onerror="xhr()">
<source src='https://ck.animeheaven.me/video.mp4?${EPISODE_KEY}&df1784298b1664ca9efd1732e254b6ca&error2' type='video/mp4' onerror="xhr2()">
<source src='https://cz.animeheaven.me/video.mp4?${EPISODE_KEY}&df1784298b1664ca9efd1732e254b6ca' type='video/mp4'>
Your browser does not support HTML video.</video>
`;

describe('extractHeavenSource', () => {
  it('ignora los <source> comentados y devuelve el primero real del episodio', () => {
    const source = extractHeavenSource(GATE_HTML, EPISODE_KEY);
    expect(source).toBe(
      `https://cz.animeheaven.me/video.mp4?${EPISODE_KEY}&df1784298b1664ca9efd1732e254b6ca`,
    );
    expect(source).not.toContain('ct.animeheaven.me');
    expect(source).not.toContain(HEAVEN_PLACEHOLDER_KEY);
  });

  it('solo con el placeholder comentado no devuelve nada (nunca el aviso)', () => {
    const onlyNotice = `
<!-- <video><source src='https://ct.animeheaven.me/video.mp4?${HEAVEN_PLACEHOLDER_KEY}&eed805517af9a226eed805517af9a226' type='video/mp4'></video> -->
<p>Watch episode on AnimeHeaven.me</p>`;
    expect(extractHeavenSource(onlyNotice, EPISODE_KEY)).toBeNull();
  });

  it('descarta el placeholder aunque no esté comentado y desescapa &amp;', () => {
    const html = `
<video><source src='https://ct.animeheaven.me/video.mp4?${HEAVEN_PLACEHOLDER_KEY}' type='video/mp4'>
<source src='https://rx.animeheaven.me/video.mp4?${EPISODE_KEY}&amp;abc' type='video/mp4'></video>`;
    expect(extractHeavenSource(html, EPISODE_KEY)).toBe(`https://rx.animeheaven.me/video.mp4?${EPISODE_KEY}&abc`);
  });
});
