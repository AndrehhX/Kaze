// @vitest-environment node
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeRepoText, extractEndpoints, isRelevantRepo, scoreRepo } from "../../deploy/provider-lab/github-discovery.mjs";
import {
  classifyResolution,
  computeProbeScore,
  evaluateTechnicalQuality,
  planCaptureOffsets,
  validateMangaImageDimensions,
} from "../../deploy/provider-lab/visual-inspector.mjs";
import {
  claimNextQueueItem,
  completeQueueItem,
  enqueueVerificationItem,
  getProbeById,
  getQueueOverview,
  getRanking,
  insertProbe,
  openLabDb,
  recordDailySnapshot,
  startOrResumeCycle,
  updateCyclePhase,
  upsertEndpointCheck,
  upsertRepo,
} from "../../deploy/provider-lab/db.mjs";
import { buildHtmlReport, buildMarkdownReport, drainVerificationQueue, syncSeedsFromFile } from "../../deploy/provider-lab/agent.mjs";
import { resolveSafeProxyTarget } from "../../deploy/provider-lab/server.mjs";
import {
  decodeVoePayload,
  probeConsumetOrAniwatchApi,
  probeStremioAddon,
  providerLabelFromUrl,
} from "../../deploy/provider-lab/deep-extractor.mjs";
import { classifyDiscoveryKind } from "../../deploy/provider-lab/github-researcher.mjs";

describe("provider-lab discovery & scoring", () => {
  it("extracts candidate provider URLs while filtering badges and unrelated repos", () => {
    const readme = `
      ![stars](https://img.shields.io/github/stars/foo/bar.svg)
      Join https://discord.gg/abc
      Anime API: https://api.consumet.org/anime/animeflv/
      [https://anine-latam.vercel.app/manifest.json](https://anine-latam.vercel.app/manifest.json)
      Stream mirror: https://player.zilla-networks.com/m3u8/demo
    `;
    const urls = extractEndpoints(readme);
    expect(urls).toContain("https://api.consumet.org/anime/animeflv/");
    expect(urls).toContain("https://anine-latam.vercel.app/manifest.json");
    expect(urls.some((u: string) => u.includes("]("))).toBe(false);
    expect(urls).toContain("https://player.zilla-networks.com/m3u8/demo");
    expect(urls.some((u: string) => u.includes("shields.io") || u.includes("discord.gg"))).toBe(false);

    expect(isRelevantRepo({ full_name: "dooddyfire/thai-lotto-api-huay", description: "lottery api" })).toBe(false);
    expect(isRelevantRepo({ full_name: "JuanDEVYT/GnulaHD_plugin", description: "peliculas gnula" })).toBe(false);
    expect(isRelevantRepo({ full_name: "ciromattia/kcc", description: "Kindle Comic Converter" })).toBe(false);
    expect(isRelevantRepo({ full_name: "carlosfdezb/tioanime", description: "anime scraper" })).toBe(true);
    expect(providerLabelFromUrl("https://www3.tioanime.com/")).toBe("Tioanime");
    expect(decodeVoePayload("<html></html>")).toBeNull();
  });

  it("detects latino/spanish, 4K/1080p and clean-raw hints and scores higher than archived/english repos", () => {
    const esAnalysis = analyzeRepoText("Extractor de LatAnime y VerAni en 1080p audio latino sin marca de agua m3u8");
    expect(esAnalysis.languages).toContain("latino");
    expect(esAnalysis.hints.mentions1080p).toBe(true);
    expect(esAnalysis.hints.mentionsNoWatermark).toBe(true);

    const high = scoreRepo(
      { pushed_at: new Date().toISOString(), stargazers_count: 250, archived: false },
      esAnalysis.languages,
      ["https://example.org/api/anime"],
      esAnalysis.hints,
    );
    const archived = scoreRepo(
      { pushed_at: "2020-01-01T00:00:00Z", stargazers_count: 10, archived: true },
      ["en"],
      [],
      { mentions4k: false, mentions1080p: false, mentionsNoWatermark: false, mentionsHlsOrAv1: false },
    );
    expect(high).toBeGreaterThan(70);
    expect(archived).toBe(0);
  });

  it("uses ffprobe resolution + bitrate to flag fake upscaled 4K and scores watermarks accurately", () => {
    expect(classifyResolution(3840, 2160)).toBe("4K (2160p)");
    expect(classifyResolution(1920, 1080)).toBe("1080p Full HD");

    const fake4k = evaluateTechnicalQuality({ width: 3840, height: 2160, bitrateKbps: 1100, videoCodec: "h264" });
    expect(fake4k.isUpscaledFake).toBe(true);
    expect(fake4k.techLabel).toContain("4K reescalado");

    const real4k = evaluateTechnicalQuality({ width: 3840, height: 2160, bitrateKbps: 8500, videoCodec: "hevc" });
    expect(real4k.isUpscaledFake).toBe(false);
    expect(real4k.techLabel).toContain("4K nativo");

    const clean1080 = computeProbeScore({
      ok: true,
      latencyMs: 350,
      height: 1080,
      bitrateKbps: 1500,
      hasWatermark: false,
      watermarkBehavior: "sin marca de agua",
    });
    const introLogo = computeProbeScore({
      ok: true,
      latencyMs: 350,
      height: 1080,
      bitrateKbps: 1500,
      hasWatermark: true,
      watermarkBehavior: "solo al inicio (desaparece)",
    });
    const persistentWatermark = computeProbeScore({
      ok: true,
      latencyMs: 350,
      height: 1080,
      bitrateKbps: 1500,
      hasWatermark: true,
      watermarkBehavior: "persistente en esquina/centro",
    });

    expect(clean1080).toBeGreaterThan(introLogo);
    expect(introLogo).toBeGreaterThan(persistentWatermark);
  });

  it("persists seeds, repos, probes, and daily snapshots and generates HTML + Markdown reports", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "provider-lab-"));
    const db = openLabDb(path.join(tmpDir, "lab.db"));
    const seedsCount = syncSeedsFromFile(db, path.resolve("deploy/provider-lab/seeds.json"));
    expect(seedsCount).toBeGreaterThan(10);

    upsertRepo(db, {
      fullName: "demo/anime-latino",
      category: "anime",
      url: "https://github.com/demo/anime-latino",
      stars: 120,
      languages: ["latino"],
      endpoints: ["https://api.example.org/anime"],
      score: 88,
      notes: "Idiomas: latino",
    });
    insertProbe(db, {
      targetName: "VerAni AV1",
      category: "anime",
      sourceUrl: "https://example.org",
      httpStatus: 200,
      latencyMs: 320,
      width: 1920,
      height: 1080,
      bitrateKbps: 834,
      fps: 24,
      isUpscaledFake: false,
      resolutionLabel: "1080p Full HD",
      videoCodec: "av1",
      hasWatermark: false,
      watermarkBehavior: "sin marca de agua",
      apparentQuality: "1080p Full HD (834 kbps)",
      visualScore: 10,
      verdict: "1080p Full HD (834 kbps) · Limpio sin marca",
      totalScore: 97,
      screenshots: ["demo-early.jpg"],
    });
    upsertEndpointCheck(db, {
      endpointUrl: "https://api.example.org/manifest.json",
      repoFullName: "demo/anime-latino",
      category: "anime",
      httpStatus: 200,
      latencyMs: 140,
      contentType: "application/json",
      probeKind: "api_json",
      note: "Stremio Addon activo (Demo)",
      isAlive: true,
      hasCloudflare: false,
    });
    recordDailySnapshot(db, {
      reposCount: 1,
      animeProbes: 1,
      mangaProbes: 0,
      bestAnime: "VerAni AV1 (97)",
      bestManga: "",
      summary: "Test",
    });

    const ranking = getRanking(db);
    expect(ranking.days).toHaveLength(1);
    expect(ranking.endpointChecks).toHaveLength(1);
    expect(buildMarkdownReport(ranking)).toContain("VerAni AV1");
    expect(buildMarkdownReport(ranking)).toContain("Stremio Addon activo");
    const html = buildHtmlReport(ranking);
    expect(html).toContain("Día 1");
    expect(html).toContain("VerAni AV1");
    expect(html).toContain("captures/demo-early.jpg");
    expect(html).toContain("/status.json");
    expect(html).toContain("1 · Investigación");
    expect(html).toContain("2 · Comprobación");
    expect(html).toContain("Stremio Addon activo (Demo)");

    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("resumes interrupted phase2 queue on restart without dropping pending items and stores probe headers/audio", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "provider-lab-q-"));
    const dbFile = path.join(tmpDir, "lab.db");
    let db = openLabDb(dbFile);

    const cycle1 = startOrResumeCycle(db, { researchDurationMs: 900_000 });
    expect(cycle1.phase).toBe("phase1_research");
    expect(cycle1.cycleNumber).toBe(1);

    enqueueVerificationItem(db, {
      cycleId: cycle1.id,
      category: "anime",
      kind: "api",
      targetName: "Consumet API",
      repoFullName: "consumet/api.consumet.org",
      url: "https://api.consumet.org/anime/gogoanime",
    });
    enqueueVerificationItem(db, {
      cycleId: cycle1.id,
      category: "manga",
      kind: "web",
      targetName: "MangaPill",
      repoFullName: "curated/mangapill",
      url: "https://mangapill.com/",
    });
    updateCyclePhase(db, cycle1.id, "phase2_verify");

    const claimed = claimNextQueueItem(db);
    expect(claimed?.targetName).toBe("Consumet API");

    const probeId = insertProbe(db, {
      targetName: "Consumet API",
      category: "anime",
      sourceUrl: "https://api.consumet.org/anime/gogoanime",
      mediaUrl: "https://cdn.example.org/video.m3u8",
      headers: { Referer: "https://gogoanime.org/" },
      audioTracks: ["spa", "jpn"],
      httpStatus: 200,
      latencyMs: 180,
      totalScore: 89,
    });
    completeQueueItem(db, claimed!.id, { status: "verified", resultSummary: "1080p limpio", probeId });
    db.close();

    // Simular reinicio de PM2 en medio de Fase 2
    db = openLabDb(dbFile);
    const resumed = startOrResumeCycle(db, { researchDurationMs: 900_000 });
    expect(resumed.id).toBe(cycle1.id);
    expect(resumed.phase).toBe("phase2_verify");

    const ov = getQueueOverview(db);
    expect(ov.pending).toBe(1);
    expect(ov.verified).toBe(1);

    const probe = getProbeById(db, probeId);
    expect(probe?.headers).toEqual({ Referer: "https://gogoanime.org/" });
    expect(probe?.audioTracks).toEqual(["spa", "jpn"]);

    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("prioritizes GitHub APIs and Stremio addons over plain sites while filtering extra non-provider links", () => {
    expect(extractEndpoints("demo https://kartoons.to https://drive.google.com/file https://api.consumet.org/anime")).toEqual([
      "https://api.consumet.org/anime",
    ]);
    expect(
      classifyDiscoveryKind({ full_name: "consumet/api.consumet.org", description: "Anime API" }, ["https://api.consumet.org"], {
        apiPatterns: ["/anime/gogoanime"],
        manifestUrls: [],
        sourceBaseUrls: [],
      }),
    ).toBe("api");
    expect(
      classifyDiscoveryKind({ full_name: "demo/stremio-anime", description: "addon" }, ["https://addon.example/manifest.json"], {
        apiPatterns: [],
        manifestUrls: ["https://addon.example/manifest.json"],
        sourceBaseUrls: [],
      }),
    ).toBe("stremio");
    expect(
      classifyDiscoveryKind({ full_name: "demo/site", description: "anime web" }, ["https://example.org/"], {
        apiPatterns: [],
        manifestUrls: [],
        sourceBaseUrls: ["https://example.org/"],
      }),
    ).toBe("web");
  });

  it("rejects blank/tiny manga pages (<20KB or <500px), scores spanish audio higher, and plans 3 video captures", () => {
    expect(validateMangaImageDimensions({ byteLength: 850, width: 784, height: 1145 }).valid).toBe(false);
    expect(validateMangaImageDimensions({ byteLength: 45_000, width: 320, height: 480 }).valid).toBe(false);
    expect(validateMangaImageDimensions({ byteLength: 180_000, width: 1000, height: 1500 }).valid).toBe(true);

    const offsets = planCaptureOffsets(1420);
    expect(offsets).toHaveLength(3);
    expect(offsets[0]).toBeLessThan(offsets[1]);
    expect(offsets[1]).toBeLessThan(offsets[2]);

    const latino1080 = computeProbeScore({
      ok: true,
      latencyMs: 300,
      height: 1080,
      bitrateKbps: 1600,
      hasWatermark: false,
      watermarkBehavior: "sin marca de agua",
      audioTracks: ["spa"],
    });
    const sub1080 = computeProbeScore({
      ok: true,
      latencyMs: 300,
      height: 1080,
      bitrateKbps: 1600,
      hasWatermark: false,
      watermarkBehavior: "sin marca de agua",
      audioTracks: ["jpn"],
    });
    expect(latino1080).toBeGreaterThan(sub1080);
  });

  it("walks Stremio addon manifests and Consumet/Aniwatch REST APIs to extract real playable streams", async () => {
    const mockFetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const jsonRes = (body: unknown) =>
        new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/manifest.json")) {
        return jsonRes({ id: "demo.anime", name: "Demo Stremio", catalogs: [{ type: "series", id: "top" }] });
      }
      if (url.includes("/catalog/series/top.json")) {
        return jsonRes({ metas: [{ id: "anime:123", type: "series", name: "Frieren" }] });
      }
      if (url.includes("/stream/series/")) {
        return jsonRes({
          streams: [{ url: "https://cdn.example.org/ep1/master.m3u8", behaviorHints: { proxyHeaders: { request: { Referer: "https://cdn.example.org/" } } } }],
        });
      }
      if (url.includes("/anime/gogoanime/naruto")) {
        return jsonRes({ results: [{ id: "naruto-ep" }] });
      }
      if (url.includes("/anime/gogoanime/info/naruto-ep")) {
        return jsonRes({ episodes: [{ id: "naruto-episode-1" }] });
      }
      if (url.includes("/anime/gogoanime/watch/naruto-episode-1")) {
        return jsonRes({ headers: { Referer: "https://gogo.cdn/" }, sources: [{ url: "https://gogo.cdn/1080.m3u8", quality: "1080p" }] });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const stremio = await probeStremioAddon("https://addon.example.org/manifest.json", { fetchImpl: mockFetch });
    expect(stremio.ok).toBe(true);
    expect(stremio.mediaUrl).toBe("https://cdn.example.org/ep1/master.m3u8");
    expect(stremio.headers).toMatchObject({ Referer: "https://cdn.example.org/" });

    const rest = await probeConsumetOrAniwatchApi("https://api.consumet.org/anime/gogoanime", "anime", { fetchImpl: mockFetch });
    expect(rest.ok).toBe(true);
    expect(rest.mediaUrl).toBe("https://gogo.cdn/1080.m3u8");
    expect(rest.headers).toMatchObject({ Referer: "https://gogo.cdn/" });
  });

  it("enforces proxy-media SSRF allowlist, drains 100% of phase2 queue before completing cycle, and renders built-in player UI", async () => {
    // 1) Proxy SSRF guard
    expect(resolveSafeProxyTarget(null, "")).toBeNull();
    const row = { media_url: "https://s1.vidcache.net/play/123/master.m3u8", headers: { Referer: "https://tioanime.com/" } };
    expect(resolveSafeProxyTarget(row, "")?.targetUrl).toBe("https://s1.vidcache.net/play/123/master.m3u8");
    expect(resolveSafeProxyTarget(row, "https://s2.vidcache.net/play/123/seg0.ts")?.targetUrl).toBe(
      "https://s2.vidcache.net/play/123/seg0.ts",
    );
    expect(resolveSafeProxyTarget(row, "http://127.0.0.1:4100/status.json")).toBeNull();
    expect(resolveSafeProxyTarget(row, "https://evil.example.com/payload")).toBeNull();

    // 2) Phase 2 exhaustive queue drain before cycle completion
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "provider-lab-p2-"));
    const db = openLabDb(path.join(tmpDir, "lab.db"));
    const cycle = startOrResumeCycle(db, { researchDurationMs: 1000 });
    enqueueVerificationItem(db, { cycleId: cycle.id, category: "anime", kind: "api", targetName: "ApiOne", url: "https://one.example/api" });
    enqueueVerificationItem(db, { cycleId: cycle.id, category: "manga", kind: "web", targetName: "MangaOne", url: "https://two.example/manga" });
    updateCyclePhase(db, cycle.id, "phase2_verify");

    const visited: string[] = [];
    await drainVerificationQueue(db, {
      cycleId: cycle.id,
      captureDir: path.join(tmpDir, "captures"),
      reportDir: path.join(tmpDir, "reports"),
      statusPath: path.join(tmpDir, "status.json"),
      verifier: (async (item: { targetName: string; category: string; url: string }) => {
        visited.push(item.targetName);
        return {
          status: "verified",
          summary: "OK",
          probe: {
            targetName: item.targetName,
            category: item.category,
            sourceUrl: item.url,
            mediaUrl: item.url,
            httpStatus: 200,
            latencyMs: 120,
            totalScore: 88,
            verdict: "1080p limpio",
          },
          check: { endpointUrl: item.url, repoFullName: "demo", category: item.category, httpStatus: 200, latencyMs: 120, contentType: "application/json", probeKind: "api", note: "OK", isAlive: true, hasCloudflare: false },
        };
      }) as NonNullable<Parameters<typeof drainVerificationQueue>[1]>["verifier"],
    });

    expect(visited).toEqual(["ApiOne", "MangaOne"]);
    expect(getQueueOverview(db, cycle.id).pending).toBe(0);
    const html = buildHtmlReport(getRanking(db));
    expect(html).toContain("/api/proxy-media");
    expect(html).toContain("playerModal");
    expect(html).toContain("ApiOne");

    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
