// Servidor web autenticado (tras Caddy) con proxy seguro /api/proxy-media (MP4/HLS/Manga) y controles /api/control.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getProbeById, openLabDb, updateCyclePhase, upsertSeed } from "./db.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.join(DIR, ".env"));
} catch {}

const PORT = Number(process.env.LAB_PORT || 4100);
const BIND = process.env.LAB_BIND || "127.0.0.1";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function isPrivateOrLoopbackHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".local")) return true;
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|::1|fc00:|fe80:)/.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function parentDomain(host) {
  const parts = String(host || "").toLowerCase().split(".").filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join(".") : host;
}

/** Valida contra SSRF que el proxy solo acceda al stream registrado en `probes` o a segmentos HLS de su mismo CDN. */
export function resolveSafeProxyTarget(probeRow, requestedTarget = "") {
  if (!probeRow?.media_url) return null;
  try {
    const base = new URL(probeRow.media_url);
    if (!/^https?:$/.test(base.protocol) || isPrivateOrLoopbackHost(base.hostname)) return null;

    if (!requestedTarget) {
      return { targetUrl: base.href, headers: probeRow.headers || {} };
    }
    const target = new URL(requestedTarget, base);
    if (!/^https?:$/.test(target.protocol) || isPrivateOrLoopbackHost(target.hostname)) return null;
    if (parentDomain(target.hostname) !== parentDomain(base.hostname)) return null;

    return { targetUrl: target.href, headers: probeRow.headers || {} };
  } catch {
    return null;
  }
}

async function handleProxyMedia(req, res, urlObj) {
  const probeId = urlObj.searchParams.get("probeId");
  const requestedTarget = urlObj.searchParams.get("target") || "";
  if (!probeId) {
    res.writeHead(400).end("Missing probeId");
    return;
  }

  const db = openLabDb(path.join(DIR, "data", "lab.db"));
  const probe = getProbeById(db, probeId);
  db.close();

  const resolved = resolveSafeProxyTarget(probe, requestedTarget);
  if (!resolved) {
    res.writeHead(403).end("Target not allowed");
    return;
  }

  const fwdHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    ...(resolved.headers || {}),
  };
  if (req.headers.range) fwdHeaders.Range = req.headers.range;

  const up = await fetch(resolved.targetUrl, { headers: fwdHeaders, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!up || (!up.ok && up.status !== 206)) {
    res.writeHead(up?.status || 502).end("Upstream media unavailable");
    return;
  }

  const ct = (up.headers.get("content-type") || "application/octet-stream").toLowerCase();
  if (ct.includes("mpegurl") || /\.m3u8(\?|$)/i.test(resolved.targetUrl)) {
    const text = await up.text();
    const rewritten = text
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return line;
        try {
          const abs = new URL(trimmed, resolved.targetUrl).href;
          return `/api/proxy-media?probeId=${encodeURIComponent(probeId)}&target=${encodeURIComponent(abs)}`;
        } catch {
          return line;
        }
      })
      .join("\n");
    res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8", "Cache-Control": "no-store" });
    res.end(rewritten);
    return;
  }

  const outHeaders = {
    "Content-Type": ct,
    "Accept-Ranges": up.headers.get("accept-ranges") || "bytes",
    "Cache-Control": "no-store",
  };
  const cr = up.headers.get("content-range");
  const cl = up.headers.get("content-length");
  if (cr) outHeaders["Content-Range"] = cr;
  if (cl) outHeaders["Content-Length"] = cl;

  res.writeHead(up.status, outHeaders);
  if (up.body) {
    const reader = up.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
  }
  res.end();
}

async function handleControl(req, res) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 32_768) {
      res.writeHead(413).end("Payload too large");
      return;
    }
  }
  let body = {};
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    res.writeHead(400).end("Invalid JSON");
    return;
  }

  const db = openLabDb(path.join(DIR, "data", "lab.db"));
  try {
    if (body.action === "add-seed" && body.value) {
      upsertSeed(db, {
        category: body.category === "manga" ? "manga" : "anime",
        kind: ["repo", "query", "url"].includes(body.kind) ? body.kind : "url",
        value: String(body.value),
        label: String(body.label || "Manual UI"),
      });
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (body.action === "force-phase2") {
      const open = db.prepare("SELECT id FROM cycles WHERE finished_at = '' ORDER BY id DESC LIMIT 1").get();
      if (open) {
        db.prepare("UPDATE cycles SET research_ends_at = ? WHERE id = ?").run(new Date().toISOString(), open.id);
        updateCyclePhase(db, open.id, "phase2_verify");
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(400).end("Unsupported action");
  } finally {
    db.close();
  }
}

export function createLabServer() {
  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const urlPath = urlObj.pathname;

    if (urlPath === "/api/proxy-media") {
      await handleProxyMedia(req, res, urlObj).catch(() => {
        if (!res.headersSent) res.writeHead(502).end("Proxy error");
      });
      return;
    }
    if (urlPath === "/api/control" && req.method === "POST") {
      await handleControl(req, res);
      return;
    }
    if (urlPath === "/status.json") {
      const statusPath = path.join(DIR, "data", "status.json");
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, no-cache" });
      if (!fs.existsSync(statusPath)) {
        res.end(
          JSON.stringify({
            phase: "fase1_investigacion",
            phaseNumber: 1,
            phaseTitle: "🟢 Fase 1 · Iniciando investigación 15m…",
            detail: "Esperando primer latido del trabajador",
            progressPct: 10,
            cycleCount: 1,
            lastHeartbeat: new Date().toISOString(),
          }),
        );
        return;
      }
      fs.createReadStream(statusPath).pipe(res);
      return;
    }

    let filePath;
    if (urlPath === "/" || urlPath === "/index.html") {
      filePath = path.join(DIR, "reports", "index.html");
    } else if (urlPath === "/ranking.json" || urlPath === "/ranking.md") {
      filePath = path.join(DIR, "reports", urlPath.slice(1));
    } else if (urlPath.startsWith("/captures/")) {
      const safeName = path.basename(urlPath.slice("/captures/".length));
      filePath = path.join(DIR, "captures", safeName);
    } else {
      res.writeHead(404).end("Not found");
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Reporte aún generándose.");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
    fs.createReadStream(filePath).pipe(res);
  });
}

if (!process.env.VITEST) {
  const server = createLabServer();
  server.listen(PORT, BIND, () => {
    console.log(`[provider-lab-web] http://${BIND}:${PORT}`);
  });
}
