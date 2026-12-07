import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openLabDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS seeds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      category TEXT NOT NULL,
      value TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      added_at TEXT NOT NULL,
      UNIQUE(kind, category, value)
    );
    CREATE TABLE IF NOT EXISTS repos (
      full_name TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      url TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      stars INTEGER NOT NULL DEFAULT 0,
      pushed_at TEXT NOT NULL DEFAULT '',
      default_branch TEXT NOT NULL DEFAULT 'main',
      languages_json TEXT NOT NULL DEFAULT '[]',
      endpoints_json TEXT NOT NULL DEFAULT '[]',
      topics_json TEXT NOT NULL DEFAULT '[]',
      hints_json TEXT NOT NULL DEFAULT '{}',
      score REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      discovered_at TEXT NOT NULL,
      inspected_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS probes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_name TEXT NOT NULL,
      category TEXT NOT NULL,
      source_url TEXT NOT NULL,
      media_url TEXT NOT NULL DEFAULT '',
      http_status INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      bitrate_kbps INTEGER NOT NULL DEFAULT 0,
      fps REAL NOT NULL DEFAULT 0,
      is_upscaled_fake INTEGER NOT NULL DEFAULT 0,
      resolution_label TEXT NOT NULL DEFAULT '',
      video_codec TEXT NOT NULL DEFAULT '',
      audio_codec TEXT NOT NULL DEFAULT '',
      has_watermark INTEGER NOT NULL DEFAULT 0,
      watermark_behavior TEXT NOT NULL DEFAULT '',
      watermark_detail TEXT NOT NULL DEFAULT '',
      apparent_quality TEXT NOT NULL DEFAULT '',
      visual_score REAL NOT NULL DEFAULT 0,
      verdict TEXT NOT NULL DEFAULT '',
      total_score REAL NOT NULL DEFAULT 0,
      screenshots_json TEXT NOT NULL DEFAULT '[]',
      checked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS daily_snapshots (
      day_key TEXT PRIMARY KEY,
      day_number INTEGER NOT NULL,
      repos_count INTEGER NOT NULL DEFAULT 0,
      anime_probes INTEGER NOT NULL DEFAULT 0,
      manga_probes INTEGER NOT NULL DEFAULT 0,
      best_anime TEXT NOT NULL DEFAULT '',
      best_manga TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      recorded_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS endpoint_checks (
      endpoint_url TEXT PRIMARY KEY,
      repo_full_name TEXT NOT NULL,
      category TEXT NOT NULL,
      http_status INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      content_type TEXT NOT NULL DEFAULT '',
      probe_kind TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      is_alive INTEGER NOT NULL DEFAULT 0,
      has_cloudflare INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_number INTEGER NOT NULL,
      phase TEXT NOT NULL,
      started_at TEXT NOT NULL,
      research_ends_at TEXT NOT NULL,
      finished_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS verification_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      kind TEXT NOT NULL,
      target_name TEXT NOT NULL,
      repo_full_name TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      result_summary TEXT NOT NULL DEFAULT '',
      probe_id INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(cycle_id, category, url)
    );
  `);

  // Migración suave si la tabla probes ya existía sin columnas nuevas
  const cols = new Set(db.prepare("PRAGMA table_info(probes)").all().map((c) => c.name));
  if (!cols.has("bitrate_kbps")) db.exec("ALTER TABLE probes ADD COLUMN bitrate_kbps INTEGER NOT NULL DEFAULT 0");
  if (!cols.has("fps")) db.exec("ALTER TABLE probes ADD COLUMN fps REAL NOT NULL DEFAULT 0");
  if (!cols.has("is_upscaled_fake")) db.exec("ALTER TABLE probes ADD COLUMN is_upscaled_fake INTEGER NOT NULL DEFAULT 0");
  if (!cols.has("headers_json")) db.exec("ALTER TABLE probes ADD COLUMN headers_json TEXT NOT NULL DEFAULT '{}'");
  if (!cols.has("audio_tracks_json")) db.exec("ALTER TABLE probes ADD COLUMN audio_tracks_json TEXT NOT NULL DEFAULT '[]'");
  if (!cols.has("raw_evidence_json")) db.exec("ALTER TABLE probes ADD COLUMN raw_evidence_json TEXT NOT NULL DEFAULT '{}'");

  return db;
}

export function upsertSeed(db, { kind, category, value, label = "" }) {
  db.prepare(`
    INSERT INTO seeds (kind, category, value, label, added_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(kind, category, value) DO UPDATE SET label = CASE WHEN excluded.label != '' THEN excluded.label ELSE seeds.label END
  `).run(kind, category, value.trim(), label, new Date().toISOString());
}

export function listSeeds(db, kind = null) {
  if (kind) return db.prepare("SELECT * FROM seeds WHERE kind = ? ORDER BY id ASC").all(kind);
  return db.prepare("SELECT * FROM seeds ORDER BY id ASC").all();
}

export function upsertRepo(db, r) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO repos (
      full_name, category, url, description, stars, pushed_at, default_branch,
      languages_json, endpoints_json, topics_json, hints_json, score, notes,
      discovered_at, inspected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(full_name) DO UPDATE SET
      category = excluded.category,
      description = excluded.description,
      stars = excluded.stars,
      pushed_at = excluded.pushed_at,
      default_branch = excluded.default_branch,
      languages_json = excluded.languages_json,
      endpoints_json = excluded.endpoints_json,
      topics_json = excluded.topics_json,
      hints_json = excluded.hints_json,
      score = excluded.score,
      notes = excluded.notes,
      inspected_at = excluded.inspected_at
  `).run(
    r.fullName,
    r.category,
    r.url,
    r.description || "",
    r.stars || 0,
    r.pushedAt || "",
    r.defaultBranch || "main",
    JSON.stringify(r.languages || []),
    JSON.stringify(r.endpoints || []),
    JSON.stringify(r.topics || []),
    JSON.stringify(r.hints || {}),
    r.score || 0,
    r.notes || "",
    now,
    now,
  );
}

export function insertProbe(db, p) {
  const res = db.prepare(`
    INSERT INTO probes (
      target_name, category, source_url, media_url, http_status, latency_ms,
      width, height, bitrate_kbps, fps, is_upscaled_fake, resolution_label, video_codec, audio_codec,
      has_watermark, watermark_behavior, watermark_detail, apparent_quality,
      visual_score, verdict, total_score, screenshots_json, headers_json, audio_tracks_json, raw_evidence_json, checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    p.targetName,
    p.category,
    p.sourceUrl,
    p.mediaUrl || "",
    p.httpStatus || 0,
    p.latencyMs || 0,
    p.width || 0,
    p.height || 0,
    p.bitrateKbps || 0,
    p.fps || 0,
    p.isUpscaledFake ? 1 : 0,
    p.resolutionLabel || "",
    p.videoCodec || "",
    p.audioCodec || "",
    p.hasWatermark ? 1 : 0,
    p.watermarkBehavior || "",
    p.watermarkDetail || "",
    p.apparentQuality || "",
    p.visualScore || 0,
    p.verdict || "",
    p.totalScore || 0,
    JSON.stringify(p.screenshots || []),
    JSON.stringify(p.headers || {}),
    JSON.stringify(p.audioTracks || []),
    JSON.stringify(p.rawEvidence || {}),
    p.checkedAt || new Date().toISOString(),
  );
  return Number(res.lastInsertRowid);
}

function hydrateProbe(p) {
  return {
    ...p,
    isUpscaledFake: Boolean(p.is_upscaled_fake),
    hasWatermark: Boolean(p.has_watermark),
    screenshots: JSON.parse(p.screenshots_json || "[]"),
    headers: JSON.parse(p.headers_json || "{}"),
    audioTracks: JSON.parse(p.audio_tracks_json || "[]"),
    rawEvidence: JSON.parse(p.raw_evidence_json || "{}"),
  };
}

export function getProbeById(db, probeId) {
  const row = db.prepare("SELECT * FROM probes WHERE id = ?").get(Number(probeId));
  return row ? hydrateProbe(row) : null;
}

export function recordDailySnapshot(db, { reposCount, animeProbes, mangaProbes, bestAnime, bestManga, summary }) {
  const dayKey = new Date().toISOString().slice(0, 10);
  const existing = db.prepare("SELECT day_number FROM daily_snapshots WHERE day_key = ?").get(dayKey);
  const maxDay = db.prepare("SELECT COALESCE(MAX(day_number), 0) AS n FROM daily_snapshots").get().n;
  const dayNumber = existing ? existing.day_number : maxDay + 1;
  db.prepare(`
    INSERT INTO daily_snapshots (day_key, day_number, repos_count, anime_probes, manga_probes, best_anime, best_manga, summary, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day_key) DO UPDATE SET
      repos_count = excluded.repos_count,
      anime_probes = excluded.anime_probes,
      manga_probes = excluded.manga_probes,
      best_anime = excluded.best_anime,
      best_manga = excluded.best_manga,
      summary = excluded.summary,
      recorded_at = excluded.recorded_at
  `).run(dayKey, dayNumber, reposCount, animeProbes, mangaProbes, bestAnime || "", bestManga || "", summary || "", new Date().toISOString());
}

export function upsertEndpointCheck(db, c) {
  db.prepare(`
    INSERT INTO endpoint_checks (
      endpoint_url, repo_full_name, category, http_status, latency_ms,
      content_type, probe_kind, note, is_alive, has_cloudflare, checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint_url) DO UPDATE SET
      repo_full_name = excluded.repo_full_name,
      category = excluded.category,
      http_status = excluded.http_status,
      latency_ms = excluded.latency_ms,
      content_type = excluded.content_type,
      probe_kind = excluded.probe_kind,
      note = excluded.note,
      is_alive = excluded.is_alive,
      has_cloudflare = excluded.has_cloudflare,
      checked_at = excluded.checked_at
  `).run(
    c.endpointUrl,
    c.repoFullName,
    c.category || "anime",
    c.httpStatus || 0,
    c.latencyMs || 0,
    c.contentType || "",
    c.probeKind || "",
    c.note || "",
    c.isAlive ? 1 : 0,
    c.hasCloudflare ? 1 : 0,
    c.checkedAt || new Date().toISOString(),
  );
}

export function getEndpointCheckMap(db) {
  const map = new Map();
  for (const row of db.prepare("SELECT endpoint_url, checked_at FROM endpoint_checks").all()) {
    map.set(row.endpoint_url, row.checked_at);
  }
  return map;
}

export function purgeNoiseData(db, noiseRegex) {
  const rx = noiseRegex instanceof RegExp ? noiseRegex : new RegExp(noiseRegex, "i");
  for (const r of db.prepare("SELECT full_name, description FROM repos").all()) {
    if (rx.test(`${r.full_name} ${r.description}`)) {
      db.prepare("DELETE FROM repos WHERE full_name = ?").run(r.full_name);
      db.prepare("DELETE FROM endpoint_checks WHERE repo_full_name = ?").run(r.full_name);
    }
  }
  for (const e of db.prepare("SELECT endpoint_url FROM endpoint_checks").all()) {
    if (rx.test(e.endpoint_url)) db.prepare("DELETE FROM endpoint_checks WHERE endpoint_url = ?").run(e.endpoint_url);
  }
  // Eliminar viejos baselines sin etiqueta "Referencia" y fallos de Zilla directo bloqueados por CDN
  db.prepare("DELETE FROM probes WHERE target_name IN ('KAZE Sub (AnimeAV1/Zilla)', 'KAZE Latino (Fast MP4)', 'AnimeAV1 Directo · Zilla (Zilla Networks)', 'AnimeAV1 Directo · MP4Upload (Zilla Networks)')").run();
}

export function startOrResumeCycle(db, { researchDurationMs = 900_000 } = {}) {
  const open = db.prepare("SELECT * FROM cycles WHERE finished_at = '' ORDER BY id DESC LIMIT 1").get();
  if (open) {
    // Si el proceso se detuvo dejando un ítem en 'testing', regresarlo a 'pending' para reanudarlo
    db.prepare("UPDATE verification_queue SET status = 'pending', updated_at = ? WHERE cycle_id = ? AND status = 'testing'").run(
      new Date().toISOString(),
      open.id,
    );
    return {
      id: open.id,
      cycleNumber: open.cycle_number,
      phase: open.phase,
      startedAt: open.started_at,
      researchEndsAt: open.research_ends_at,
    };
  }
  const maxNum = db.prepare("SELECT COALESCE(MAX(cycle_number), 0) AS n FROM cycles").get().n;
  const cycleNumber = maxNum + 1;
  const now = new Date();
  const startedAt = now.toISOString();
  const researchEndsAt = new Date(now.getTime() + researchDurationMs).toISOString();
  const res = db
    .prepare("INSERT INTO cycles (cycle_number, phase, started_at, research_ends_at, finished_at) VALUES (?, 'phase1_research', ?, ?, '')")
    .run(cycleNumber, startedAt, researchEndsAt);
  return { id: Number(res.lastInsertRowid), cycleNumber, phase: "phase1_research", startedAt, researchEndsAt };
}

export function updateCyclePhase(db, cycleId, phase) {
  const finishedAt = phase === "completed" ? new Date().toISOString() : "";
  db.prepare("UPDATE cycles SET phase = ?, finished_at = ? WHERE id = ?").run(phase, finishedAt, cycleId);
}

export function enqueueVerificationItem(db, { cycleId, category = "anime", kind = "web", targetName, repoFullName = "", url, metadata = {} }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO verification_queue (cycle_id, category, kind, target_name, repo_full_name, url, metadata_json, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    ON CONFLICT(cycle_id, category, url) DO UPDATE SET
      kind = CASE WHEN excluded.kind IN ('api', 'stremio', 'extractor') THEN excluded.kind ELSE verification_queue.kind END,
      target_name = excluded.target_name,
      metadata_json = excluded.metadata_json,
      updated_at = excluded.updated_at
  `).run(cycleId, category, kind, targetName, repoFullName, url.trim(), JSON.stringify(metadata || {}), now, now);
}

export function claimNextQueueItem(db, cycleId = null) {
  const targetCycle = cycleId || db.prepare("SELECT id FROM cycles WHERE finished_at = '' ORDER BY id DESC LIMIT 1").get()?.id;
  if (!targetCycle) return null;
  const row = db
    .prepare(`
      SELECT * FROM verification_queue
      WHERE cycle_id = ? AND status = 'pending'
      ORDER BY CASE kind WHEN 'api' THEN 1 WHEN 'stremio' THEN 2 WHEN 'extractor' THEN 3 ELSE 4 END ASC, id ASC
      LIMIT 1
    `)
    .get(targetCycle);
  if (!row) return null;
  db.prepare("UPDATE verification_queue SET status = 'testing', updated_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
  return {
    id: row.id,
    cycleId: row.cycle_id,
    category: row.category,
    kind: row.kind,
    targetName: row.target_name,
    repoFullName: row.repo_full_name,
    url: row.url,
    metadata: JSON.parse(row.metadata_json || "{}"),
    status: "testing",
  };
}

export function completeQueueItem(db, id, { status = "verified", resultSummary = "", probeId = /** @type {number | null} */ (null) } = {}) {
  db.prepare("UPDATE verification_queue SET status = ?, result_summary = ?, probe_id = ?, updated_at = ? WHERE id = ?").run(
    status,
    resultSummary,
    probeId,
    new Date().toISOString(),
    id,
  );
}

export function getQueueOverview(db, cycleId = null) {
  const targetCycle =
    cycleId ||
    db.prepare("SELECT id FROM cycles ORDER BY id DESC LIMIT 1").get()?.id;
  if (!targetCycle) return { pending: 0, testing: 0, verified: 0, failed: 0, blocked: 0, total: 0, items: [] };

  const rows = db
    .prepare("SELECT * FROM verification_queue WHERE cycle_id = ? ORDER BY CASE status WHEN 'testing' THEN 1 WHEN 'pending' THEN 2 WHEN 'verified' THEN 3 WHEN 'blocked' THEN 4 ELSE 5 END, id ASC LIMIT 200")
    .all(targetCycle);
  const counts = { pending: 0, testing: 0, verified: 0, failed: 0, blocked: 0, total: rows.length };
  for (const r of rows) {
    if (r.status in counts) counts[r.status]++;
    else counts.failed++;
  }
  return {
    ...counts,
    items: rows.map((r) => ({
      id: r.id,
      cycleId: r.cycle_id,
      category: r.category,
      kind: r.kind,
      targetName: r.target_name,
      repoFullName: r.repo_full_name,
      url: r.url,
      status: r.status,
      resultSummary: r.result_summary,
      probeId: r.probe_id,
      updatedAt: r.updated_at,
    })),
  };
}

export function getRanking(db) {
  const repos = db.prepare(`
    SELECT full_name, category, url, description, stars, pushed_at, languages_json, endpoints_json, hints_json, score, notes, inspected_at
    FROM repos ORDER BY score DESC, stars DESC LIMIT 50
  `).all().map((r) => ({
    ...r,
    languages: JSON.parse(r.languages_json),
    endpoints: JSON.parse(r.endpoints_json),
    hints: JSON.parse(r.hints_json),
  }));

  const probes = db.prepare(`
    SELECT p.* FROM probes p
    INNER JOIN (
      SELECT target_name, category, MAX(id) AS max_id FROM probes GROUP BY target_name, category
    ) latest ON p.id = latest.max_id
    ORDER BY p.total_score DESC, p.checked_at DESC
  `).all().map(hydrateProbe);

  const endpointChecks = db.prepare(`
    SELECT * FROM endpoint_checks
    ORDER BY is_alive DESC, has_cloudflare ASC, latency_ms ASC, checked_at DESC
    LIMIT 60
  `).all().map((e) => ({
    ...e,
    isAlive: Boolean(e.is_alive),
    hasCloudflare: Boolean(e.has_cloudflare),
  }));

  const days = db.prepare("SELECT * FROM daily_snapshots ORDER BY day_number DESC LIMIT 30").all();
  const totalProbes = db.prepare("SELECT COUNT(*) AS n FROM probes").get().n;
  const totalRepos = db.prepare("SELECT COUNT(*) AS n FROM repos").get().n;
  const totalEndpointsChecked = db.prepare("SELECT COUNT(*) AS n FROM endpoint_checks").get().n;
  const queue = getQueueOverview(db);

  return { repos, probes, endpointChecks, days, queue, stats: { totalProbes, totalRepos, totalEndpointsChecked } };
}
