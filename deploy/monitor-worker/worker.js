/**
 * orunei-monitor — vigilante EXTERNO (corre en Cloudflare, no en la VPS).
 *
 * Cada 5 minutos comprueba que la web y el resolver respondan desde fuera.
 * Si la VPS entera se cae, este Worker sigue vivo y avisa a Discord.
 * Solo avisa cuando el estado cambia, tras 3 fallos seguidos y 2 recuperaciones confirmadas.
 *
 * Secreto: DISCORD_ALERT_WEBHOOK_URL (wrangler secret put). Estado en KV `STATE`.
 * Desplegar: cd deploy/monitor-worker; npx wrangler deploy
 */

const sampleHlsManifest = "https://test-streams.mux.dev/x36xhzz/url_8/193039199_mp4_h264_aac_fhd_7.m3u8";
const sampleWorkerManifest = new URL("/api/stream/proxy/stream.m3u8", "https://orunei-stream.thealex230820.workers.dev");
sampleWorkerManifest.searchParams.set("url", sampleHlsManifest);
const FAILS_TO_ALERT = 3;
const SUCCESSES_TO_RECOVER = 2;

const CHECKS = [
  // ?_m= evita que la caché de Cloudflare responda por un origen caído.
  { key: "web", label: "Web www.orunei.sbs", url: "https://www.orunei.sbs/robots.txt" },
  { key: "home", label: "Portada de la web", url: "https://www.orunei.sbs/", expect: "KAZE" },
  { key: "resolver", label: "Resolver de video", url: "https://resolver.orunei.sbs/health" },
  { key: "stream_worker", label: "Worker de video (muestra HLS)", url: sampleWorkerManifest.toString(), expect: "#EXTM3U", hls: true, segmentHost: "orunei-stream.thealex230820.workers.dev", serviceBinding: "STREAM_WORKER" },
  { key: "stream_gcore", label: "Gcore CDN (muestra HLS)", url: `https://orunei-hls-pilot-261205.gcorecdn.com${new URL(sampleHlsManifest).pathname}`, expect: "#EXTM3U", hls: true, segmentHost: "orunei-hls-pilot-261205.gcorecdn.com" },
];

async function fetchCheck(url, check, env, init) {
  const service = check.serviceBinding && env?.[check.serviceBinding];
  if (!service) return fetch(url, init);

  const request = new Request(url, {
    method: init.method || "GET",
    headers: init.headers,
    signal: init.signal,
  });
  return service.fetch(request);
}

export async function probe(check, env = {}) {
  const started = Date.now();
  try {
    const u = new URL(check.url);
    u.searchParams.set("_m", String(started));
    const res = await fetchCheck(u, check, env, {
      headers: { "user-agent": "orunei-monitor/1.0" },
      cf: { cacheTtl: 0, cacheEverything: false },
      signal: AbortSignal.timeout(15000),
    });
    const ms = Date.now() - started;
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status} en ${ms} ms` };
    if (check.hls) {
      const text = await res.text();
      if (!text.includes(check.expect || "#EXTM3U")) return { ok: false, detail: `Responde (${ms} ms) pero no devolvió una playlist HLS válida` };
      const segmentReferences = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#") && !/\.m3u8(?:$|\?)/i.test(line) && !/\.(vtt|webvtt|srt|ass|ssa)(?:$|\?)/i.test(line));
      const segmentReference = segmentReferences.find((line) => {
        if (!check.segmentHost) return true;
        try {
          return new URL(line, u).hostname === check.segmentHost;
        } catch {
          return false;
        }
      });
      if (!segmentReference) {
        const expected = check.segmentHost ? ` en el servidor esperado (${check.segmentHost})` : " de video";
        return { ok: false, detail: `Playlist HLS (${ms} ms) sin segmento${expected}` };
      }

      const segmentUrl = new URL(segmentReference, u);
      if (segmentUrl.hostname !== check.segmentHost) {
        return { ok: false, detail: `No encontró segmento en el servidor esperado (${check.segmentHost})` };
      }

      const segmentStarted = Date.now();
      const segmentResponse = await fetchCheck(segmentUrl, check, env, {
        headers: { "user-agent": "orunei-monitor/1.0", range: "bytes=0-1023" },
        cf: { cacheTtl: 0, cacheEverything: false },
        signal: AbortSignal.timeout(15000),
      });
      if (segmentResponse.status !== 206) {
        return { ok: false, detail: `Segmento HLS respondió HTTP ${segmentResponse.status} en ${Date.now() - segmentStarted} ms` };
      }
      const [range, body] = await Promise.all([segmentResponse.headers.get("content-range"), segmentResponse.arrayBuffer()]);
      if (!range?.startsWith("bytes 0-") || body.byteLength === 0) {
        return { ok: false, detail: `Segmento HLS sin rango válido (${Date.now() - segmentStarted} ms)` };
      }
      return { ok: true, detail: `Playlist + segmento 206 (${Date.now() - started} ms)` };
    }
    if (check.expect) {
      const text = await res.text();
      if (!text.includes(check.expect)) return { ok: false, detail: `Responde (${ms} ms) pero sin el contenido esperado` };
    }
    return { ok: true, detail: `${ms} ms` };
  } catch (e) {
    return { ok: false, detail: e?.name === "TimeoutError" ? "Sin respuesta en 15 s" : String(e?.message || e) };
  }
}

async function notify(env, color, title, text) {
  if (!env.DISCORD_ALERT_WEBHOOK_URL) return;
  await fetch(env.DISCORD_ALERT_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "KAZE · monitor",
      embeds: [{ title, description: text, color, footer: { text: "Cloudflare · comprobación externa" }, timestamp: new Date().toISOString() }],
    }),
  }).catch(() => {});
}

async function run(env) {
  const results = await Promise.all(CHECKS.map(async (c) => ({ c, r: await probe(c, env) })));
  for (const { c, r } of results) {
    const prev = JSON.parse((await env.STATE.get(c.key)) || '{"fails":0,"down":false}');
    if (r.ok) {
      if (prev.down) {
        const successes = (prev.successes || 0) + 1;
        if (successes < SUCCESSES_TO_RECOVER) {
          await env.STATE.put(c.key, JSON.stringify({ ...prev, successes }));
          continue;
        }
        const mins = prev.since ? Math.round((Date.now() - prev.since) / 60000) : null;
        await notify(env, 3066993, `✅ Recuperado: ${c.label}`, `Vuelve a responder (${r.detail}).${mins ? ` Estuvo caído ~${mins} min.` : ""}`);
      }
      if (prev.fails || prev.down) await env.STATE.put(c.key, JSON.stringify({ fails: 0, successes: 0, down: false }));
      continue;
    }
    const fails = prev.fails + 1;
    const since = prev.since || Date.now();
    let down = prev.down;
    if (!down && fails >= FAILS_TO_ALERT) {
      down = true;
      await notify(env, 15158332, `🔴 Caído: ${c.label}`, `${r.detail}\n${c.url}\n\nSi la VPS no responde: \`ssh vps\` y \`systemctl status orunei-web\`. Si no entra por SSH, reinicia la VPS desde el panel del proveedor.`);
    }
    await env.STATE.put(c.key, JSON.stringify({ fails, successes: 0, down, since, last: r.detail }));
  }
  return results.map(({ c, r }) => ({ check: c.key, ...r }));
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(run(env));
  },
  // GET /  → estado actual (sin datos sensibles). Útil para mirar a mano.
  async fetch(_req, env) {
    const out = {};
    for (const c of CHECKS) out[c.key] = JSON.parse((await env.STATE.get(c.key)) || '{"fails":0,"down":false}');
    return Response.json(out);
  },
};
