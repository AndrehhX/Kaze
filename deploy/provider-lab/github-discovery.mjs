// Descubridor automático de repositorios e índices de extensiones en GitHub (anime y manga)
// con filtro estricto anti-ruido (sin películas, TV/IPTV, convertidores de Kindle, etc.).
import { listSeeds, upsertRepo } from "./db.mjs";

const IGNORE_DOMAINS = new Set([
  "github.com",
  "raw.githubusercontent.com",
  "shields.io",
  "img.shields.io",
  "badgen.net",
  "vercel.com",
  "netlify.com",
  "discord.gg",
  "discord.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "youtu.be",
  "ko-fi.com",
  "patreon.com",
  "buymeacoffee.com",
  "anilist.co",
  "myanimelist.net",
  "npmjs.com",
  "nodejs.org",
  "docker.com",
  "cloudflare.com",
  "fonts.google.com",
  "gnu.org",
  "python.org",
  "apache.org",
  "stremio.com",
  "videolan.org",
  "bun.sh",
  "mozilla.org",
  "google.com",
  "star-history.com",
  "custom-icon-badges.demolab.com",
  "count.getloli.com",
  "huggingface.co",
  "amazon.com",
  "mobileread.com",
  "humblebundleinc.sjv.io",
  "intradeus.github.io",
  "keiyoushi.github.io",
  "drive.google.com",
  "docs.google.com",
  "demolab.com",
  "readme-typing-svg.demolab.com",
  "kartoons.to",
  "openai.com",
  "developers.openai.com",
  "note.com",
  "iptc.org",
  "torrentio.strem.fun",
  "api.torbox.app",
  "kr-42.github.io",
  "addons.mozilla.org",
  "microsoftedge.microsoft.com",
  "fastapi.tiangolo.com",
  "developer.themoviedb.org",
  "stremio.github.io",
  "uhdmovies.ceo",
  "anikehai.vercel.app",
]);

const RELEVANCE_RE =
  /\b(anime|manga|manhwa|manhua|aniyomi|mihon|keiyoushi|consumet|aniwatch|hianime|miruro|animeflv|latanime|jkanime|monoschinos|tioanime|mangadex|mangapill|weebcentral|olympus|lectortmo|manhwaweb|inmanga|stremio|cloudstream|sora|henaojara|kaze|orunei|verani|hls|m3u8)\b/i;

const NOISE_REPO_RE =
  /gnula|pelis|peliculas|cuevana|cinecalidad|doramas?|novelas?|iptv|live[-_]?tv|lacartoons|kindle|comic[-_]?converter|\bkcc\b|subtitulos|onepace|stream[-_]?goat|mhdflix|fanpelis|hackstore|locopelis|cine24h|mangareader|recap|translate|\bocr\b|nano-?banana|comfyui|4-koma|kino\.app|kartoons/i;

const INDEX_ENTRY_NOISE_RE =
  /\b(pelis|cuevana|cine|dorama|novela|lacartoons|locopelis|mhdflix|fanpelis|flixlatam|gnula|hackstore|homecine|metroseries|pandrama|serieskao|zona-?leros|verpelis|verseries|hentai|nsfw|xxx|nhentai)\b/i;

function ghHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "Kaze-Provider-Lab/1.0",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** Verifica si el repositorio trata realmente sobre extracción/APIs de anime o manga (sin ruido). */
export function isRelevantRepo(meta, readmeText = "") {
  const fullName = meta.full_name || "";
  const desc = meta.description || "";
  if (NOISE_REPO_RE.test(fullName) || NOISE_REPO_RE.test(desc)) return false;
  const haystack = `${fullName}\n${desc}\n${(meta.topics || []).join(" ")}\n${readmeText.slice(0, 4000)}`;
  return RELEVANCE_RE.test(haystack);
}

/** Extrae URLs candidatas a APIs/proveedores desde un README o texto, filtrando insignias/redes/docs. */
export function extractEndpoints(text) {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s)"'`<>[\]]*)?/g) ?? [];
  const seen = new Set();
  const out = [];
  for (const raw of matches) {
    const clean = raw.replace(/[.,;:!?]+$/, "");
    try {
      const u = new URL(clean);
      const host = u.hostname.toLowerCase();
      if ([...IGNORE_DOMAINS].some((d) => host === d || host.endsWith("." + d))) continue;
      if (/\.(png|jpg|jpeg|gif|svg|webp|ico|license|md|apk|zip)$/i.test(u.pathname)) continue;
      if (NOISE_REPO_RE.test(host)) continue;
      const base = `${u.protocol}//${host}${u.pathname === "/" ? "" : u.pathname}`;
      if (!seen.has(base)) {
        seen.add(base);
        out.push(base);
      }
    } catch {
      // ignorar URLs malformadas
    }
    if (out.length >= 25) break;
  }
  return out;
}

/** Lee índices de extensiones (index.min.json / index.json) publicados en el repo para extraer baseUrls reales. */
async function extractRegistryUrls(fullName, defaultBranch) {
  const candidates = [
    `https://raw.githubusercontent.com/${fullName}/repo/index.min.json`,
    `https://raw.githubusercontent.com/${fullName}/${defaultBranch}/index.json`,
    `https://raw.githubusercontent.com/${fullName}/${defaultBranch}/index.min.json`,
  ];
  const found = [];
  const seen = new Set();

  for (const url of candidates) {
    const data = await fetch(url, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!Array.isArray(data)) continue;

    for (const ext of data) {
      if (Number(ext.nsfw)) continue;
      const lang = String(ext.lang || "").toLowerCase();
      if (lang && !["es", "all", "en", "es-419"].includes(lang)) continue;
      const label = `${ext.name || ""} ${ext.pkg || ""}`;
      if (INDEX_ENTRY_NOISE_RE.test(label)) continue;

      const list = Array.isArray(ext.sources) ? ext.sources : ext.baseUrl ? [{ name: ext.name, baseUrl: ext.baseUrl }] : [];
      for (const s of list) {
        const rawBase = String(s.baseUrl || "").trim();
        if (!/^https?:\/\//i.test(rawBase) || INDEX_ENTRY_NOISE_RE.test(rawBase)) continue;
        if (!seen.has(rawBase)) {
          seen.add(rawBase);
          found.push(rawBase);
        }
      }
    }
    if (found.length) break;
  }
  return found.slice(0, 35);
}

/** Analiza pistas de idioma, calidad (4K/1080p) y menciones de marcas de agua en la documentación del repo. */
export function analyzeRepoText(text) {
  const s = String(text || "").toLowerCase();
  const languages = [];
  if (/\b(latino|es-419|audio latino|espa[ñn]ol latino|doblaje)\b/.test(s)) languages.push("latino");
  if (/\b(castellano|es-es)\b/.test(s)) languages.push("castellano");
  if (/\b(sub\s*espa[ñn]ol|subtitulado|animeflv|jkanime|latanime|tioanime|monoschinos|lectortmo|inmanga|spanish)\b/.test(s)) languages.push("es-sub");
  if (/\b(english|en-us|gogoanime|hianime|aniwatch|mangadex|mangapill|weebcentral)\b/.test(s)) languages.push("en");

  const hints = {
    mentions4k: /\b(4k|2160p|uhd)\b/.test(s),
    mentions1080p: /\b(1080p|full\s*hd|fhd)\b/.test(s),
    mentionsNoWatermark: /\b(no\s*watermark|sin\s*marca|clean\s*raw|bd\s*remux|bluray)\b/.test(s),
    mentionsHlsOrAv1: /\b(m3u8|hls|av1|hevc|x265)\b/.test(s),
    hasApiRoutes: /\/(anime|manga|watch|episode|chapters?|stream|search|manifest\.json)\b/.test(s),
  };
  return { languages, hints };
}

/** Calcula una puntuación 0–100 para priorizar repositorios activos, útiles en español y con endpoints reales. */
export function scoreRepo(repoMeta, languages, endpoints, hints) {
  let score = 0;
  const daysSincePush = repoMeta.pushed_at ? (Date.now() - Date.parse(repoMeta.pushed_at)) / 86_400_000 : 999;
  if (daysSincePush <= 30) score += 28;
  else if (daysSincePush <= 120) score += 20;
  else if (daysSincePush <= 365) score += 10;

  score += Math.min(20, Math.round(Math.log10(Math.max(1, (repoMeta.stargazers_count || 0) + 1)) * 7));
  if (languages.includes("latino")) score += 18;
  else if (languages.includes("es-sub") || languages.includes("castellano")) score += 14;
  else if (languages.includes("en")) score += 5;

  if (hints.mentions4k) score += 8;
  if (hints.mentions1080p) score += 8;
  if (hints.mentionsNoWatermark) score += 8;
  if (hints.mentionsHlsOrAv1) score += 5;
  if (endpoints.length > 0) score += Math.min(10, endpoints.length * 2);
  if (repoMeta.archived) score -= 40;
  return Math.max(0, Math.min(100, score));
}

async function fetchRepoDetails(fullName, category, token, seededMeta = null, enforceRelevance = true) {
  let meta = seededMeta;
  if (!meta) {
    const res = await fetch(`https://api.github.com/repos/${fullName}`, {
      headers: ghHeaders(token),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    meta = await res.json();
  }
  const branch = meta.default_branch || "main";
  const readmeText = await fetch(`https://raw.githubusercontent.com/${meta.full_name}/${branch}/README.md`, {
    signal: AbortSignal.timeout(10_000),
  })
    .then((r) => (r.ok ? r.text() : ""))
    .catch(() => "");

  if (enforceRelevance && !isRelevantRepo(meta, readmeText)) return null;

  const readmeEndpoints = extractEndpoints(readmeText);
  const registryEndpoints = await extractRegistryUrls(meta.full_name, branch);
  const endpoints = [...new Set([...registryEndpoints, ...readmeEndpoints])].slice(0, 35);

  const combined = `${meta.description || ""}\n${(meta.topics || []).join(" ")}\n${readmeText.slice(0, 16_000)}`;
  const { languages, hints } = analyzeRepoText(combined);
  const score = scoreRepo(meta, languages, endpoints, hints);
  const notes = [
    languages.length ? `Idiomas: ${languages.join(", ")}` : "Idioma por confirmar",
    hints.mentions4k ? "4K" : hints.mentions1080p ? "1080p" : null,
    hints.mentionsNoWatermark ? "Sin marca/raw" : null,
    registryEndpoints.length ? `Índice ${registryEndpoints.length} fuentes` : endpoints.length ? `${endpoints.length} URL(s)` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    fullName: meta.full_name,
    category,
    url: meta.html_url,
    description: meta.description || "",
    stars: meta.stargazers_count || 0,
    pushedAt: meta.pushed_at || "",
    defaultBranch: branch,
    languages,
    endpoints,
    topics: meta.topics || [],
    hints,
    score,
    notes,
  };
}

export async function runGithubDiscovery(
  db,
  { token = process.env.GITHUB_TOKEN || "", log = console.log, onProgress = null, maxQueries = 0, queryCursor = 0, includeSeeds = true } = {},
) {
  const queries = listSeeds(db, "query");
  const seedRepos = includeSeeds ? listSeeds(db, "repo") : [];
  const inspected = new Set();
  let saved = 0;

  for (let i = 0; i < seedRepos.length; i++) {
    const s = seedRepos[i];
    const cleanName = s.value.replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "");
    if (!cleanName.includes("/") || inspected.has(cleanName.toLowerCase())) continue;
    inspected.add(cleanName.toLowerCase());
    if (onProgress) await onProgress({ step: `Semilla ${cleanName}`, done: i + 1, total: seedRepos.length + queries.length });
    const item = await fetchRepoDetails(cleanName, s.category, token, null, false).catch(() => null);
    if (item) {
      upsertRepo(db, item);
      saved++;
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  const selectedQueries =
    maxQueries > 0 && queries.length > maxQueries
      ? Array.from({ length: maxQueries }, (_, k) => queries[(queryCursor + k) % queries.length])
      : queries;

  for (let qi = 0; qi < selectedQueries.length; qi++) {
    const q = selectedQueries[qi];
    if (onProgress) {
      await onProgress({
        step: `GitHub (${q.category}): ${q.value}`,
        done: seedRepos.length + qi + 1,
        total: seedRepos.length + selectedQueries.length,
      });
    }
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q.value)}&sort=updated&order=desc&per_page=10`;
    const res = await fetch(url, { headers: ghHeaders(token), signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (!res?.ok) {
      log(`[github] búsqueda omitida (${res?.status ?? "red"}): ${q.value}`);
      await new Promise((r) => setTimeout(r, 8000));
      continue;
    }
    const data = await res.json().catch(() => ({ items: [] }));
    for (const meta of data.items || []) {
      if (meta.archived || inspected.has(meta.full_name.toLowerCase())) continue;
      inspected.add(meta.full_name.toLowerCase());
      const item = await fetchRepoDetails(meta.full_name, q.category, token, meta, true).catch(() => null);
      if (item) {
        upsertRepo(db, item);
        saved++;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    await new Promise((r) => setTimeout(r, token ? 500 : 7000));
  }

  return { inspected: inspected.size, saved, nextCursor: queries.length ? (queryCursor + selectedQueries.length) % queries.length : 0 };
}
