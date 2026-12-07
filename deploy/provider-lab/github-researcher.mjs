// Investigador profundo de Fase 1 (~15 minutos):
// Prioriza APIs REST, addons Stremio, extractores y árboles de código en GitHub antes que webs sueltas.
// Llena la cola persistente `verification_queue` organizada por Anime y Manga.
import { enqueueVerificationItem, listSeeds, upsertRepo } from "./db.mjs";
import { CURATED_EXTERNAL_ANIME, CURATED_EXTERNAL_MANGA, providerLabelFromUrl } from "./deep-extractor.mjs";
import { extractEndpoints, isRelevantRepo, runGithubDiscovery } from "./github-discovery.mjs";

const CODE_HINT_FILES_RE = /(?:src|providers?|extractors?|routes?|api|plugins?|extensions?|lib)\/.*\.(?:ts|js|mjs|py|kt|json)$/i;
const API_ROUTE_RE = /\/(?:anime|manga|watch|episode|chapters?|stream|search|meta\/anilist|api\/v\d|manifest\.json)\b/i;
const NOISE_URL_RE = /kartoons\.to|drive\.google|demolab\.com|openai\.com|note\.com|iptc\.org|torbox|torrentio|github\.io\/.*add/i;

function ghHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "Kaze-Provider-Lab/2.0",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** Clasifica un repositorio/hallazgo para dar prioridad a APIs > Stremio > Extractores > Sitios web. */
export function classifyDiscoveryKind(repoMeta = {}, endpoints = [], treeInsights = {}) {
  const manifestUrls = treeInsights.manifestUrls || [];
  const apiPatterns = treeInsights.apiPatterns || [];
  const joined = `${repoMeta.full_name || ""} ${repoMeta.description || ""} ${endpoints.join(" ")}`.toLowerCase();

  if (manifestUrls.length > 0 || /manifest\.json/i.test(joined) || /stremio/.test(joined)) return "stremio";
  if (apiPatterns.length > 0 || /\b(api|consumet|aniwatch|hianime|jikan|rest|graphql|swagger|openapi)\b/.test(joined)) return "api";
  if (/\b(extension|aniyomi|mihon|mangayomi|cloudstream|scraper|extractor|plugin)\b/.test(joined)) return "extractor";
  return "web";
}

/** Inspecciona árbol de código del repositorio en GitHub + package.json para detectar endpoints y rutas API reales. */
export async function inspectRepoCodeTree(fullName, branch = "main", token = "") {
  const apiPatterns = [];
  const manifestUrls = [];
  const sourceBaseUrls = [];

  // 1) Intentar leer package.json directamente vía raw.githubusercontent (sin gastar cuota Search API)
  const pkgText = await fetch(`https://raw.githubusercontent.com/${fullName}/${branch}/package.json`, {
    signal: AbortSignal.timeout(7000),
  })
    .then((r) => (r.ok ? r.text() : ""))
    .catch(() => "");
  if (pkgText) {
    for (const ep of extractEndpoints(pkgText)) {
      if (/manifest\.json/i.test(ep)) manifestUrls.push(ep);
      else sourceBaseUrls.push(ep);
    }
  }

  // 2) Inspeccionar árbol de archivos (respetando cuota GitHub)
  const treeRes = await fetch(`https://api.github.com/repos/${fullName}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
    headers: ghHeaders(token),
    signal: AbortSignal.timeout(9000),
  }).catch(() => null);

  if (treeRes?.ok) {
    const treeJson = await treeRes.json().catch(() => null);
    const codePaths = (treeJson?.tree || [])
      .filter((t) => t.type === "blob" && CODE_HINT_FILES_RE.test(t.path))
      .slice(0, 6)
      .map((t) => t.path);

    for (const relPath of codePaths) {
      const code = await fetch(`https://raw.githubusercontent.com/${fullName}/${branch}/${relPath}`, {
        signal: AbortSignal.timeout(7000),
      })
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => "");
      if (!code) continue;
      for (const m of code.matchAll(new RegExp(API_ROUTE_RE.source, "gi"))) {
        if (!apiPatterns.includes(m[0])) apiPatterns.push(m[0]);
      }
      for (const ep of extractEndpoints(code)) {
        if (/manifest\.json/i.test(ep)) manifestUrls.push(ep);
        else if (!sourceBaseUrls.includes(ep)) sourceBaseUrls.push(ep);
      }
    }
  }

  const repoKind = manifestUrls.length ? "stremio" : apiPatterns.length ? "api" : sourceBaseUrls.length ? "extractor" : "scraper";
  return {
    apiPatterns: apiPatterns.slice(0, 12),
    manifestUrls: [...new Set(manifestUrls)].slice(0, 6),
    sourceBaseUrls: sourceBaseUrls.slice(0, 15),
    repoKind,
    rateRemaining: Number(treeRes?.headers.get("x-ratelimit-remaining") ?? 30),
  };
}

/** Fase 1 cronometrada (~15 min): descubre APIs/repos GitHub, inspecciona código y encola TODO en Anime y Manga. */
export async function runTimedResearchPhase(
  db,
  {
    cycleId,
    durationMs = Number(process.env.LAB_RESEARCH_MS || 900_000),
    endsAtIso = "",
    token = process.env.GITHUB_TOKEN || "",
    log = console.log,
    onProgress = null,
    shouldStop = () => false,
  } = {},
) {
  const startedMs = Date.now();
  const endsMs = endsAtIso ? Date.parse(endsAtIso) : startedMs + durationMs;
  const queries = listSeeds(db, "query");
  let cursor = 0;
  let queuedAnime = 0;
  let queuedManga = 0;
  let reposFound = 0;
  const inspectedTrees = new Set();

  // Siempre encolar fuentes externas verificables curadas al inicio de la cola (Anime + Manga)
  for (const a of CURATED_EXTERNAL_ANIME) {
    enqueueVerificationItem(db, {
      cycleId,
      category: "anime",
      kind: "extractor",
      targetName: a.targetName,
      repoFullName: "curated/external-anime",
      url: a.baseUrl,
      metadata: { preferredHost: a.preferredHost },
    });
    queuedAnime++;
  }
  for (const m of CURATED_EXTERNAL_MANGA) {
    enqueueVerificationItem(db, {
      cycleId,
      category: "manga",
      kind: "extractor",
      targetName: m.targetName,
      repoFullName: "curated/external-manga",
      url: m.baseUrl,
      metadata: {},
    });
    queuedManga++;
  }
  enqueueVerificationItem(db, {
    cycleId,
    category: "manga",
    kind: "api",
    targetName: "MangaDex API (ES/EN Referencia)",
    repoFullName: "MangaDex/API",
    url: "https://api.mangadex.org/",
    metadata: { adapter: "mangadex" },
  });
  queuedManga++;

  // Semillas extra por URL manual
  for (const u of listSeeds(db, "url")) {
    enqueueVerificationItem(db, {
      cycleId,
      category: u.category || "anime",
      kind: "web",
      targetName: u.label || u.value,
      repoFullName: "manual/seed",
      url: u.value,
    });
    if (u.category === "manga") queuedManga++;
    else queuedAnime++;
  }

  let round = 0;
  let lastStepMsg = "Investigando APIs y árboles de código en GitHub…";
  const hbTimer = onProgress
    ? setInterval(() => {
        onProgress({
          step: lastStepMsg,
          elapsedMs: Date.now() - startedMs,
          remainingMs: Math.max(0, endsMs - Date.now()),
          queuedAnime,
          queuedManga,
        }).catch?.(() => {});
      }, 5000)
    : null;

  try {
    while (Date.now() < endsMs && !shouldStop()) {
      round++;
      const remainingSec = Math.max(0, Math.round((endsMs - Date.now()) / 1000));
      lastStepMsg = `Ronda GitHub #${round} (APIs y repos) · quedan ${Math.floor(remainingSec / 60)}m ${remainingSec % 60}s`;
      if (onProgress) {
        await onProgress({
          step: lastStepMsg,
          elapsedMs: Date.now() - startedMs,
          remainingMs: Math.max(0, endsMs - Date.now()),
          queuedAnime,
          queuedManga,
        });
      }

      const ghOut = await runGithubDiscovery(db, {
        token,
        log,
        maxQueries: Math.min(3, Math.max(1, queries.length)),
        queryCursor: cursor,
        includeSeeds: round === 1,
        onProgress: async ({ step }) => {
          lastStepMsg = step;
          if (onProgress) {
            await onProgress({
              step,
              elapsedMs: Date.now() - startedMs,
              remainingMs: Math.max(0, endsMs - Date.now()),
              queuedAnime,
              queuedManga,
            });
          }
        },
      });
      cursor = ghOut.nextCursor ?? 0;
      reposFound += ghOut.saved || 0;

      // Inspeccionar árbol de código de los repos mejor puntuados todavía no escaneados en este ciclo
      const topRepos = db.prepare("SELECT * FROM repos ORDER BY score DESC, stars DESC LIMIT 40").all();
      for (const row of topRepos) {
        if (Date.now() >= endsMs || shouldStop()) break;
        const endpoints = JSON.parse(row.endpoints_json || "[]").filter((u) => !NOISE_URL_RE.test(u));
        if (!isRelevantRepo({ full_name: row.full_name, description: row.description }, "")) continue;

        let treeInsights = { apiPatterns: [], manifestUrls: [], sourceBaseUrls: [], rateRemaining: 15 };
        if (!inspectedTrees.has(row.full_name)) {
          inspectedTrees.add(row.full_name);
          lastStepMsg = `Analizando código fuente en GitHub: ${row.full_name}`;
          treeInsights = await inspectRepoCodeTree(row.full_name, row.default_branch || "main", token).catch(() => treeInsights);
          const mergedEndpoints = [...new Set([...treeInsights.manifestUrls, ...endpoints, ...treeInsights.sourceBaseUrls])].slice(0, 35);
          if (mergedEndpoints.length > endpoints.length) {
            upsertRepo(db, {
              fullName: row.full_name,
              category: row.category,
              url: row.url,
              description: row.description,
              stars: row.stars,
              pushedAt: row.pushed_at,
              defaultBranch: row.default_branch,
              languages: JSON.parse(row.languages_json || "[]"),
              endpoints: mergedEndpoints,
              topics: JSON.parse(row.topics_json || "[]"),
              hints: JSON.parse(row.hints_json || "{}"),
              score: Math.min(100, (row.score || 0) + (treeInsights.apiPatterns.length ? 8 : 0)),
              notes: `${row.notes}${treeInsights.apiPatterns.length ? " · API rutas detectadas" : ""}`,
            });
          }
          // Respetar cuota GitHub si queda poco límite
          if (treeInsights.rateRemaining <= 5) {
            lastStepMsg = `Esperando cuota GitHub tras analizar ${row.full_name}…`;
            await new Promise((r) => setTimeout(r, 15_000));
          }
        }

        const kind = classifyDiscoveryKind(row, endpoints, treeInsights);
        const allUrls = [...new Set([...treeInsights.manifestUrls, ...endpoints, ...treeInsights.sourceBaseUrls])].filter((u) => !NOISE_URL_RE.test(u));
        for (const u of allUrls.slice(0, 4)) {
          enqueueVerificationItem(db, {
            cycleId,
            category: row.category === "manga" ? "manga" : "anime",
            kind: /manifest\.json/i.test(u) ? "stremio" : kind,
            targetName: `${providerLabelFromUrl(u)} (${row.full_name.split("/")[1] || row.full_name})`,
            repoFullName: row.full_name,
            url: u,
            metadata: { apiPatterns: treeInsights.apiPatterns },
          });
          if (row.category === "manga") queuedManga++;
          else queuedAnime++;
        }
      }

      // Pausa ligera entre rondas dentro de la ventana de 15 min para no saturar APIs
      const sleepChunk = Math.min(20_000, Math.max(0, endsMs - Date.now()));
      const sleepUntil = Date.now() + sleepChunk;
      while (Date.now() < sleepUntil && !shouldStop()) {
        lastStepMsg = `Organizando cola (${queuedAnime} anime · ${queuedManga} manga) · investigando en GitHub…`;
        await new Promise((r) => setTimeout(r, Math.min(5000, Math.max(200, sleepUntil - Date.now()))));
      }
    }
  } finally {
    if (hbTimer) clearInterval(hbTimer);
  }

  return {
    elapsedMs: Date.now() - startedMs,
    reposFound,
    queuedAnime,
    queuedManga,
  };
}
