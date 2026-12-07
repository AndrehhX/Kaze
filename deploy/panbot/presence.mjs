// Vida ligera en AFK: PanBot "vive" en el canal sin molestar.
// Cambia su estado (presencia) según la hora de México, puede sonar un chirp
// 8-bit cuando entra alguien a AFK y, opcionalmente, renombrar el canal AFK.
// No manda mensajes ni usa IA. Con sonido activo la conexión AFK no va
// ensordecida (Discord bloquearía la salida), pero el código nunca se
// suscribe al receptor en ese canal: no escucha lo que hablen ahí.
// Todo apagado por defecto: PRESENCE_ENABLED=1, PRESENCE_SOUND=1,
// PRESENCE_CHANNEL_NAME=1 en el .env (ver .env.example).
import { Events } from "discord.js";

const DEFAULT_TZ = "America/Mexico_City";
// Tipos de actividad de Discord: 0 Playing, 2 Listening, 3 Watching, 5 Competing.
const ACT_PLAYING = 0;
const ACT_WATCHING = 3;

const log = (...a) => console.log("[vida]", ...a);

/** Hora local (0-23) de una fecha en una zona horaria. */
export function hourInTimezone(date = new Date(), timeZone = DEFAULT_TZ) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    return Number.isFinite(hour) ? hour % 24 : date.getHours();
  } catch {
    return date.getHours();
  }
}

/** Fase del día de PanBot según la hora en la zona configurada. */
export function phaseAt(date = new Date(), timeZone = DEFAULT_TZ) {
  const hour = hourInTimezone(date, timeZone);
  if (hour < 6) return { key: "sleep", hour, label: "durmiendo", short: "durmiendo", status: "dnd", type: ACT_WATCHING, name: "💤 durmiendo en AFK" };
  if (hour < 11) return { key: "morning", hour, label: "desayunando", short: "desayunando", status: "idle", type: ACT_WATCHING, name: "los estrenos de hoy" };
  if (hour < 18) return { key: "afternoon", hour, label: "viendo anime", short: "viendo anime", status: "online", type: ACT_WATCHING, name: "Orunei" };
  return { key: "night", hour, label: "jugando", short: "en el AFK", status: "online", type: ACT_PLAYING, name: "en el AFK" };
}

/** Presencia a mostrar: la fase manda, salvo que haya panas en AFK (y no sea de madrugada). */
export function presenceFor(phase, humans = 0) {
  if (humans > 0 && phase.key !== "sleep") {
    return {
      status: "online",
      activities: [{ type: ACT_PLAYING, name: `con ${humans} pana${humans === 1 ? "" : "s"} en AFK` }],
    };
  }
  return { status: phase.status, activities: [{ type: phase.type, name: phase.name }] };
}

const CHIRPS = {
  join: [[660, 90], [880, 130]],
  arriveFirst: [[523, 80], [659, 80], [784, 150]],
  leave: [[440, 90], [330, 140]],
};
const SAMPLE_RATE = 48_000;
const FRAME_BYTES = 3840; // 20 ms a 48 kHz, estéreo, 16-bit

/** Chirp 8-bit en PCM crudo (48 kHz, estéreo, 16-bit), listo para StreamType.Raw. */
export function chirpPcm(kind = "join") {
  const seq = CHIRPS[kind] ?? CHIRPS.join;
  const totalMs = seq.reduce((acc, [, ms]) => acc + ms, 0);
  const totalFrames = Math.ceil((totalMs / 1000) * SAMPLE_RATE);
  const pcm = Buffer.alloc(Math.ceil(totalFrames / 960) * FRAME_BYTES);
  let pos = 0;
  for (const [freq, ms] of seq) {
    const frames = Math.round((ms / 1000) * SAMPLE_RATE);
    for (let i = 0; i < frames; i++) {
      const t = i / SAMPLE_RATE;
      // seno suave + un toque de armónico, con envolvente para no clicar
      const env = Math.min(1, i / 240, (frames - i) / 480);
      const v = (Math.sin(2 * Math.PI * freq * t) * 0.55 + Math.sin(4 * Math.PI * freq * t) * 0.12) * env * 0.35;
      const s = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
      pcm.writeInt16LE(s, pos);
      pcm.writeInt16LE(s, pos + 2);
      pos += 4;
    }
  }
  return pcm;
}

/** ¿Debe sonar este chirp? Horario de silencio + enfriamientos anti-spam. */
export function canPlayChirp({ hour, now, lastGlobalAt = 0, lastByUserAt = 0 }) {
  if (hour < 6) return { ok: false, reason: "horario de silencio (00-06)" };
  if (lastByUserAt && now - lastByUserAt < 30_000) return { ok: false, reason: "esa persona acaba de entrar" };
  if (lastGlobalAt && now - lastGlobalAt < 2_000) return { ok: false, reason: "otro sonido muy reciente" };
  return { ok: true, reason: "" };
}

/**
 * Registra la vida ligera.
 * cfg: { guildId, afkChannelId, playChirp(kind)->bool, enabled, soundEnabled,
 *        channelNameEnabled, timeZone, now()->ms, tickMs }
 */
export function registerPresence(client, cfg = {}) {
  const guildId = cfg.guildId;
  const afkChannelId = cfg.afkChannelId;
  const enabled = cfg.enabled ?? process.env.PRESENCE_ENABLED === "1";
  const soundEnabled = cfg.soundEnabled ?? process.env.PRESENCE_SOUND === "1";
  let channelNameEnabled = cfg.channelNameEnabled ?? process.env.PRESENCE_CHANNEL_NAME === "1";
  const tz = cfg.timeZone || process.env.PRESENCE_TZ || DEFAULT_TZ;
  const nowMs = cfg.now || (() => Date.now());
  const playChirp = cfg.playChirp;

  let timer = null;
  let lastSignature = "";
  let lastSentAt = 0;
  let lastRenameAt = 0;
  let lastRenameSignature = "";
  let lastGlobalChirpAt = 0;
  const lastChirpByUser = new Map();
  const afkIds = new Set(); // humanos ahora mismo en AFK (para decidir el chirp)

  function afkChannel(guild) {
    return guild?.channels.cache.get(afkChannelId) ?? null;
  }

  function humansInAfk(guild) {
    const ch = afkChannel(guild);
    if (!ch) return 0;
    return [...ch.members.values()].filter((m) => !m.user.bot && m.id !== client.user?.id).length;
  }

  function seedAfkIds(guild) {
    afkIds.clear();
    const ch = afkChannel(guild);
    if (!ch) return;
    for (const m of ch.members.values()) if (!m.user.bot && m.id !== client.user?.id) afkIds.add(m.id);
  }

  function maybeRename(guild, phase, humans) {
    if (!channelNameEnabled) return;
    const ch = afkChannel(guild);
    if (!ch) return;
    const base = ch.name.replace(/\s*·\s*[^\s].*$/, "").trim();
    const short = humans > 0 && phase.key !== "sleep" ? `con ${humans} pana${humans === 1 ? "" : "s"}` : phase.short;
    const desired = `${base} · ${short}`;
    const now = nowMs();
    if (desired === ch.name || desired === lastRenameSignature || now - lastRenameAt < 600_000) return;
    lastRenameAt = now;
    lastRenameSignature = desired;
    Promise.resolve(ch.setName(desired, "PanBot vida ligera"))
      .then(() => log(`canal AFK renombrado: ${desired}`))
      .catch((e) => {
        log("no pude renombrar AFK (se desactiva la función):", e.message);
        channelNameEnabled = false;
      });
  }

  function tick(force = false) {
    if (!enabled || !client.user) return;
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;
    const phase = phaseAt(new Date(nowMs()), tz);
    const humans = humansInAfk(guild);
    const payload = presenceFor(phase, humans);
    const act = payload.activities[0];
    const signature = `${payload.status}|${act.type}:${act.name}`;
    const now = nowMs();
    if (signature !== lastSignature && (force || lastSentAt === 0 || now - lastSentAt >= 60_000)) {
      lastSignature = signature;
      lastSentAt = now;
      Promise.resolve(client.user.setPresence(payload)).catch((e) => log("no pude fijar presencia:", e.message));
      log(`estado → ${phase.key} (${act.name})`);
    }
    maybeRename(guild, phase, humans);
  }

  function maybePlay(kind, userId) {
    if (!soundEnabled || typeof playChirp !== "function") return;
    const now = nowMs();
    const hour = hourInTimezone(new Date(now), tz);
    const verdict = canPlayChirp({ hour, now, lastGlobalAt: lastGlobalChirpAt, lastByUserAt: lastChirpByUser.get(userId) ?? 0 });
    if (!verdict.ok) {
      log(`chirp ${kind} omitido: ${verdict.reason}`);
      return;
    }
    try {
      if (playChirp(kind)) {
        lastGlobalChirpAt = now;
        lastChirpByUser.set(userId, now);
        log(`chirp ${kind}`);
      }
    } catch (e) {
      log("no pude reproducir chirp:", e.message);
    }
  }

  async function onVoice(oldS, newS) {
    if (!enabled) return;
    const member = newS.member || oldS.member;
    if (!member) return;
    if (member.id === client.user?.id) {
      tick();
      return;
    }
    if (member.user.bot) return;
    const was = oldS.channelId === afkChannelId;
    const is = newS.channelId === afkChannelId;
    if (!was && !is) return;

    let kind = null;
    if (is && !was) kind = afkIds.size === 0 ? "arriveFirst" : "join";
    if (was && !is) {
      const remaining = new Set(afkIds);
      remaining.delete(member.id);
      if (remaining.size > 0) kind = "leave"; // si era el último, sonar no tiene audiencia
    }
    if (is) afkIds.add(member.id);
    else afkIds.delete(member.id);

    if (kind) maybePlay(kind, member.id);
    tick();
  }

  client.on(Events.VoiceStateUpdate, (o, n) => { onVoice(o, n).catch((e) => log("voz:", e.message)); });
  client.once(Events.ClientReady, () => {
    if (!enabled) return;
    const guild = client.guilds.cache.get(guildId);
    if (guild) seedAfkIds(guild);
    tick(true);
    timer = setInterval(() => { try { tick(); } catch (e) { log("tick:", e.message); } }, cfg.tickMs ?? 30_000);
    timer.unref?.();
    log("vida ligera activa");
  });

  return {
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
