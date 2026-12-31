import { describe, expect, it } from "vitest";
import { hasChapterGaps, mergeChapterCatalogs } from "@/lib/manga/providers";
import type { MangaChapter } from "@/lib/manga/catalog";
import {
  decodeManhwaWebChapterId,
  encodeManhwaWebChapterId,
  mapManhwaWebPages,
  parseManhwaWebChapters,
} from "@/lib/manga/providers/manhwaweb";
import { pickBestMangaMatch } from "@/lib/manga/providers/title-match";
import {
  decodeWeebCentralChapterId,
  parseWeebCentralChapters,
  parseWeebCentralPages,
  parseWeebCentralSearchResults,
} from "@/lib/manga/providers/weebcentral";

function makeChapter(number: string, language: string, id = `ch-${number}-${language}`): MangaChapter {
  const n = Number.parseFloat(number);
  return {
    id,
    seriesKey: "anilist:159441",
    editionId: `ed-${language}`,
    number,
    sortKey: n,
    kind: "regular",
    title: null,
    volumeId: null,
    language,
    pageCount: 20,
    releasedAt: null,
  };
}

describe("Manga multi-idioma y respaldo de manhwas", () => {
  it("ManhwaWeb codifica slugs sin barras, deduplica versiones y proxea imágenes con Referer", () => {
    const id = encodeManhwaWebChapterId("https://manhwaweb.com/leer/comic-un-gachita_1693932224199-1_01");
    expect(id).toBe("mw~comic-un-gachita_1693932224199-1_01");
    expect(decodeManhwaWebChapterId(id!)).toBe("comic-un-gachita_1693932224199-1_01");
    expect(decodeManhwaWebChapterId("mw~../etc/passwd")).toBeNull();

    const parsed = parseManhwaWebChapters(
      [
        { chapter: 2, link: "https://manhwaweb.com/leer/pick-2_01", create: 100 },
        { chapter: 1, link: "https://manhwaweb.com/leer/pick-1_01", create: 50 },
        { chapter: 1, link: "https://manhwaweb.com/leer/pick-1_02", create: 90 },
      ],
      "anilist:159441",
    );
    expect(parsed.map((c) => `${c.number}:${c.id}:${c.language}`)).toEqual([
      "1:mw~pick-1_02:es",
      "2:mw~pick-2_01:es",
    ]);

    const pages = mapManhwaWebPages([
      "https://img1mw.xyz/manhwas/pick/1.webp",
      "https://img1mw.xyz/manhwas/pick/1.webp",
      "notaurl",
    ]);
    expect(pages).toHaveLength(1);
    expect(pages[0].src).toContain("referer=https%3A%2F%2Fmanhwaweb.com%2F");
  });

  it("WeebCentral parsea búsqueda, capítulos wc~ y páginas sin sprites estáticos", () => {
    const searchHtml = `<article><a href="https://weebcentral.com/series/01J76XYGY7FDV857J4HJAZ131K/Pick-Me-Up-Infinite-Gacha"><img alt="Pick Me Up, Infinite Gacha cover"></a></article>`;
    expect(parseWeebCentralSearchResults(searchHtml)).toEqual([
      { id: "01J76XYGY7FDV857J4HJAZ131K", slug: "Pick-Me-Up-Infinite-Gacha", title: "Pick Me Up, Infinite Gacha" },
    ]);

    const chapHtml = `
      <a href="/chapters/01BBB"><span class="">Chapter 2</span></a>
      <a href="/chapters/01AAA"><span class="">Chapter 1</span></a>
    `;
    const chaps = parseWeebCentralChapters(chapHtml, "anilist:159441");
    expect(chaps.map((c) => `${c.number}:${c.id}:${c.language}`)).toEqual(["1:wc~01AAA:en", "2:wc~01BBB:en"]);
    expect(decodeWeebCentralChapterId("wc~01AAA")).toBe("01AAA");
    expect(decodeWeebCentralChapterId("wc~bad/id")).toBeNull();

    const pageHtml = `
      <img src="https://weebcentral.com/static/images/logo.svg" />
      <img src="https://scans.lastation.us/manga/Pick-Me-Up/0001-001.png" />
    `;
    const pages = parseWeebCentralPages(pageHtml);
    expect(pages.map((p) => p.src)).toEqual(["https://scans.lastation.us/manga/Pick-Me-Up/0001-001.png"]);
  });

  it("pickBestMangaMatch evita confundir Pick Me Up con DanMachi", () => {
    const match = pickBestMangaMatch(
      [
        { id: "danmachi", titles: ["Is It Wrong to Try to Pick Up Girls in a Dungeon?"] },
        { id: "pick", titles: ["Pick Me Up, Infinite Gacha"] },
      ],
      ["pick me up", "pick me up infinite gacha"],
    );
    expect(match?.id).toBe("pick");
  });

  it("mergeChapterCatalogs prioriza español sobre inglés para el mismo capítulo y detecta huecos", () => {
    const mdx = [makeChapter("232", "en", "mdx-232"), makeChapter("233", "en", "mdx-233")];
    const mw = [makeChapter("1", "es", "mw-1"), makeChapter("232", "es", "mw-232")];
    const wc = [makeChapter("1", "en", "wc-1"), makeChapter("2", "en", "wc-2"), makeChapter("234", "en", "wc-234")];

    const step1 = mergeChapterCatalogs(mdx, mw);
    const step2 = mergeChapterCatalogs(step1, wc);
    expect(step2.map((c) => `${c.number}:${c.language}:${c.id}`)).toEqual([
      "1:es:mw-1",
      "2:en:wc-2",
      "232:es:mw-232",
      "233:en:mdx-233",
      "234:en:wc-234",
    ]);

    expect(hasChapterGaps([])).toBe(true);
    expect(hasChapterGaps([makeChapter("2", "es")])).toBe(true);
    expect(hasChapterGaps([makeChapter("1", "es"), makeChapter("20", "es")])).toBe(true);
    expect(hasChapterGaps([makeChapter("1", "es"), makeChapter("2", "es"), makeChapter("3", "es"), makeChapter("4", "es"), makeChapter("5", "es")])).toBe(false);
  });
});
