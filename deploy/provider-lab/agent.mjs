// Orquestador autónomo v2 de Provider Lab:
// - Fase 1 (15 minutos cronometrados): investiga APIs y repos en GitHub, inspecciona código y llena la cola (Anime + Manga)
// - Fase 2 (100% exhaustiva): comprueba TODA la cola pendiente (APIs, Stremio, extractores, Playwright, ffprobe, capturas, Gemini)
// - No reinicia Fase 1 hasta vaciar la cola pendiente; mantiene ranking del mejor al peor + reproductor integrado.
import fs from "node:fs";
import path from "node:path";
import {
  claimNextQueueItem,
  completeQueueItem,
  getQueueOverview,
  getRanking,
  insertProbe,
  openLabDb,
  purgeNoiseData,
  recordDailySnapshot,
  startOrResumeCycle,
  updateCyclePhase,
  upsertEndpointCheck,
  upsertSeed,
} from "./db.mjs";
import { verifyQueueItem } from "./deep-extractor.mjs";
import { runTimedResearchPhase } from "./github-researcher.mjs";
import { buildHtmlReport } from "./ui-dashboard.mjs";
import { probeVideo } from "./visual-inspector.mjs";

export { buildHtmlReport };

const NOISE_CLEANUP_RE =
  /gnula|pelis|cine|dorama|novela|iptv|lacartoons|kindle|\bkcc\b|onepace|stream-?goat|subtitulos|comic-?converter|nano-?banana|comfyui|4-koma|openai\.com|note\.com|iptc\.org|kino\.app|kartoons|drive\.google|demolab\.com|torbox|torrentio/i;

export function syncSeedsFromFile(db, seedsPath) {
  if (!fs.existsSync(seedsPath)) return 0;
  purgeNoiseData(db, NOISE_CLEANUP_RE);
  const raw = JSON.parse(fs.readFileSync(seedsPath, "utf8"));
  let count = 0;
  for (const q of raw.queries || []) {
    upsertSeed(db, { kind: "query", category: q.category || "anime", value: q.q, label: q.label || "" });
    count++;
  }
  for (const r of raw.repos || []) {
    upsertSeed(db, { kind: "repo", category: r.category || "anime", value: r.repo, label: r.label || "" });
    count++;
  }
  for (const u of raw.urls || []) {
    upsertSeed(db, { kind: "url", category: u.category || "anime", value: u.url, label: u.label || "" });
    count++;
  }
  return count;
}

async function probeCurrentAnimeBaseline(captureDir, geminiKey) {
  const site = (process.env.KAZE_URL || "https://www.orunei.sbs").replace(/\/$/, "");
  const targets = [
    { name: "[Referencia KAZE] · Sub (Zilla)", qs: "seriesId=21&episodeId=1&preferredAudio=sub" },
    { name: "[Referencia KAZE] · Latino", qs: "seriesId=21&episodeId=1&preferredAudio=latino&preferredServer=fast&codecPreference=h264" },
  ];
  const results = [];
  for (const t of targets) {
    const apiUrl = `${site}/api/playback/session?${t.qs}`;
    const res = await fetch(apiUrl, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const data = res?.ok ? await res.json().catch(() => null) : null;
    const src = data?.grant?.asset?.src;
    if (!src) {
      results.push({ targetName: t.name, category: "anime", sourceUrl: apiUrl, httpStatus: res?.status || 0, verdict: "Sin enlace devuelto", totalScore: 0 });
      continue;
    }
    results.push(await probeVideo({ targetName: t.name, sourceUrl: apiUrl, mediaUrl: src, captureDir, geminiKey }));
  }
  return results;
}

function pruneOldCaptures(captureDir, maxFiles = 180) {
  if (!fs.existsSync(captureDir)) return;
  const files = fs
    .readdirSync(captureDir)
    .map((name) => {
      const full = path.join(captureDir, name);
      return { full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  for (const f of files.slice(maxFiles)) fs.rmSync(f.full, { force: true });
}

export function buildMarkdownReport({ repos, probes, endpointChecks = [], days = [] }) {
  const animeProbes = [...probes.filter((p) => p.category === "anime")].sort((a, b) => (b.total_score || 0) - (a.total_score || 0));
  const mangaProbes = [...probes.filter((p) => p.category === "manga")].sort((a, b) => (b.total_score || 0) - (a.total_score || 0));
  const animeRepos = repos.filter((r) => r.category === "anime").slice(0, 15);
  const mangaRepos = repos.filter((r) => r.category === "manga").slice(0, 15);

  return [
    "# Reporte del Laboratorio de Proveedores v2 (KAZE / Orunei)",
    "",
    `Actualizado: ${new Date().toISOString()}`,
    "",
    "## Evolución diaria",
    "| Día | Fecha | Repos | Pruebas Anime | Pruebas Manga | Mejor Anime | Mejor Manga |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...(days.length
      ? days.map((d) => `| Día ${d.day_number} | ${d.day_key} | ${d.repos_count} | ${d.anime_probes} | ${d.manga_probes} | ${d.best_anime || "-"} | ${d.best_manga || "-"} |`)
      : ["| - | - | - | - | - | - | - |"]),
    "",
    "## Ranking en Vivo — Anime (Mejor a Peor)",
    "| Score | Fuente | Resolución / Bitrate | Códec | Marca de Agua | Latencia | Veredicto |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...(animeProbes.length
      ? animeProbes.map(
          (p) =>
            `| **${p.total_score}** | ${p.target_name} | ${p.apparent_quality || p.resolution_label || "-"} | ${p.video_codec || "-"} | ${p.watermark_behavior || "-"} | ${p.latency_ms} ms | ${p.verdict} |`,
        )
      : ["| - | Sin pruebas | - | - | - | - | - |"]),
    "",
    "## Ranking en Vivo — Manga (Mejor a Peor)",
    "| Score | Fuente | Dimensiones | Marca de Agua | Latencia | Veredicto |",
    "| --- | --- | --- | --- | --- | --- |",
    ...(mangaProbes.length
      ? mangaProbes.map((p) => `| **${p.total_score}** | ${p.target_name} | ${p.apparent_quality || "-"} | ${p.watermark_behavior || "-"} | ${p.latency_ms} ms | ${p.verdict} |`)
      : ["| - | Sin pruebas | - | - | - | - |"]),
    "",
    "## Comprobación en Vivo — Endpoints y APIs",
    "| Fuente | URL | HTTP | Latencia | Tipo | Resultado |",
    "| --- | --- | --- | --- | --- | --- |",
    ...(endpointChecks.length
      ? endpointChecks.slice(0, 20).map((e) => `| ${e.repo_full_name} | ${e.endpoint_url} | ${e.http_status || "-"} | ${e.latency_ms} ms | ${e.probe_kind} | ${e.note} |`)
      : ["| - | Aún sin endpoints comprobados | - | - | - | - |"]),
    "",
    "## Top Repositorios GitHub — Anime",
    "| Score | Repositorio | Stars | Pistas | Endpoints |",
    "| --- | --- | --- | --- | --- |",
    ...(animeRepos.map((r) => `| **${r.score}** | [${r.full_name}](${r.url}) | ${r.stars} | ${r.notes} | ${r.endpoints.slice(0, 3).join(", ") || "-"} |`)),
    "",
    "## Top Repositorios GitHub — Manga",
    "| Score | Repositorio | Stars | Pistas | Endpoints |",
    "| --- | --- | --- | --- | --- |",
    ...(mangaRepos.map((r) => `| **${r.score}** | [${r.full_name}](${r.url}) | ${r.stars} | ${r.notes} | ${r.endpoints.slice(0, 3).join(", ") || "-"} |`)),
    "",
  ].join("\n");
}

export function writeReports(db, reportDir) {
  fs.mkdirSync(reportDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  const ranking = getRanking(db);
  fs.writeFileSync(path.join(reportDir, "ranking.json"), JSON.stringify({ generatedAt, ...ranking }, null, 2));
  fs.writeFileSync(path.join(reportDir, "ranking.md"), buildMarkdownReport(ranking));
  fs.writeFileSync(path.join(reportDir, "index.html"), buildHtmlReport({ ...ranking, generatedAt }));
  return { ...ranking, generatedAt };
}

export function writeWorkerStatus(statusPath, status) {
  fs.mkdirSync(path.dirname(statusPath), { recursive: true });
  fs.writeFileSync(statusPath, JSON.stringify({ ...status, lastHeartbeat: new Date().toISOString() }, null, 2));
}

async function sleepWithHeartbeat(ms, statusPath, baseStatus, shouldStop) {
  const end = Date.now() + ms;
  while (Date.now() < end && !shouldStop()) {
    writeWorkerStatus(statusPath, { ...baseStatus, nextActionAt: new Date(end).toISOString() });
    await new Promise((r) => setTimeout(r, Math.min(5000, Math.max(250, end - Date.now()))));
  }
}

/** Fase 2 exhaustiva: prueba TODOS los ítems pendientes de `verification_queue` hasta dejar pending === 0. */
export async function drainVerificationQueue(
  db,
  {
    cycleId = 0,
    cycleCount = 1,
    captureDir = "",
    reportDir = "",
    statusPath = "",
    geminiKey = process.env.GEMINI_API_KEY || "",
    useBrowserFallback = true,
    verifier = verifyQueueItem,
    shouldStop = () => false,
  } = {},
) {
  let lastReportAt = "";
  try {
    lastReportAt = JSON.parse(fs.readFileSync(path.join(reportDir, "ranking.json"), "utf8")).generatedAt || "";
  } catch {}

  let testedNow = 0;
  let currentPhase2Payload = null;
  const hb2 = statusPath
    ? setInterval(() => {
        if (currentPhase2Payload) writeWorkerStatus(statusPath, currentPhase2Payload);
      }, 5000)
    : null;

  try {
    while (!shouldStop()) {
      const item = claimNextQueueItem(db, cycleId);
      if (!item) break;

      const ovBefore = getQueueOverview(db, cycleId);
      const doneCount = ovBefore.verified + ovBefore.failed + ovBefore.blocked;
      const totalCount = Math.max(1, ovBefore.total);
      currentPhase2Payload = {
        phase: "fase2_comprobacion",
        phaseNumber: 2,
        phaseTitle: "🟡 Fase 2 · Comprobando TODO lo investigado (100% cola)",
        detail: `[${item.category.toUpperCase()} · ${item.kind}] ${item.targetName} (${item.url})`,
        progressPct: Math.min(98, Math.max(5, Math.round((doneCount / totalCount) * 100))),
        cycleCount,
        queueSummary: `${doneCount}/${ovBefore.total} comprobados`,
        lastReportAt,
      };
      if (statusPath) writeWorkerStatus(statusPath, currentPhase2Payload);

      const outcome = await verifier(item, { captureDir, geminiKey, useBrowserFallback }).catch((e) => ({
        status: "failed",
        summary: e?.message || "Error inesperado",
        probe: null,
        check: null,
      }));

      let probeId = null;
      if (outcome.probe) {
        probeId = insertProbe(db, outcome.probe);
      }
      if (outcome.check) {
        upsertEndpointCheck(db, outcome.check);
      }
      completeQueueItem(db, item.id, {
        status: outcome.status || "failed",
        resultSummary: outcome.summary || "",
        probeId,
      });

      testedNow++;
      const rep = writeReports(db, reportDir);
      lastReportAt = rep.generatedAt;
      const ovAfter = getQueueOverview(db, cycleId);
      const afterDone = ovAfter.verified + ovAfter.failed + ovAfter.blocked;
      currentPhase2Payload = {
        phase: "fase2_comprobacion",
        phaseNumber: 2,
        phaseTitle: "🟡 Fase 2 · Comprobando TODO lo investigado (100% cola)",
        detail: `Último: ${item.targetName} → ${outcome.summary}`,
        progressPct: Math.min(99, Math.round((afterDone / Math.max(1, ovAfter.total)) * 100)),
        cycleCount,
        queueSummary: `${afterDone}/${ovAfter.total} comprobados`,
        lastReportAt,
      };
      if (statusPath) writeWorkerStatus(statusPath, currentPhase2Payload);
    }
  } finally {
    if (hb2) clearInterval(hb2);
  }

  return { testedNow, lastReportAt };
}

export async function runCycle(
  baseDir,
  {
    researchMs = Number(process.env.LAB_RESEARCH_MS || 45_000),
    useBrowserFallback = true,
    includeKazeBaseline = true,
    log = console.log,
    shouldStop = () => false,
  } = {},
) {
  const db = openLabDb(path.join(baseDir, "data", "lab.db"));
  const statusPath = path.join(baseDir, "data", "status.json");
  const captureDir = path.join(baseDir, "captures");
  const reportDir = path.join(baseDir, "reports");
  const geminiKey = process.env.GEMINI_API_KEY || "";

  syncSeedsFromFile(db, path.join(baseDir, "seeds.json"));
  const cycle = startOrResumeCycle(db, { researchDurationMs: researchMs });

  let lastReportAt = "";
  try {
    lastReportAt = JSON.parse(fs.readFileSync(path.join(reportDir, "ranking.json"), "utf8")).generatedAt || "";
  } catch {}

  let researchStats = { elapsedMs: 0, reposFound: 0, queuedAnime: 0, queuedManga: 0 };
  if (cycle.phase === "phase1_research") {
    writeWorkerStatus(statusPath, {
      phase: "fase1_investigacion",
      phaseNumber: 1,
      phaseTitle: "🟢 Fase 1 · Investigando APIs y repositorios en GitHub",
      detail: "Organizando hallazgos en cola de Anime y Manga…",
      phaseEndsAt: cycle.researchEndsAt,
      progressPct: 8,
      cycleCount: cycle.cycleNumber,
      queueSummary: "Poblando cola…",
      lastReportAt,
    });

    researchStats = await runTimedResearchPhase(db, {
      cycleId: cycle.id,
      durationMs: researchMs,
      endsAtIso: cycle.researchEndsAt,
      log,
      shouldStop: () => {
        if (shouldStop()) return true;
        // Permitir salto manual a Fase 2 desde UI /api/control
        const fresh = db.prepare("SELECT phase FROM cycles WHERE id = ?").get(cycle.id);
        return fresh?.phase === "phase2_verify";
      },
      onProgress: async ({ step, elapsedMs, remainingMs, queuedAnime, queuedManga }) => {
        const totalDur = Math.max(1000, elapsedMs + remainingMs);
        writeWorkerStatus(statusPath, {
          phase: "fase1_investigacion",
          phaseNumber: 1,
          phaseTitle: "🟢 Fase 1 · Investigando APIs y repositorios en GitHub",
          detail: step,
          phaseEndsAt: cycle.researchEndsAt,
          progressPct: Math.min(98, Math.max(5, Math.round((elapsedMs / totalDur) * 100))),
          cycleCount: cycle.cycleNumber,
          queueSummary: `Cola: ${queuedAnime} anime · ${queuedManga} manga`,
          lastReportAt,
        });
      },
    });

    const rep1 = writeReports(db, reportDir);
    lastReportAt = rep1.generatedAt;
    updateCyclePhase(db, cycle.id, "phase2_verify");
  }

  // Fase 2: comprobar 100% de la cola investigada antes de volver a Fase 1
  const phase2Stats = await drainVerificationQueue(db, {
    cycleId: cycle.id,
    cycleCount: cycle.cycleNumber,
    captureDir,
    reportDir,
    statusPath,
    geminiKey,
    useBrowserFallback,
    shouldStop,
  });
  lastReportAt = phase2Stats.lastReportAt || lastReportAt;

  // Referencia actual de KAZE para contrastar externos en el ranking
  if (includeKazeBaseline && !shouldStop()) {
    const baseline = await probeCurrentAnimeBaseline(captureDir, geminiKey);
    for (const p of baseline) insertProbe(db, p);
  }

  pruneOldCaptures(captureDir);
  const current = getRanking(db);
  const animeList = [...current.probes.filter((p) => p.category === "anime")].sort((a, b) => (b.total_score || 0) - (a.total_score || 0));
  const mangaList = [...current.probes.filter((p) => p.category === "manga")].sort((a, b) => (b.total_score || 0) - (a.total_score || 0));
  recordDailySnapshot(db, {
    reposCount: current.stats.totalRepos,
    animeProbes: animeList.length,
    mangaProbes: mangaList.length,
    bestAnime: animeList[0] ? `${animeList[0].target_name} (${animeList[0].total_score})` : "",
    bestManga: mangaList[0] ? `${mangaList[0].target_name} (${mangaList[0].total_score})` : "",
    summary: `Cola 100% verificada (${phase2Stats.testedNow} ítems)`,
  });

  const ranking = writeReports(db, reportDir);
  lastReportAt = ranking.generatedAt;
  if (!shouldStop() && getQueueOverview(db, cycle.id).pending === 0) {
    updateCyclePhase(db, cycle.id, "completed");
  }

  writeWorkerStatus(statusPath, {
    phase: "fase2_comprobacion",
    phaseNumber: 2,
    phaseTitle: "🟡 Fase 2 · Cola 100% comprobada y ranking actualizado",
    detail: `Ciclo #${cycle.cycleNumber} completado (${phase2Stats.testedNow} fuentes probadas).`,
    progressPct: 100,
    cycleCount: cycle.cycleNumber,
    queueSummary: `${ranking.queue.verified}/${ranking.queue.total} validados`,
    lastReportAt,
  });

  db.close();
  return { researchStats, phase2Stats, ranking };
}

export async function runContinuousDaemon(
  baseDir,
  {
    researchMs = Number(process.env.LAB_RESEARCH_MS || 900_000),
    pauseMs = Number(process.env.LAB_PAUSE_MS || 60_000),
    useBrowserFallback = process.env.LAB_USE_BROWSER !== "0",
    log = console.log,
  } = {},
) {
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const statusPath = path.join(baseDir, "data", "status.json");
  log(`[provider-lab-daemon-v2] Iniciado 24/7 (Fase1=${Math.round(researchMs / 60000)}m, pausa=${Math.round(pauseMs / 1000)}s, browser=${useBrowserFallback})`);

  while (!stopped) {
    let lastCycleNum = 1;
    let lastReportAt = "";
    try {
      const out = await runCycle(baseDir, {
        researchMs,
        useBrowserFallback,
        includeKazeBaseline: true,
        log,
        shouldStop: () => stopped,
      });
      lastCycleNum = out.ranking.days?.[0]?.day_number || 1;
      lastReportAt = out.ranking.generatedAt;
      log(`[daemon-v2] Ciclo completado: ${out.phase2Stats.testedNow} ítems comprobados, repos=${out.ranking.stats.totalRepos}`);
    } catch (err) {
      log("[daemon-v2] Error recuperable:", err?.message || err);
    }

    if (stopped) break;

    await sleepWithHeartbeat(
      pauseMs,
      statusPath,
      {
        phase: "pausa_corta",
        phaseNumber: 0,
        phaseTitle: "🔵 En espera breve antes de nueva Fase 1 (15m)",
        detail: "Ranking guardado · Próxima ronda de investigación profunda en GitHub",
        progressPct: 100,
        cycleCount: lastCycleNum,
        lastReportAt,
      },
      () => stopped,
    );
  }
}
