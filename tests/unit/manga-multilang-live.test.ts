import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  cacheLife: () => {},
  cacheTag: () => {},
}));

import { anilistMangaProvider, weebCentralProvider } from "@/lib/manga/providers";

const LIVE = process.env.KAZE_MANGA_LIVE === "1";

describe.skipIf(!LIVE)("Manga multi-idioma en vivo (Pick Me Up + Kaoru Hana)", () => {
  it("Pick Me Up (159441) cubre desde el cap. 1 en español (ManhwaWeb) y también en inglés (WeebCentral)", async () => {
    const chaps = await anilistMangaProvider.listChapters("anilist:159441");
    expect(chaps.length).toBeGreaterThanOrEqual(200);
    expect(chaps[0].number).toBe("1");
    expect(chaps[0].language).toBe("es");

    const pages = await anilistMangaProvider.getPages(chaps[0].id);
    expect(pages.length).toBeGreaterThan(20);

    const wc = await weebCentralProvider.listChapters("anilist:159441", { language: "en" });
    expect(wc.length).toBeGreaterThanOrEqual(200);
    expect(wc[0].number).toBe("1");
    expect(wc[0].language).toBe("en");
  }, 25000);

  it("Kaoru Hana (140475) cubre desde el cap. 1 en español sin huecos iniciales y carga páginas", async () => {
    const chaps = await anilistMangaProvider.listChapters("anilist:140475");
    expect(chaps.length).toBeGreaterThanOrEqual(190);
    expect(chaps[0].number).toBe("1");
    expect(chaps[0].language).toBe("es");

    const pages = await anilistMangaProvider.getPages(chaps[0].id);
    expect(pages.length).toBeGreaterThan(15);
  }, 25000);
});
