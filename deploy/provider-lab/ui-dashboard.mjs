// Generador del Dashboard Interactivo v2 (KAZE Provider Lab):
// 1) Semáforo 24/7 con cronómetro real de Fase 1 (15m) y cola exacta de Fase 2
// 2) Ranking del Mejor al Peor (Anime + Manga) con botón "▶ Reproducir / Inspeccionar"
// 3) Reproductor integrado HLS.js / MP4 + Visor de Manga + 3 Capturas + Telemetría ffprobe
// 4) Bandeja organizada de Investigación (Cola Anime, Cola Manga, Repos GitHub y Endpoints)

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildHtmlReport({
  repos = [],
  probes = [],
  endpointChecks = [],
  days = [],
  queue = { pending: 0, testing: 0, verified: 0, failed: 0, blocked: 0, total: 0, items: [] },
  generatedAt = "",
  stats = { totalProbes: 0, totalRepos: 0, totalEndpointsChecked: 0 },
}) {
  const animeProbes = [...probes.filter((p) => p.category === "anime")].sort((a, b) => (b.total_score || 0) - (a.total_score || 0));
  const mangaProbes = [...probes.filter((p) => p.category === "manga")].sort((a, b) => (b.total_score || 0) - (a.total_score || 0));
  const animeRepos = repos.filter((r) => r.category === "anime");
  const mangaRepos = repos.filter((r) => r.category === "manga");
  const animeQueue = (queue.items || []).filter((i) => i.category === "anime");
  const mangaQueue = (queue.items || []).filter((i) => i.category === "manga");
  const endpointsCount = repos.reduce((acc, r) => acc + (r.endpoints?.length || 0), 0);
  const currentDay = days[0]?.day_number ?? 1;
  const generatedIso = generatedAt || new Date().toISOString();

  const badge = (p) => {
    if (p.isUpscaledFake) return `<span class="tag warn">4K reescalado</span>`;
    if (p.hasWatermark && String(p.watermark_behavior).includes("persistente")) return `<span class="tag bad">Marca persistente</span>`;
    if (p.hasWatermark) return `<span class="tag warn">${esc(p.watermark_behavior)}</span>`;
    return `<span class="tag ok">${esc(p.watermark_behavior || "Limpio")}</span>`;
  };

  const qBadge = (st) => {
    if (st === "verified") return `<span class="tag ok">Validado</span>`;
    if (st === "testing") return `<span class="tag warn">Probando…</span>`;
    if (st === "pending") return `<span class="tag info">Pendiente</span>`;
    if (st === "blocked") return `<span class="tag warn">Bloqueado CF</span>`;
    return `<span class="tag bad">Sin media</span>`;
  };

  const renderShots = (shots) =>
    (shots || [])
      .map((f) => `<a href="captures/${esc(f)}" target="_blank"><img src="captures/${esc(f)}" alt="Captura" loading="lazy"/></a>`)
      .join("");

  const renderAnimeRows = (list) =>
    list.length
      ? list
          .map((p, idx) => {
            const isRef = String(p.target_name || "").includes("Referencia KAZE");
            const originTag = isRef ? `<span class="tag warn">Ref KAZE</span>` : `<span class="tag ok">Externo</span>`;
            const audioStr = Array.isArray(p.audioTracks) && p.audioTracks.length ? ` · audio: ${p.audioTracks.join(",")}` : "";
            const canPlay = Boolean(p.id && p.media_url);
            const playBtn = canPlay
              ? `<button class="btn-play" onclick="openInspector(${Number(p.id)})">▶ Ver / Probar</button>`
              : "";
            const epLink = p.source_url
              ? `<div class="mono"><a href="${esc(p.source_url)}" target="_blank">${esc(p.source_url.slice(0, 62))}</a></div>`
              : "";
            return `<tr>
              <td><span class="rank-num">#${idx + 1}</span> <span class="score">${p.total_score}</span></td>
              <td><strong>${esc(p.target_name)}</strong> ${originTag}<div class="mono">${esc(p.video_codec || "-")}${esc(audioStr)}</div>${epLink}${playBtn}</td>
              <td>${esc(p.apparent_quality || p.resolution_label || "-")}</td>
              <td>${badge(p)}</td>
              <td>${p.latency_ms} ms</td>
              <td>${esc(p.verdict)}</td>
              <td><div class="shots">${renderShots(p.screenshots)}</div></td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="7" class="sub">Esperando primeras comprobaciones reales de anime…</td></tr>`;

  const renderMangaRows = (list) =>
    list.length
      ? list
          .map((p, idx) => {
            const canView = Boolean(p.id && (p.media_url || p.screenshots?.length));
            const viewBtn = canView ? `<button class="btn-play" onclick="openInspector(${Number(p.id)})">📖 Ver página</button>` : "";
            const chLink = p.source_url
              ? `<div class="mono"><a href="${esc(p.source_url)}" target="_blank">${esc(p.source_url.slice(0, 62))}</a></div>`
              : "";
            return `<tr>
              <td><span class="rank-num">#${idx + 1}</span> <span class="score">${p.total_score}</span></td>
              <td><strong>${esc(p.target_name)}</strong>${chLink}${viewBtn}</td>
              <td>${esc(p.apparent_quality || "-")}</td>
              <td>${badge(p)}</td>
              <td>${p.latency_ms} ms</td>
              <td>${esc(p.verdict)}</td>
              <td><div class="shots">${renderShots(p.screenshots)}</div></td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="7" class="sub">Esperando primeras comprobaciones reales de manga…</td></tr>`;

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>KAZE Provider Lab v2 · Investigación & Reproductor</title>
<style>
  :root{--bg:#090a10;--card:#131624;--line:#23283d;--fg:#eef0f8;--muted:#9aa3b8;--accent:#a855f7;--ok:#22c55e;--warn:#f59e0b;--bad:#ef4444;--cyan:#38bdf8;}
  *{box-sizing:border-box} body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg);line-height:1.45}
  .wrap{max-width:1240px;margin:0 auto;padding:18px 16px 64px}
  header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px;border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:16px}
  h1{margin:0;font-size:1.45rem} .sub{color:var(--muted);font-size:.86rem;margin-top:4px}

  .live-bar{background:linear-gradient(135deg,#121629 0%,#1a122e 100%);border:1px solid #2e3454;border-radius:14px;padding:14px 16px;margin-bottom:18px;box-shadow:0 8px 24px rgb(0 0 0 / .32)}
  .live-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
  .live-left{display:flex;align-items:center;gap:12px;min-width:250px;flex:1}
  .traffic{display:flex;align-items:center;gap:6px;background:#0b0d16;border:1px solid var(--line);padding:6px 10px;border-radius:99px}
  .lamp{width:11px;height:11px;border-radius:50%;background:#2a2f45;opacity:.35;transition:opacity .25s ease}
  .lamp.g.on{background:var(--ok);opacity:1;box-shadow:0 0 10px var(--ok);animation:lampPulse 1.3s ease-in-out infinite}
  .lamp.y.on{background:var(--warn);opacity:1;box-shadow:0 0 10px var(--warn);animation:lampPulse 1.1s ease-in-out infinite}
  .lamp.b.on{background:var(--cyan);opacity:1;box-shadow:0 0 8px var(--cyan)}
  .bot-wrap{position:relative;width:36px;height:36px;display:grid;place-items:center;flex-shrink:0}
  .bot-ring{position:absolute;inset:0;border-radius:50%;border:2px solid rgb(168 85 247 / .25);border-top-color:#a855f7;animation:spin 2.2s linear infinite}
  .bot-body{font-size:1.2rem;animation:botBob 1.1s ease-in-out infinite}
  .live-bar[data-state="pausa_corta"] .bot-ring{border-top-color:var(--cyan);animation-duration:6s}
  .live-title{font-weight:700;font-size:.96rem;color:#fff}
  .live-detail{font-size:.82rem;color:#c7d0e6;margin-top:2px;word-break:break-word}
  .phases{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  .pill{font-size:.75rem;padding:4px 10px;border-radius:99px;border:1px solid var(--line);background:#0f121d;color:var(--muted);font-weight:600}
  .pill.active-1{background:rgb(34 197 94 / .16);border-color:rgb(34 197 94 / .5);color:#86efac}
  .pill.active-2{background:rgb(245 158 11 / .16);border-color:rgb(245 158 11 / .5);color:#fde68a}
  .pill.active-0{background:rgb(56 189 248 / .14);border-color:rgb(56 189 248 / .45);color:#bae6fd}
  .track{position:relative;height:7px;background:#0d0f18;border-radius:99px;overflow:hidden;margin-top:11px;border:1px solid var(--line)}
  .fill{height:100%;width:15%;background:linear-gradient(90deg,#22c55e,#a855f7,#38bdf8);border-radius:99px;transition:width .5s ease}
  .runner{position:absolute;top:0;left:0;height:100%;width:30%;background:linear-gradient(90deg,transparent,rgb(255 255 255 / .45),transparent);animation:slideRun 1.8s linear infinite}
  .live-meta{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;font-size:.76rem;color:var(--muted)}
  .controls{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
  .ctrl-btn{background:#1b2036;color:#e2e8f0;border:1px solid #333b5c;border-radius:8px;padding:5px 10px;font-size:.76rem;cursor:pointer;font-weight:600}
  .ctrl-btn:hover{background:#252c49}

  @keyframes spin{to{transform:rotate(360deg)}}
  @keyframes botBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-2.5px)}}
  @keyframes lampPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.55;transform:scale(.88)}}
  @keyframes slideRun{0%{transform:translateX(-110%)}100%{transform:translateX(360%)}}
  @media (prefers-reduced-motion:reduce){.bot-ring,.bot-body,.lamp,.runner{animation:none !important}}

  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:22px}
  .kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
  .kpi .v{font-size:1.5rem;font-weight:700;color:#fff} .kpi .l{font-size:.74rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
  section{margin-bottom:28px} h2{font-size:1.08rem;margin:0 0 10px;display:flex;align-items:center;gap:8px}
  .box{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:.85rem} th,td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
  th{color:var(--muted);font-weight:600;font-size:.74rem;text-transform:uppercase;background:#101320}
  tr:last-child td{border-bottom:none} a{color:#c084fc;text-decoration:none} a:hover{text-decoration:underline}
  .rank-num{color:var(--muted);font-size:.78rem;font-weight:700;margin-right:4px}
  .score{display:inline-block;min-width:34px;text-align:center;padding:3px 8px;border-radius:99px;background:rgb(168 85 247 / .18);color:#e9d5ff;font-weight:700}
  .tag{display:inline-block;padding:2px 8px;border-radius:99px;font-size:.72rem;font-weight:600;white-space:nowrap}
  .ok{background:rgb(34 197 94 / .16);color:#86efac}.warn{background:rgb(245 158 11 / .18);color:#fcd34d}.bad{background:rgb(239 68 68 / .18);color:#fca5a5}.info{background:rgb(56 189 248 / .15);color:#bae6fd}
  .shots{display:flex;gap:6px;flex-wrap:wrap} .shots img{width:84px;height:48px;object-fit:cover;border-radius:6px;border:1px solid var(--line)}
  .mono{font-family:ui-monospace,monospace;font-size:.76rem;color:var(--muted);word-break:break-all;margin-top:2px}
  .btn-play{margin-top:6px;background:linear-gradient(135deg,#7c3aed,#9333ea);color:#fff;border:none;border-radius:8px;padding:5px 10px;font-size:.76rem;font-weight:600;cursor:pointer}
  .btn-play:hover{filter:brightness(1.12)}

  .tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
  .tab{background:#121523;color:var(--muted);border:1px solid var(--line);border-radius:8px;padding:6px 12px;font-size:.82rem;font-weight:600;cursor:pointer}
  .tab.active{background:#231b3d;border-color:#7c3aed;color:#fff}
  .tab-panel{display:none}.tab-panel.active{display:block}

  /* Modal Reproductor Video + Visor Manga */
  dialog.modal{max-width:960px;width:95vw;background:#10121e;color:var(--fg);border:1px solid #353b5c;border-radius:16px;padding:0;box-shadow:0 24px 60px rgb(0 0 0 / .7)}
  dialog.modal::backdrop{background:rgb(0 0 0 / .78)}
  .m-head{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
  .m-body{padding:16px}
  .m-close{background:#22263c;color:#fff;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;font-weight:700}
  video#labVideo{width:100%;max-height:62vh;background:#000;border-radius:10px}
  img#labMangaImg{max-width:100%;max-height:72vh;display:block;margin:0 auto;border-radius:8px;border:1px solid var(--line)}
  .m-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin:12px 0;font-size:.82rem}
  .m-stat{background:#171a2b;border:1px solid var(--line);border-radius:8px;padding:8px 10px}
  .m-shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:10px}
  .m-shots img{width:100%;height:110px;object-fit:cover;border-radius:8px;border:1px solid var(--line)}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>🧪 KAZE Provider Lab v2</h1>
      <div class="sub">Fase 1 (15 min APIs y GitHub) → Fase 2 (Comprobación 100% cola: ffprobe + capturas + Gemini) → Ranking Mejor a Peor</div>
    </div>
    <div id="reportTime" class="sub">Día ${currentDay} · Generado: ${esc(new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City" }))} (CDMX)</div>
  </header>

  <div id="liveBar" class="live-bar" data-state="fase1_investigacion">
    <div class="live-top">
      <div class="live-left">
        <div class="traffic" title="Semáforo del trabajador 24/7">
          <span id="lampG" class="lamp g on" title="Fase 1: Investigación 15 min"></span>
          <span id="lampY" class="lamp y" title="Fase 2: Comprobación de toda la cola"></span>
          <span id="lampB" class="lamp b" title="Pausa corta"></span>
        </div>
        <div class="bot-wrap" aria-hidden="true">
          <div class="bot-ring"></div>
          <div id="botEmoji" class="bot-body">🤖</div>
        </div>
        <div>
          <div id="liveTitle" class="live-title">Conectando con estado 24/7…</div>
          <div id="liveDetail" class="live-detail">Verificando ciclo activo en VPS 1…</div>
        </div>
      </div>
      <div class="phases">
        <span id="pill1" class="pill active-1">1 · Investigación (15m)</span>
        <span style="color:var(--muted)">→</span>
        <span id="pill2" class="pill">2 · Comprobación (100% Cola)</span>
        <span style="color:var(--muted)">→</span>
        <span id="pill0" class="pill">↻ 24/7</span>
      </div>
    </div>
    <div class="track"><div id="liveFill" class="fill"></div><div class="runner"></div></div>
    <div class="live-meta">
      <span id="liveBeat">Latido: sincronizando…</span>
      <span id="liveCycle">Ciclo #1 · Cola: ${queue.verified}/${queue.total}</span>
    </div>
    <div class="controls">
      <button class="ctrl-btn" onclick="promptAddSeed()">+ Agregar repo/API semilla</button>
      <button class="ctrl-btn" onclick="sendControl('force-phase2')">⏭ Pasar a Fase 2 ahora</button>
    </div>
  </div>

  <div class="grid">
    <div class="kpi"><div class="v">Día ${currentDay}</div><div class="l">Jornada</div></div>
    <div class="kpi"><div class="v" id="kpiRepos">${stats.totalRepos}</div><div class="l">Repos GitHub</div></div>
    <div class="kpi"><div class="v" id="kpiUrls">${endpointsCount}</div><div class="l">APIs / URLs</div></div>
    <div class="kpi"><div class="v" id="kpiQueue">${queue.verified}/${queue.total}</div><div class="l">Cola comprobada</div></div>
    <div class="kpi"><div class="v" id="kpiMeasured">${probes.length}</div><div class="l">En Ranking</div></div>
    <div class="kpi"><div class="v" id="kpiTotal">${stats.totalProbes}</div><div class="l">Pruebas totales</div></div>
  </div>

  <section>
    <h2>🎬 Ranking en Vivo — Anime (del Mejor al Peor · con Reproductor)</h2>
    <div class="box"><table><thead><tr><th>Ranking</th><th>Fuente / Episodio</th><th>Resolución / Bitrate</th><th>Marca de Agua</th><th>Latencia</th><th>Veredicto</th><th>Capturas</th></tr></thead><tbody id="tbodyAnimeRank">
    ${renderAnimeRows(animeProbes)}
    </tbody></table></div>
  </section>

  <section>
    <h2>📚 Ranking en Vivo — Manga (del Mejor al Peor · con Visor)</h2>
    <div class="box"><table><thead><tr><th>Ranking</th><th>Fuente / Capítulo</th><th>Dimensiones</th><th>Marca de Agua</th><th>Latencia</th><th>Veredicto</th><th>Captura</th></tr></thead><tbody id="tbodyMangaRank">
    ${renderMangaRows(mangaProbes)}
    </tbody></table></div>
  </section>

  <section>
    <h2>🗂️ Organizado de Investigación (Fase 1 → Cola de Pruebas Fase 2)</h2>
    <div class="tabs">
      <button class="tab active" data-tab="tabQueueAnime" onclick="switchTab(this)">Cola Anime (${animeQueue.length})</button>
      <button class="tab" data-tab="tabQueueManga" onclick="switchTab(this)">Cola Manga (${mangaQueue.length})</button>
      <button class="tab" data-tab="tabReposAnime" onclick="switchTab(this)">Repos Anime (${animeRepos.length})</button>
      <button class="tab" data-tab="tabReposManga" onclick="switchTab(this)">Repos Manga (${mangaRepos.length})</button>
      <button class="tab" data-tab="tabEndpoints" onclick="switchTab(this)">Endpoints (${endpointChecks.length})</button>
      <button class="tab" data-tab="tabDays" onclick="switchTab(this)">Historial Días (${days.length})</button>
    </div>

    <div id="tabQueueAnime" class="tab-panel active"><div class="box"><table><thead><tr><th>Estado</th><th>Tipo</th><th>Fuente</th><th>URL / API</th><th>Resultado</th></tr></thead><tbody id="tbodyQueueAnime">
    ${animeQueue.length ? animeQueue.map((q) => `<tr><td>${qBadge(q.status)}</td><td><span class="tag info">${esc(q.kind)}</span></td><td><strong>${esc(q.targetName)}</strong><div class="sub">${esc(q.repoFullName)}</div></td><td class="mono">${esc(q.url)}</td><td>${esc(q.resultSummary || "-")}</td></tr>`).join("") : `<tr><td colspan="5" class="sub">Cola Anime aún poblándose…</td></tr>`}
    </tbody></table></div></div>

    <div id="tabQueueManga" class="tab-panel"><div class="box"><table><thead><tr><th>Estado</th><th>Tipo</th><th>Fuente</th><th>URL / API</th><th>Resultado</th></tr></thead><tbody id="tbodyQueueManga">
    ${mangaQueue.length ? mangaQueue.map((q) => `<tr><td>${qBadge(q.status)}</td><td><span class="tag info">${esc(q.kind)}</span></td><td><strong>${esc(q.targetName)}</strong><div class="sub">${esc(q.repoFullName)}</div></td><td class="mono">${esc(q.url)}</td><td>${esc(q.resultSummary || "-")}</td></tr>`).join("") : `<tr><td colspan="5" class="sub">Cola Manga aún poblándose…</td></tr>`}
    </tbody></table></div></div>

    <div id="tabReposAnime" class="tab-panel"><div class="box"><table><thead><tr><th>Score</th><th>Repositorio GitHub</th><th>Stars</th><th>Pistas</th><th>Endpoints</th></tr></thead><tbody>
    ${animeRepos.map((r) => `<tr><td><span class="score">${r.score}</span></td><td><a href="${esc(r.url)}" target="_blank"><strong>${esc(r.full_name)}</strong></a><div class="sub">${esc(r.description.slice(0, 120))}</div></td><td>${r.stars}</td><td>${esc(r.notes)}</td><td class="mono">${r.endpoints.slice(0, 3).map(esc).join("<br/>") || "-"}</td></tr>`).join("")}
    </tbody></table></div></div>

    <div id="tabReposManga" class="tab-panel"><div class="box"><table><thead><tr><th>Score</th><th>Repositorio GitHub</th><th>Stars</th><th>Pistas</th><th>Endpoints</th></tr></thead><tbody>
    ${mangaRepos.map((r) => `<tr><td><span class="score">${r.score}</span></td><td><a href="${esc(r.url)}" target="_blank"><strong>${esc(r.full_name)}</strong></a><div class="sub">${esc(r.description.slice(0, 120))}</div></td><td>${r.stars}</td><td>${esc(r.notes)}</td><td class="mono">${r.endpoints.slice(0, 3).map(esc).join("<br/>") || "-"}</td></tr>`).join("")}
    </tbody></table></div></div>

    <div id="tabEndpoints" class="tab-panel"><div class="box"><table><thead><tr><th>Fuente</th><th>URL</th><th>HTTP</th><th>Latencia</th><th>Tipo</th><th>Resultado</th></tr></thead><tbody>
    ${endpointChecks.map((e) => `<tr><td><strong>${esc(e.repo_full_name)}</strong></td><td class="mono">${esc(e.endpoint_url)}</td><td>${e.http_status || "-"}</td><td>${e.latency_ms} ms</td><td>${esc(e.probe_kind)}</td><td>${esc(e.note)}</td></tr>`).join("")}
    </tbody></table></div></div>

    <div id="tabDays" class="tab-panel"><div class="box"><table><thead><tr><th>Día</th><th>Fecha</th><th>Repos</th><th>Anime</th><th>Manga</th><th>Mejor Anime</th><th>Mejor Manga</th></tr></thead><tbody>
    ${days.map((d) => `<tr><td><strong>Día ${d.day_number}</strong></td><td>${esc(d.day_key)}</td><td>${d.repos_count}</td><td>${d.anime_probes}</td><td>${d.manga_probes}</td><td>${esc(d.best_anime || "-")}</td><td>${esc(d.best_manga || "-")}</td></tr>`).join("")}
    </tbody></table></div></div>
  </section>
</div>

<dialog id="playerModal" class="modal">
  <div class="m-head">
    <strong id="mTitle">Inspector de Fuente</strong>
    <button class="m-close" onclick="closeInspector()">✕ Cerrar</button>
  </div>
  <div class="m-body">
    <div id="mMediaWrap"></div>
    <div id="mStats" class="m-stats"></div>
    <div id="mVerdict" class="sub"></div>
    <div id="mShots" class="m-shots"></div>
  </div>
</dialog>

<script src="https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js"></script>
<script>
(() => {
  const escHtml = (s) => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const pageGenerated = ${JSON.stringify(generatedIso)};
  let rankingCache = ${JSON.stringify({ probes, queue, stats })};
  let hlsInstance = null;

  window.switchTab = (btn) => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab)?.classList.add("active");
  };

  window.closeInspector = () => {
    const modal = document.getElementById("playerModal");
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
    const vid = document.getElementById("labVideo");
    if (vid) { vid.pause(); vid.removeAttribute("src"); vid.load(); }
    modal.close();
  };

  window.openInspector = (probeId) => {
    const p = (rankingCache.probes || []).find((x) => Number(x.id) === Number(probeId));
    if (!p) return;
    const modal = document.getElementById("playerModal");
    document.getElementById("mTitle").textContent = p.target_name + " (Score " + p.total_score + ")";
    const wrap = document.getElementById("mMediaWrap");
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }

    if (location.protocol === "file:") {
      wrap.innerHTML = "<p class='sub'>La reproducción proxy requiere abrir la URL de tu VPS (puerto 8088).</p>";
    } else if (p.category === "manga") {
      const imgSrc = "/api/proxy-media?probeId=" + encodeURIComponent(p.id);
      wrap.innerHTML = '<img id="labMangaImg" src="' + imgSrc + '" alt="Página de manga real"/>';
    } else {
      const proxySrc = "/api/proxy-media?probeId=" + encodeURIComponent(p.id);
      wrap.innerHTML = '<video id="labVideo" controls playsinline preload="metadata"></video>';
      const vid = document.getElementById("labVideo");
      const isHls = String(p.media_url || "").includes(".m3u8") || String(p.media_url || "").includes("/m3u8/");
      if (isHls && window.Hls && Hls.isSupported()) {
        hlsInstance = new Hls();
        hlsInstance.loadSource(proxySrc);
        hlsInstance.attachMedia(vid);
      } else {
        vid.src = proxySrc;
      }
    }

    const audioTxt = Array.isArray(p.audioTracks) && p.audioTracks.length ? p.audioTracks.join(", ") : (p.audio_codec || "-");
    document.getElementById("mStats").innerHTML = [
      ["Calidad / Bitrate", p.apparent_quality || p.resolution_label || "-"],
      ["Códec / FPS", (p.video_codec || "-") + (p.fps ? " · " + p.fps + " fps" : "")],
      ["Audio", audioTxt],
      ["Latencia / HTTP", p.latency_ms + " ms (HTTP " + (p.http_status || "-") + ")"],
    ].map(([k, v]) => '<div class="m-stat"><div class="sub">' + escHtml(k) + '</div><strong>' + escHtml(v) + '</strong></div>').join("");

    document.getElementById("mVerdict").textContent = "Veredicto: " + (p.verdict || "-") + " · Origen: " + (p.source_url || "-");
    document.getElementById("mShots").innerHTML = (p.screenshots || [])
      .map((f) => '<a href="captures/' + escHtml(f) + '" target="_blank"><img src="captures/' + escHtml(f) + '" alt="Captura verificada"/></a>')
      .join("");
    modal.showModal();
  };

  window.sendControl = async (action, extra = {}) => {
    if (location.protocol === "file:") return;
    await fetch("/api/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    }).catch(() => {});
  };

  window.promptAddSeed = async () => {
    const val = prompt("Pega usuario/repo de GitHub (ej. owner/repo) o URL de API/Stremio:");
    if (!val) return;
    const cat = confirm("¿Es de Anime? (Aceptar = Anime, Cancelar = Manga)") ? "anime" : "manga";
    const kind = val.startsWith("http") ? "url" : "repo";
    await window.sendControl("add-seed", { category: cat, kind, value: val.trim(), label: "Manual UI" });
    alert("Semilla agregada a la cola de investigación.");
  };

  const bar = document.getElementById("liveBar");
  const title = document.getElementById("liveTitle");
  const detail = document.getElementById("liveDetail");
  const beat = document.getElementById("liveBeat");
  const cycle = document.getElementById("liveCycle");
  const fill = document.getElementById("liveFill");
  const lampG = document.getElementById("lampG");
  const lampY = document.getElementById("lampY");
  const lampB = document.getElementById("lampB");
  const pill1 = document.getElementById("pill1");
  const pill2 = document.getElementById("pill2");
  const pill0 = document.getElementById("pill0");
  const bot = document.getElementById("botEmoji");

  if (location.protocol === "file:") {
    title.textContent = "📁 Copia local sincronizada en tu PC";
    detail.textContent = "Para ver el semáforo y reproducir videos abre tu URL en puerto 8088.";
    beat.textContent = "Generado: " + pageGenerated;
    return;
  }

  let latest = null;
  let lastSeenReportAt = pageGenerated;

  function renderTick() {
    if (!latest) return;
    const now = Date.now();
    const hbMs = latest.lastHeartbeat ? Date.parse(latest.lastHeartbeat) : now;
    const age = Math.max(0, Math.round((now - hbMs) / 1000));
    const phase = latest.phase || "fase1_investigacion";
    bar.dataset.state = phase;

    lampG.classList.toggle("on", phase === "fase1_investigacion");
    lampY.classList.toggle("on", phase === "fase2_comprobacion");
    lampB.classList.toggle("on", phase === "pausa_corta");

    pill1.className = "pill" + (phase === "fase1_investigacion" ? " active-1" : "");
    pill2.className = "pill" + (phase === "fase2_comprobacion" ? " active-2" : "");
    pill0.className = "pill" + (phase === "pausa_corta" ? " active-0" : "");
    bot.textContent = phase === "fase1_investigacion" ? "🔍" : phase === "fase2_comprobacion" ? "🧪" : "🤖";

    title.textContent = latest.phaseTitle || "Trabajando 24/7";
    let sub = latest.detail || "Procesando…";
    if (latest.phaseEndsAt && phase === "fase1_investigacion") {
      const rem = Math.max(0, Math.round((Date.parse(latest.phaseEndsAt) - now) / 1000));
      const mm = Math.floor(rem / 60);
      const ss = String(rem % 60).padStart(2, "0");
      sub = "⏳ " + mm + ":" + ss + " restantes de investigación · " + sub;
    } else if (phase === "pausa_corta" && latest.nextActionAt) {
      const rem = Math.max(0, Math.round((Date.parse(latest.nextActionAt) - now) / 1000));
      sub = "Próxima Fase 1 (15m) en " + rem + "s · " + sub;
    }
    detail.textContent = sub;
    fill.style.width = Math.max(8, Math.min(100, Number(latest.progressPct || 15))) + "%";
    beat.textContent = (age > 45 ? "⚠️ " : "💓 ") + "Latido vivo hace " + age + "s";
    cycle.textContent = "Ciclo #" + (latest.cycleCount || 1) + " · Cola: " + (latest.queueSummary || "-");
  }

  async function refreshDataSilently() {
    try {
      const r = await fetch("/ranking.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const data = await r.json();
      rankingCache = data;
      document.getElementById("kpiRepos").textContent = data.stats?.totalRepos ?? 0;
      document.getElementById("kpiMeasured").textContent = (data.probes || []).length;
      document.getElementById("kpiTotal").textContent = data.stats?.totalProbes ?? 0;
      if (data.queue) {
        document.getElementById("kpiQueue").textContent = (data.queue.verified || 0) + "/" + (data.queue.total || 0);
      }
      // Recarga limpia únicamente si el reproductor modal está cerrado
      const modal = document.getElementById("playerModal");
      if (!modal?.open && sessionStorage.getItem("kaze_reloaded_at") !== data.generatedAt) {
        sessionStorage.setItem("kaze_reloaded_at", data.generatedAt);
        location.reload();
      }
    } catch {}
  }

  async function poll() {
    try {
      const r = await fetch("/status.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const st = await r.json();
      latest = st;
      renderTick();
      if (st.lastReportAt && Date.parse(st.lastReportAt) > Date.parse(lastSeenReportAt) + 1500) {
        lastSeenReportAt = st.lastReportAt;
        await refreshDataSilently();
      }
    } catch {}
  }

  poll();
  setInterval(poll, 4000);
  setInterval(renderTick, 1000);
})();
</script>
</body>
</html>`;
}
