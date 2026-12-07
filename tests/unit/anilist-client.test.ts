import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetAniListClientForTests, AniListError, anilistRequest } from "@/lib/anilist/client";
import { _resetMediaServiceForTests, getMediaBatch, suggestMedia } from "@/lib/anilist/service";
import { errorResponse } from "@/lib/api-response";

describe("AniList client rate-limit protection", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    _resetAniListClientForTests();
    _resetMediaServiceForTests();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
  });

  it("activates global cooldown on 429 and skips fetch until cooldown expires", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ errors: [{ message: "Too Many Requests", status: 429 }] }), {
        status: 429,
        headers: { "retry-after": "35" },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(anilistRequest("query A { Page { media { id } } }", { q: "naruto" })).rejects.toMatchObject({
      name: "AniListError",
      status: 429,
      retryAfter: 35,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 10 segundos después sigue en cooldown: no debe golpear AniList otra vez.
    vi.advanceTimersByTime(10_000);
    await expect(anilistRequest("query B { Page { media { id } } }", { q: "bleach" })).rejects.toMatchObject({
      name: "AniListError",
      status: 429,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Tras pasar los 35 s vuelve a intentar.
    vi.advanceTimersByTime(26_000);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { Page: { media: [{ id: 1 }] } } }), { status: 200 }),
    );
    const ok = await anilistRequest<{ Page: { media: { id: number }[] } }>("query B { Page { media { id } } }", { q: "bleach" });
    expect(ok.Page.media).toEqual([{ id: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns stale cached data when upstream responds 429 after fresh TTL expires", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { Media: { id: 21 } } }), { status: 200 }))
      .mockResolvedValueOnce(new Response("rate limited", { status: 429, headers: { "retry-after": "30" } }));
    globalThis.fetch = fetchMock as typeof fetch;

    const first = await anilistRequest<{ Media: { id: number } }>(
      "query Stale { Media { id } }",
      { id: 21 },
      { persist: false, cacheTtlSeconds: 60, staleTtlSeconds: 3600 },
    );
    expect(first.Media.id).toBe(21);

    // Expira frescura (60 s), pero sigue dentro de stale (3600 s).
    vi.advanceTimersByTime(120_000);
    const stale = await anilistRequest<{ Media: { id: number } }>(
      "query Stale { Media { id } }",
      { id: 21 },
      { persist: false, cacheTtlSeconds: 60, staleTtlSeconds: 3600 },
    );
    expect(stale.Media.id).toBe(21);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caps background requests at 20/min and reserves budget up to 26/min for interactive searches", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    for (let i = 0; i < 20; i++) {
      await anilistRequest("query Budget { ok }", { i }, { persist: false });
    }
    expect(fetchMock).toHaveBeenCalledTimes(20);

    // El tráfico de fondo ya no consume el colchón interactivo:
    await expect(anilistRequest("query Budget { ok }", { i: 20 }, { persist: false })).rejects.toMatchObject({
      name: "AniListError",
      status: 429,
    });
    expect(fetchMock).toHaveBeenCalledTimes(20);

    // Las búsquedas interactivas aún tienen 6 espacios reservados (hasta 26/min):
    for (let i = 20; i < 26; i++) {
      await anilistRequest("query Budget { ok }", { i }, { persist: false, priority: "interactive" });
    }
    expect(fetchMock).toHaveBeenCalledTimes(26);

    await expect(
      anilistRequest("query Budget { ok }", { i: 26 }, { persist: false, priority: "interactive" }),
    ).rejects.toMatchObject({
      name: "AniListError",
      status: 429,
    });
    expect(fetchMock).toHaveBeenCalledTimes(26);
  });

  it("normalizes whitespace in suggestMedia and skips queries shorter than 2 chars", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { Page: { media: [{ id: 154587 }] } } }), { status: 200 }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    expect(await suggestMedia("  a ")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    const r1 = await suggestMedia("  Frieren   Beyond ");
    const r2 = await suggestMedia("frieren beyond");
    expect(r1).toHaveLength(1);
    expect(r2).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps wrapped AniList rate-limit errors from use cache to HTTP 503 instead of 500", async () => {
    const wrapped = new Error("AniList rate limit reached. Please try again in a minute.");
    const res1 = errorResponse(wrapped);
    expect(res1.status).toBe(503);
    expect(res1.headers.get("Cache-Control")).toBe("no-store");

    const direct = new AniListError("AniList rate limit reached. Please try again in a minute.", 429, 42);
    const res2 = errorResponse(direct);
    expect(res2.status).toBe(503);
    expect(res2.headers.get("Retry-After")).toBe("42");
    expect(res2.headers.get("Cache-Control")).toBe("no-store");
  });

  it("getMediaBatch caches individual cards across ID combinations and degrades gracefully on 429", async () => {
    const mk = (id: number, title: string) => ({
      id,
      title: { romaji: title, english: title, native: null },
      coverImage: { extraLarge: `https://img/${id}.jpg`, large: `https://img/${id}.jpg`, color: null },
      bannerImage: `https://img/${id}-b.jpg`,
      format: "TV",
      episodes: 12,
      duration: 24,
      status: "FINISHED",
      season: "FALL",
      seasonYear: 2025,
      averageScore: 85,
      popularity: 1000,
      genres: ["Action"],
      studios: { nodes: [] },
      nextAiringEpisode: null,
      isAdult: false,
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { Page: { media: [mk(101, "Alpha"), mk(102, "Beta")] } } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { Page: { media: [mk(103, "Gamma")] } } }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errors: [{ message: "Too Many Requests", status: 429 }] }), {
          status: 429,
          headers: { "retry-after": "30" },
        }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const r1 = await getMediaBatch([101, 102]);
    expect(r1.map((m) => m.id)).toEqual([101, 102]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Permutación distinta: 0 llamadas nuevas a AniList.
    const r2 = await getMediaBatch([102, 101]);
    expect(r2.map((m) => m.id)).toEqual([102, 101]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Solo falta el 103: la consulta a AniList pide exclusivamente [103].
    const r3 = await getMediaBatch([101, 103]);
    expect(r3.map((m) => m.id)).toEqual([101, 103]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body2 = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body));
    expect(body2.variables.ids).toEqual([103]);

    // Con 429 en curso, devuelve las tarjetas ya cacheadas (101) en vez de dejar el carril en blanco.
    const partial = await getMediaBatch([101, 104]);
    expect(partial.map((m) => m.id)).toEqual([101]);

    // Si no hay ninguna en caché y hay 429, sí propaga el error.
    await expect(getMediaBatch([105])).rejects.toMatchObject({ status: 429 });
  });

  it("allows authenticated OAuth requests (Viewer/sync) even while anonymous catalog cooldown is active", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errors: [{ message: "Too Many Requests", status: 429 }] }), {
          status: 429,
          headers: { "retry-after": "45" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { Viewer: { id: 99, name: "Andreh", avatar: { large: null } } } }), {
          status: 200,
        }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    // Trigger anonymous catalog cooldown
    await expect(anilistRequest("query Public { Page { media { id } } }", { q: "test" })).rejects.toMatchObject({ status: 429 });

    // Authenticated OAuth Viewer request must still execute with Bearer token
    const viewer = await anilistRequest<{ Viewer: { id: number; name: string } }>(
      "query { Viewer { id name avatar { large } } }",
      {},
      { token: "oauth-token-123" },
    );
    expect(viewer.Viewer).toMatchObject({ id: 99, name: "Andreh" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[1][1] as RequestInit).headers).toMatchObject({
      Authorization: "Bearer oauth-token-123",
    });

    // A 429 on an authenticated token must not activate anonymous global cooldown either
    _resetAniListClientForTests();
    const fetchMock2 = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429, headers: { "retry-after": "30" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }));
    globalThis.fetch = fetchMock2 as typeof fetch;

    await expect(anilistRequest("query { Viewer { id } }", {}, { token: "oauth-token-123" })).rejects.toMatchObject({ status: 429 });
    const pub = await anilistRequest<{ ok: boolean }>("query Public2 { ok }", {}, { persist: false });
    expect(pub.ok).toBe(true);
    expect(fetchMock2).toHaveBeenCalledTimes(2);
  });
});
