import { afterEach, describe, expect, it, vi } from "vitest";

const { getMangaDetail } = vi.hoisted(() => ({ getMangaDetail: vi.fn() }));
vi.mock("@/lib/anilist/manga-service", () => ({ getMangaDetail }));

describe("MangaDex title matching", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    getMangaDetail.mockReset();
  });

  it("does not use the first unrelated search result as the manga", async () => {
    const anilistId = 987654321;
    getMangaDetail.mockResolvedValue({
      id: anilistId,
      title: { romaji: "Kaiketsu Zorro", english: null, userPreferred: "Kaiketsu Zorro", native: null },
    });
    const urls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : String(input);
      urls.push(url);
      if (url.includes("api.mangadex.org/manga?")) {
        return new Response(JSON.stringify({ data: [{
          id: "unrelated-manga-id",
          type: "manga",
          attributes: {
            title: { en: "Natsu e no Tobira" },
            altTitles: [],
            links: {},
            tags: [],
          },
        }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [], total: 0 }), { status: 200 });
    });

    const { mangaDexProvider } = await import("@/lib/manga/providers/mangadex");
    const chapters = await mangaDexProvider.listChapters(`anilist:${anilistId}`);

    expect(chapters).toEqual([]);
    expect(urls.some((url) => url.includes("/feed"))).toBe(false);
  });
});
