// Estado de Orunei en #caidas: cada pocos minutos (STATUS_INTERVAL_MIN, 5 por defecto) revisa la web,
// el reproductor y los catálogos desde fuera (pasando por Cloudflare). Exige varios resultados
// consecutivos para evitar avisos por fallos intermitentes.
// Como PanBot vive en la misma VPS, si se cae la VPS entera no puede avisar: eso lo cubre el monitor externo (deploy/monitor-worker).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Events } from "discord.js";
import { card, COLORS } from "./ui.mjs";

const TICKETS_URL = "https://discord.com/channels/1425279597632815167/1573415030857404446";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(DIR, "status.json");
const CHANNEL = process.env.CHANNEL_CAIDAS_ID || "1574956797662339184";
const FAILS_TO_ALERT = 3;
const SUCCESSES_TO_RECOVER = 2;
// 5 min por defecto: cada sondeo consume la cuota de AniList que comparte con la web.
// Se puede ajustar con STATUS_INTERVAL_MIN en el .env (mínimo 2).
const INTERVAL_MS = Math.max(2, Number(process.env.STATUS_INTERVAL_MIN) || 5) * 60_000;
const INITIAL_DELAY_MS = 20_000;
const SITE = (process.env.KAZE_URL || "https://www.orunei.sbs").replace(/\/$/, "");
const log = (...a) => console.log("[caidas]", ...a);

/**
 * Definición declarativa de cada área monitoreada y sus mensajes orientados a la comunidad.
 * Los detalles técnicos van solo a `console.log`, nunca como jerga cruda en #caídas.
 */
export const CHECKS = [
  {
    key: "web",
    label: "Web de Orunei",
    url: `${SITE}/`,
    actionLabel: "Abrir Orunei",
    actionUrl: SITE,
    dependsOn: [],
    validate: async (res) => {
      if (!res.ok) return { ok: false, kind: res.status >= 500 ? "origin" : "error", detail: `HTTP ${res.status}` };
      const html = await res.text();
      if (!/orunei|kaze/i.test(html)) return { ok: false, kind: "error", detail: "respuesta HTML sin contenido esperado" };
      return { ok: true };
    },
    outage: {
      title: (kind) => kind === "origin"
        ? "🟠 La portada de Orunei está devolviendo errores"
        : "🔴 La web de Orunei no está disponible en este momento",
      accent: COLORS.red,
      kicker: "🚨 Estado de Orunei · Aviso automático",
      summary: (kind) => kind === "origin"
        ? "La portada **orunei.sbs** está respondiendo con errores intermitentes ahora mismo (el resto del sitio suele seguir en línea y las páginas se ven por la caché de Cloudflare)."
        : "Detectamos que **orunei.sbs** no está cargando correctamente ahora mismo.",
      affected: "• La portada, las fichas de anime y manga, el buscador y la reproducción desde la web.",
      working: "• Los anuncios y novedades siguen activos aquí en Discord mientras vuelve la página.",
      action: "• Nuestro sistema ya detectó la interrupción y estamos revisando el servidor para restablecerlo cuanto antes.",
    },
    recovery: {
      title: "🟢 ¡La web de Orunei ya funciona otra vez!",
      summary: "La página principal volvió a responder con normalidad y ya puedes navegar, buscar y ver episodios.",
    },
  },
  {
    key: "resolver",
    label: "Servidores de video",
    url: "https://resolver.orunei.sbs/health",
    actionLabel: "Ir a Orunei",
    actionUrl: SITE,
    dependsOn: [],
    validate: async (res) => {
      if (!res.ok) return { ok: false, kind: "down", detail: `HTTP ${res.status}` };
      const data = await res.json().catch(() => null);
      if (data && data.ok === false) return { ok: false, kind: "down", detail: "health ok=false" };
      return { ok: true };
    },
    outage: {
      title: "🔴 Servidores de video con interrupciones",
      accent: COLORS.red,
      kicker: "🚨 Estado de Orunei · Reproductor",
      summary: () => "El servidor encargado de preparar los enlaces de video está presentando fallos temporales.",
      affected: "• La reproducción de episodios puede fallar, mostrar error de carga o quedarse girando al abrir un capítulo.",
      working: "• La web, el buscador de anime, tu biblioteca, comentarios y el lector de manga siguen funcionando con normalidad.",
      action: "• Estamos revisando el servicio de video. Si ya tenías un episodio reproduciéndose, evita recargar; te avisamos aquí mismo cuando se estabilice.",
    },
    recovery: {
      title: "🟢 Servidores de video restablecidos",
      summary: "El servicio de streaming volvió a responder correctamente y los episodios ya vuelven a cargar.",
    },
  },
  {
    key: "playback",
    label: "Reproductor de episodios",
    url: `${SITE}/api/playback/session?seriesId=21&episodeId=1&preferredAudio=sub`,
    actionLabel: "Probar reproductor",
    actionUrl: `${SITE}/watch/21/1`,
    dependsOn: ["web", "resolver"],
    validate: async (res) => {
      const data = await res.json().catch(() => null);
      if (res.status === 503 || data?.source === "anilist") {
        return { ok: false, kind: "rate_limit", detail: `HTTP ${res.status} (${data?.error || "AniList"})` };
      }
      if (!res.ok) return { ok: false, kind: "error", detail: `HTTP ${res.status} (${data?.error || "playback error"})` };
      if (!data?.grant?.asset?.src) return { ok: false, kind: "error", detail: "sin enlace asset.src en playback/session" };
      return { ok: true };
    },
    outage: {
      title: (kind) =>
        kind === "rate_limit"
          ? "🟠 Reproductor temporalmente lento por saturación externa"
          : "🔴 Fallos al cargar episodios en el reproductor",
      accent: (kind) => (kind === "rate_limit" ? COLORS.butter : COLORS.red),
      kicker: "🚨 Estado de Orunei · Reproductor",
      summary: (kind) =>
        kind === "rate_limit"
          ? "Nuestro proveedor externo de fichas (**AniList**) limitó temporalmente las consultas y algunos capítulos nuevos tardan en abrir."
          : "Aunque la web y el servidor de video están en línea, la web no está logrando entregar los enlaces de reproducción al abrir un episodio.",
      affected: "• Abrir episodios nuevos desde el reproductor web puede mostrar un aviso de error o no iniciar el video.",
      working: "• El catálogo de anime, el lector de manga, tus listas y los episodios que ya tenías en curso siguen operando.",
      action: (kind) =>
        kind === "rate_limit"
          ? "• Esto suele normalizarse solo en **1 a 2 minutos**. Si te falla un capítulo, espera un momento o prueba otro servidor/audio (Sub / MP4)."
          : "• Ya registramos el problema en el puente de reproducción. Intenta recargar o cambiar de servidor/audio en un par de minutos.",
    },
    recovery: {
      title: "🟢 Reproductor de episodios funcionando otra vez",
      summary: "El reproductor volvió a entregar enlaces de video correctamente y los episodios cargan con normalidad.",
    },
  },
  {
    key: "anime",
    label: "Buscador y catálogo de anime",
    url: `${SITE}/api/anilist/browse?q=Naruto&perPage=5`,
    actionLabel: "Ir a Descubrir",
    actionUrl: `${SITE}/discover`,
    dependsOn: ["web"],
    validate: async (res) => {
      const data = await res.json().catch(() => null);
      if (res.status === 503 || res.status === 429 || data?.source === "anilist") {
        return { ok: false, kind: "rate_limit", detail: `HTTP ${res.status} (${data?.error || "AniList cooldown"})` };
      }
      if (!res.ok) return { ok: false, kind: "error", detail: `HTTP ${res.status}` };
      if (!Array.isArray(data?.media) || data.media.length === 0) {
        return { ok: false, kind: "error", detail: "catálogo sin resultados" };
      }
      return { ok: true };
    },
    outage: {
      title: (kind) =>
        kind === "rate_limit"
          ? "🟡 Buscador y catálogo de anime limitados temporalmente"
          : "🔴 El buscador y catálogo de anime no responden",
      accent: (kind) => (kind === "rate_limit" ? COLORS.butter : COLORS.red),
      kicker: "🚨 Estado de Orunei · Catálogo Anime",
      summary: (kind) =>
        kind === "rate_limit"
          ? "La base externa de fichas (**AniList**) alcanzó su límite temporal de peticiones por alto tráfico."
          : "Detectamos errores al cargar resultados en **Descubrir** y en el buscador de anime.",
      affected: "• Buscar títulos nuevos o aplicar filtros en el catálogo de anime puede tardar o pedir que reintentes en un momento.",
      working: "• Tu biblioteca, los animes ya cacheados, la reproducción directa y el catálogo de manga siguen funcionando.",
      action: (kind) =>
        kind === "rate_limit"
          ? "• No hace falta hacer nada: suele restablecerse automáticamente en **1 a 2 minutos**. Te avisamos aquí mismo cuando se libere."
          : "• Ya detectamos la caída del catálogo y estamos revisándolo para que vuelva a responder cuanto antes.",
    },
    recovery: {
      title: "🟢 Buscador y catálogo de anime restablecidos",
      summary: "Ya puedes buscar títulos, explorar **Descubrir** y filtrar el catálogo de anime con normalidad.",
    },
  },
  {
    key: "manga",
    label: "Catálogo y buscador de manga",
    url: `${SITE}/api/manga/browse?perPage=5`,
    actionLabel: "Ir a Manga",
    actionUrl: `${SITE}/manga/discover`,
    dependsOn: ["web"],
    validate: async (res) => {
      const data = await res.json().catch(() => null);
      if (res.status === 503 || res.status === 429 || data?.source === "anilist") {
        return { ok: false, kind: "rate_limit", detail: `HTTP ${res.status} (${data?.error || "AniList cooldown"})` };
      }
      if (!res.ok) return { ok: false, kind: "error", detail: `HTTP ${res.status}` };
      if (!Array.isArray(data?.media) || data.media.length === 0) {
        return { ok: false, kind: "error", detail: "catálogo de manga sin resultados" };
      }
      return { ok: true };
    },
    outage: {
      title: (kind) =>
        kind === "rate_limit"
          ? "🟡 Catálogo de manga limitado temporalmente"
          : "🔴 Catálogo y buscador de manga con fallos",
      accent: (kind) => (kind === "rate_limit" ? COLORS.butter : COLORS.red),
      kicker: "🚨 Estado de Orunei · Catálogo Manga",
      summary: (kind) =>
        kind === "rate_limit"
          ? "El servicio externo de fichas limitó temporalmente las consultas del catálogo de manga por alto tráfico."
          : "Detectamos errores al cargar la lista o las búsquedas dentro de la sección de **Manga**.",
      affected: "• Explorar el catálogo de manga o buscar series nuevas puede mostrar un aviso de error o pedir reintentar.",
      working: "• La portada de anime, la reproducción de capítulos, tus listas y los capítulos de manga ya abiertos siguen activos.",
      action: (kind) =>
        kind === "rate_limit"
          ? "• Normalmente se libera solo en **1 a 2 minutos**. Te avisamos aquí mismo cuando quede listo."
          : "• Estamos revisando la conexión del catálogo de manga para normalizarlo cuanto antes.",
    },
    recovery: {
      title: "🟢 Catálogo y buscador de manga funcionando otra vez",
      summary: "La sección de Manga y sus búsquedas ya vuelven a cargar sin errores.",
    },
  },
];

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveState(st) {
  fs.writeFileSync(FILE, JSON.stringify(st, null, 1));
}

export async function probeCheck(check) {
  try {
    const sep = check.url.includes("?") ? "&" : "?";
    const res = await fetch(`${check.url}${sep}t=${Date.now()}`, {
      signal: AbortSignal.timeout(15_000),
      headers: { "cache-control": "no-cache", "user-agent": "PanBot-status" },
    });
    // Cloudflare responde con un reto anti-bot a muchas IPs de centros de datos
    // (por ejemplo, si PanBot corre en Azure). Eso NO significa que el sitio esté
    // caído: se trata como "sin datos" para no mandar avisos falsos.
    if (res.headers.get("cf-mitigated")) {
      return { ok: true, unknown: true, detail: `reto de Cloudflare (HTTP ${res.status})` };
    }
    return await check.validate(res);
  } catch (e) {
    const detail = e?.name === "TimeoutError" ? "sin respuesta en 15 s" : String(e?.message || e);
    return { ok: false, kind: e?.name === "TimeoutError" ? "timeout" : "network", detail };
  }
}

export function formatDuration(ms) {
  const m = Math.round(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.max(1, m)} min`;
}

const pick = (val, kind) => (typeof val === "function" ? val(kind) : val);

export function buildOutageCard(check, kind, sinceMs) {
  const since = Math.floor(sinceMs / 1000);
  const o = check.outage;
  const body = [
    pick(o.summary, kind),
    "",
    "**📌 Qué está afectado**",
    pick(o.affected, kind),
    "",
    "**✅ Qué sigue funcionando**",
    pick(o.working, kind),
    "",
    "**🛠️ Qué debes saber**",
    pick(o.action, kind),
    "",
    `🕒 Reportado desde <t:${since}:t> (<t:${since}:R>)`,
  ].join("\n");

  return card({
    accent: pick(o.accent, kind),
    kicker: o.kicker,
    title: pick(o.title, kind),
    body,
    footer: "Orunei / KAZE Status · Monitoreo automático 🍿",
    buttons: [{ label: "Reportar o pedir ayuda", emoji: "🎫", url: TICKETS_URL }],
  });
}

export function buildRecoveryCard(check, sinceMs, nowMs = Date.now()) {
  const body = [
    check.recovery.summary,
    "",
    `⏱️ Duración aproximada del incidente: **${formatDuration(nowMs - sinceMs)}**`,
    "¡Gracias por la paciencia! 🧈🍿",
  ].join("\n");

  return card({
    accent: COLORS.green,
    kicker: "✅ Estado de Orunei · Servicio restablecido",
    title: check.recovery.title,
    body,
    footer: "Orunei / KAZE Status · Monitoreo automático",
    buttons: [{ label: check.actionLabel, emoji: "▶️", url: check.actionUrl }],
  });
}

/**
 * Ejecuta una pasada completa respetando dependencias (`dependsOn`) para evitar tormentas de avisos
 * si la web principal o el resolver ya están marcados como caídos.
 */
export async function runChecks(st, sendPayload, probe = probeCheck, now = () => Date.now()) {
  const failedThisTick = new Set();

  for (const c of CHECKS) {
    const s = (st[c.key] ??= { fails: 0, successes: 0, down: false, since: 0, kind: "" });
    s.successes ??= 0;
    const blockedByParent = c.dependsOn.some((dep) => failedThisTick.has(dep) || st[dep]?.down);
    if (blockedByParent) {
      s.fails = 0;
      s.successes = 0;
      continue;
    }

    const result = await probe(c);
    // Sin datos (p. ej. Cloudflare reta la IP del bot): ni fallo ni recuperación.
    if (result.unknown) {
      // Sin datos no confirma caída: la racha de fallos se reinicia para no avisar de más.
      s.successes = 0;
      s.fails = 0;
      if (!s.unknown) {
        s.unknown = true;
        log(`${c.key} sin datos: ${result.detail} (no se avisa)`);
      }
      continue;
    }
    if (s.unknown) s.unknown = false;

    if (!result.ok) {
      failedThisTick.add(c.key);
      s.fails++;
      s.successes = 0;
      s.kind = result.kind || "error";
      log(`${c.key} fallo #${s.fails} (${s.kind}): ${result.detail}`);
      if (!s.down && s.fails >= FAILS_TO_ALERT) {
        s.down = true;
        s.since = now();
        await sendPayload(buildOutageCard(c, s.kind, s.since));
      }
      continue;
    }

    if (s.down) {
      s.successes++;
      if (s.successes < SUCCESSES_TO_RECOVER) {
        log(`${c.key} respuesta correcta #${s.successes}; esperando confirmación de recuperación`);
        continue;
      }
      log(`${c.key} recuperado tras ${formatDuration(now() - s.since)}`);
      await sendPayload(buildRecoveryCard(c, s.since, now()));
    }
    Object.assign(s, { fails: 0, successes: 0, down: false, since: 0, kind: "" });
  }
}

async function tick(client, st) {
  const ch = await client.channels.fetch(CHANNEL).catch(() => null);
  const sendPayload = async (payload) => {
    const msg = await ch?.send(payload).catch((x) => log(x.message));
    if (msg?.crosspostable) await msg.crosspost().catch(() => {});
  };
  await runChecks(st, sendPayload);
  saveState(st);
}

export function registerStatus(client) {
  const st = loadState();
  client.once(Events.ClientReady, () => {
    const run = () => tick(client, st).catch((e) => log(e.message));
    setTimeout(run, INITIAL_DELAY_MS);
    setInterval(run, INTERVAL_MS);
  });
}
