import { afterEach, describe, expect, it, vi } from "vitest";
import { isProviderAvailable, resetProviderStats } from "@/lib/media/circuit-breaker";
import { isMalIdDubbedInSpanish, resolveMalId } from "@/lib/media/dub-catalog";
import { resolveFromAnimeFLV } from "@/lib/media/providers/stream/providers/animeflv";
import { resolveFromLatanime } from "@/lib/media/providers/stream/providers/latanime";
import { useLibrary } from "@/stores/library";
import { useMangaLibrary } from "@/stores/manga";
import { useProgress } from "@/stores/progress";
import type { MangaRemoteStore } from "@/lib/data/manga-remote";
import { mergeChapterCatalogs } from "@/lib/manga/providers";
import {
  decodeMangaPillChapterId,
  encodeMangaPillChapterId,
  parseMangaPillChapters,
  parseMangaPillPages,
  parseMangaPillSearchResults,
} from "@/lib/manga/providers/mangapill";

const { getMangaDetail } = vi.hoisted(() => ({ getMangaDetail: vi.fn() }));
vi.mock("@/lib/anilist/manga-service", () => ({ getMangaDetail }));

afterEach(() => {
  vi.restoreAllMocks();
  resetProviderStats();
  getMangaDetail.mockReset();
  useLibrary.getState().clearUserSession();
  useMangaLibrary.getState().disconnect();
  useProgress.getState().clearAll();
});

describe("Regresiones críticas", () => {
  it("resolveMalId no devuelve un AniList ID desconocido como si fuera MAL ID", () => {
    expect(resolveMalId("127230")).toBe("44511");
    expect(resolveMalId(182205)).toBeNull();
    expect(resolveMalId("99999999")).toBeNull();
    expect(isMalIdDubbedInSpanish("44511")).toBe(true);
  });

  it("limpia biblioteca, manga y progreso de la cuenta saliente al cambiar de usuario", async () => {
    const animeSnap = {
      title: "Frieren",
      titleNative: null,
      cover: null,
      banner: null,
      color: null,
      episodes: 28,
      format: "TV",
      year: 2023,
      genres: ["Fantasy"],
      averageScore: 90,
      studio: null,
      duration: 24,
    };
    useLibrary.setState({ scope: "user-a" });
    useLibrary.getState().upsert({ id: 154587, snapshot: animeSnap }, { status: "CURRENT", progress: 5 });
    useProgress.getState().save({ seriesId: "154587", episodeId: "5", position: 120, duration: 1440, title: "Ep 5" });
    useMangaLibrary.setState({ scope: "user-a" });
    useMangaLibrary.getState().upsert(
      {
        id: 132029,
        snapshot: {
          kind: "manga",
          title: "Dandadan",
          titleNative: null,
          cover: null,
          banner: null,
          color: null,
          chapters: null,
          volumes: null,
          format: "MANGA",
          country: "JP",
          year: 2021,
          genres: ["Action"],
          averageScore: 85,
          author: null,
        },
      },
      { status: "CURRENT", progress: 12 },
    );

    // Simular cambio directo a usuario B con cuenta vacía
    const upsertEntries = vi.fn().mockResolvedValue(undefined);
    const fakeRemoteB = {
      loadAll: vi.fn().mockResolvedValue({ entries: [], progress: [], bookmarks: [], collections: [], sessions: [] }),
      upsertEntries,
    } as unknown as MangaRemoteStore;

    await useMangaLibrary.getState().connect(fakeRemoteB, "user-b");
    expect(upsertEntries).not.toHaveBeenCalled();
    expect(Object.keys(useMangaLibrary.getState().entries)).toHaveLength(0);

    // Al cerrar sesión de cuenta autenticada también se limpian los stores
    useLibrary.getState().clearUserSession();
    useProgress.getState().clearAll();
    expect(useLibrary.getState().scope).toBe("guest");
    expect(Object.keys(useLibrary.getState().entries)).toHaveLength(0);
    expect(Object.keys(useProgress.getState().items)).toHaveLength(0);
  });

  it("AnimeFLV abre su disyuntor tras fallos 503/red repetidos", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 503 }));
    await resolveFromAnimeFLV("Frieren", 1, 52991);
    await resolveFromAnimeFLV("Chainsaw Man", 1, 44511);
    expect(isProviderAvailable("animeflv")).toBe(true);
    await resolveFromAnimeFLV("Jujutsu Kaisen", 1, 40748);
    expect(isProviderAvailable("animeflv")).toBe(false);
  });

  it("next.config.ts aplica no-store exacto en /library, /profile y /settings sin subruta", async () => {
    const mod = await import("../../next.config");
    const headersList = await mod.default.headers!();
    const matchExact = headersList.find((rule) => rule.source === "/(library|profile|settings)");
    expect(matchExact).toBeDefined();
    expect(matchExact?.headers.some((h) => h.key === "Cache-Control" && h.value.includes("no-store"))).toBe(true);
  });

  it("MangaDex pagina más de 1000 filas y conserva múltiples capítulos sin número sin juntarlos en 0", async () => {
    getMangaDetail.mockResolvedValue({
      id: 21,
      title: { romaji: "One Piece Long", english: "One Piece Long", userPreferred: "One Piece Long", native: null },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/manga?")) {
        return Response.json({
          data: [{ id: "mdx-long-1", type: "manga", attributes: { title: { en: "One Piece Long" }, altTitles: [], links: { al: "21" }, tags: [] } }],
        });
      }
      if (url.includes("/feed")) {
        const offset = Number(new URL(url).searchParams.get("offset") ?? 0);
        if (offset === 0) {
          return Response.json({
            total: 1200,
            data: [
              { id: "c-null-1", type: "chapter", attributes: { volume: null, chapter: null, title: "Prólogo", translatedLanguage: "es", externalUrl: null, publishAt: "2020-01-01", pages: 12 } },
              { id: "c-null-2", type: "chapter", attributes: { volume: null, chapter: null, title: "One-shot", translatedLanguage: "es", externalUrl: null, publishAt: "2020-01-02", pages: 20 } },
              { id: "c-0", type: "chapter", attributes: { volume: "1", chapter: "0", title: "Cero", translatedLanguage: "es", externalUrl: null, publishAt: "2020-01-03", pages: 18 } },
            ],
          });
        }
        if (offset === 500) {
          return Response.json({
            total: 1200,
            data: [
              { id: "c-600", type: "chapter", attributes: { volume: "60", chapter: "600", title: "Isla Gyojin", translatedLanguage: "es", externalUrl: null, publishAt: "2020-02-01", pages: 19 } },
            ],
          });
        }
        if (offset === 1000) {
          return Response.json({
            total: 1200,
            data: [
              { id: "c-1100", type: "chapter", attributes: { volume: "105", chapter: "1100", title: "Egghead", translatedLanguage: "es", externalUrl: null, publishAt: "2024-01-01", pages: 17 } },
            ],
          });
        }
      }
      return Response.json({ data: [], total: 0 });
    });

    const { mangaDexProvider } = await import("@/lib/manga/providers/mangadex");
    const chapters = await mangaDexProvider.listChapters("anilist:21");
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("offset=1000"))).toBe(true);
    expect(chapters.map((c) => c.id)).toEqual(expect.arrayContaining(["c-null-1", "c-null-2", "c-0", "c-600", "c-1100"]));
    expect(chapters).toHaveLength(5);
  });

  it("MangaPill codifica IDs sin barras, parsea capítulos/páginas y rellena capítulos iniciales faltantes", () => {
    const encoded = encodeMangaPillChapterId("/chapters/5460-10001000/dandadan-chapter-1");
    expect(encoded).toBe("mp~5460-10001000~dandadan-chapter-1");
    expect(decodeMangaPillChapterId(encoded)).toBe("/chapters/5460-10001000/dandadan-chapter-1");

    const searchHtml = `<a href="/manga/5460/dandadan"><div>Dandadan</div></a>`;
    expect(parseMangaPillSearchResults(searchHtml)).toEqual([{ path: "/manga/5460/dandadan", title: "Dandadan" }]);

    const chHtml = `<a href="/chapters/5460-10002000/dandadan-chapter-2">Chapter 2</a><a href="/chapters/5460-10001000/dandadan-chapter-1">Chapter 1</a>`;
    const mpChaps = parseMangaPillChapters(chHtml, "anilist:132029");
    expect(mpChaps.map((c) => c.number)).toEqual(["1", "2"]);

    const pagesHtml = `<img data-src="https://cdn.readdetectiveconan.com/file/mangap/5460/10001000/1.jpeg" />`;
    const pages = parseMangaPillPages(pagesHtml);
    expect(pages).toHaveLength(1);
    expect(pages[0].src).toContain("referer=https%3A%2F%2Fmangapill.com%2F");

    const merged = mergeChapterCatalogs(
      [{ id: "mdx-2", seriesKey: "anilist:132029", editionId: "mdx-es", number: "2", sortKey: 2, kind: "regular", title: null, volumeId: null, language: "es", pageCount: 20, releasedAt: null }],
      mpChaps,
    );
    expect(merged.map((c) => `${c.number}:${c.language}`)).toEqual(["1:en", "2:es"]);
  });

  it("Latanime no pierde la primera tarjeta tras el enlace del navbar y resuelve Konosuba S3 Latino", async () => {
    expect(resolveMalId("136804")).toBe("49458");
    expect(isMalIdDubbedInSpanish("49458")).toBe(true);

    const searchHtml = `
      <header><a href="https://latanime.org">Latanime</a></header>
      <div class="row">
        <a href="https://latanime.org/anime/kono-subarashii-sekai-ni-shukufuku-wo-s3-latino">
          <div><h3>Kono Subarashii Sekai ni Shukufuku wo! S3 Latino</h3></div>
        </a>
        <a href="https://latanime.org/anime/konosuba-2-latino">
          <div><h3>Konosuba S2 Latino</h3></div>
        </a>
      </div>
    `;
    const epHtml = `<a data-player="${Buffer.from("https://www.mp4upload.com/embed-b7jjpuskojms.html").toString("base64")}">mp4upload</a>`;
    const mp4Html = `<script>player.src("https://a2.mp4upload.com:183/d/token123/video.mp4");</script>`;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("latanime.org/buscar")) return new Response(searchHtml, { status: 200 });
      if (url.includes("kono-subarashii-sekai-ni-shukufuku-wo-s3-latino-episodio-1")) return new Response(epHtml, { status: 200 });
      if (url.includes("mp4upload.com/embed-")) return new Response(mp4Html, { status: 200 });
      return new Response("", { status: 404 });
    });

    const stream = await resolveFromLatanime(
      null,
      "KONOSUBA -God's blessing on this wonderful world! 3",
      1,
      "latino",
      "clean",
      "Kono Subarashii Sekai ni Shukufuku wo! 3",
      "TV",
    );
    expect(stream?.audioLanguage).toBe("es-419");
    expect(stream?.asset.kind).toBe("mp4");
    expect(stream?.asset.src).toContain("a2.mp4upload.com");
  });
});
