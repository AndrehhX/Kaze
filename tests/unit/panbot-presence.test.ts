import { describe, expect, it, vi } from "vitest";

vi.mock("discord.js", () => ({
  Events: { ClientReady: "ready", VoiceStateUpdate: "voiceStateUpdate" },
}));

const { phaseAt, presenceFor, chirpPcm, canPlayChirp, registerPresence } = await import(
  "../../deploy/panbot/presence.mjs"
);

const TZ = "America/Mexico_City";
const utc = (h: number, m = 0) => new Date(Date.UTC(2026, 0, 1, h, m)); // enero: CDMX = UTC-6

type Member = { id: string; user: { bot: boolean } };
type Handler = (...args: unknown[]) => unknown;

function member(id: string, bot = false): Member {
  return { id, user: { bot } };
}

function fakeClient(initial: Member[] = []) {
  const handlers = new Map<string, Handler>();
  const channel = {
    id: "afk",
    name: "💤・afk",
    members: new Map(initial.map((m) => [m.id, m])),
    setName: vi.fn(async () => undefined),
  };
  const guild = { channels: { cache: new Map([["afk", channel]]) } };
  const client = {
    user: { id: "bot", setPresence: vi.fn(async () => undefined) },
    guilds: { cache: new Map([["g1", guild]]) },
    on: (ev: string, fn: Handler) => {
      handlers.set(ev, fn);
    },
    once: (ev: string, fn: Handler) => {
      handlers.set(ev, fn);
    },
    off: vi.fn(),
  };
  return { client, handlers, channel };
}

const state = (m: Member, channelId: string | null) => ({ member: m, channelId });

describe("presence phases (America/Mexico_City, UTC-6)", () => {
  it("cruza bien los límites de fase", () => {
    expect(phaseAt(utc(11, 59), TZ).key).toBe("sleep"); // 05:59
    expect(phaseAt(utc(12, 0), TZ).key).toBe("morning"); // 06:00
    expect(phaseAt(utc(17, 0), TZ).key).toBe("afternoon"); // 11:00
    expect(phaseAt(utc(23, 59), TZ).key).toBe("afternoon"); // 17:59
    expect(phaseAt(new Date(Date.UTC(2026, 0, 2, 0, 0)), TZ).key).toBe("night"); // 18:00
  });

  it("con panas en AFK manda la compañía, salvo de madrugada", () => {
    const night = phaseAt(utc(2, 0), TZ); // 20:00 anterior en CDMX: noche
    expect(presenceFor(night, 1).activities[0].name).toContain("1 pana ");
    expect(presenceFor(night, 3).activities[0].name).toContain("3 panas");
    const sleep = phaseAt(utc(8, 0), TZ); // 02:00
    expect(presenceFor(sleep, 2).status).toBe("dnd");
  });
});

describe("chirpPcm", () => {
  it("genera PCM válido en frames de 20 ms y cae a join si el tipo no existe", () => {
    const join = chirpPcm("join");
    expect(join.length).toBeGreaterThan(0);
    expect(join.length % 3840).toBe(0);
    expect(chirpPcm("arriveFirst").length).toBeGreaterThan(join.length);
    expect(chirpPcm("no-existe").length).toBe(join.length);
  });
});

describe("canPlayChirp", () => {
  const base = { hour: 15, now: 1_000_000, lastGlobalAt: 0, lastByUserAt: 0 };
  it("aplica silencio nocturno y enfriamientos", () => {
    expect(canPlayChirp({ ...base, hour: 3 }).ok).toBe(false);
    expect(canPlayChirp({ ...base, lastByUserAt: base.now - 10_000 }).ok).toBe(false);
    expect(canPlayChirp({ ...base, lastGlobalAt: base.now - 1_000 }).ok).toBe(false);
    expect(canPlayChirp(base).ok).toBe(true);
  });
});

describe("registerPresence", () => {
  function setup(initialNow: number, overrides: Record<string, unknown> = {}) {
    const playChirp = vi.fn(() => true);
    const { client, handlers, channel } = fakeClient();
    let now = initialNow;
    const reg = registerPresence(client, {
      guildId: "g1",
      afkChannelId: "afk",
      enabled: true,
      soundEnabled: true,
      playChirp,
      timeZone: TZ,
      now: () => now,
      tickMs: 60_000,
      ...overrides,
    });
    return { client, handlers, channel, playChirp, reg, setNow: (v: number) => (now = v) };
  }

  it("suena al entrar (primera visita arpegio), al entrar otro, y al salir quedando gente; no al salir el último", () => {
    const t0 = Date.UTC(2026, 0, 1, 21, 0); // 15:00 CDMX
    const s = setup(t0);
    s.handlers.get("ready")!();
    expect(s.client.user.setPresence).toHaveBeenCalled();
    const lastCall = (s.client.user.setPresence.mock.calls as unknown as Array<[{ status: string }]>).at(-1)!;
    expect(lastCall[0].status).toBe("online");

    const u1 = member("u1");
    const u2 = member("u2");
    s.channel.members.set("u1", u1);
    s.handlers.get("voiceStateUpdate")!(state(u1, null), state(u1, "afk"));
    expect(s.playChirp).toHaveBeenCalledWith("arriveFirst");

    s.setNow(t0 + 3_000);
    s.channel.members.set("u2", u2);
    s.handlers.get("voiceStateUpdate")!(state(u2, null), state(u2, "afk"));
    expect(s.playChirp).toHaveBeenCalledWith("join");

    s.setNow(t0 + 40_000);
    s.channel.members.delete("u1");
    s.handlers.get("voiceStateUpdate")!(state(u1, "afk"), state(u1, "gaming"));
    expect(s.playChirp).toHaveBeenCalledWith("leave");

    s.setNow(t0 + 80_000);
    s.channel.members.delete("u2");
    const calls = s.playChirp.mock.calls.length;
    s.handlers.get("voiceStateUpdate")!(state(u2, "afk"), state(u2, null));
    expect(s.playChirp.mock.calls.length).toBe(calls); // era el último: sin sonido
    s.reg.stop();
  });

  it("de madrugada no suena y la presencia es dnd", () => {
    const t0 = Date.UTC(2026, 0, 1, 9, 0); // 03:00 CDMX
    const s = setup(t0);
    s.handlers.get("ready")!();
    const lastCall = (s.client.user.setPresence.mock.calls as unknown as Array<[{ status: string }]>).at(-1)!;
    expect(lastCall[0].status).toBe("dnd");
    const u1 = member("u1");
    s.channel.members.set("u1", u1);
    s.handlers.get("voiceStateUpdate")!(state(u1, null), state(u1, "afk"));
    expect(s.playChirp).not.toHaveBeenCalled();
    s.reg.stop();
  });

  it("ignora bots y otros canales, y apagado no hace nada", () => {
    const t0 = Date.UTC(2026, 0, 1, 21, 0);
    const s = setup(t0);
    s.handlers.get("ready")!();
    const bot = member("otrobot", true);
    s.handlers.get("voiceStateUpdate")!(state(bot, null), state(bot, "afk"));
    const u1 = member("u1");
    s.handlers.get("voiceStateUpdate")!(state(u1, null), state(u1, "gaming"));
    expect(s.playChirp).not.toHaveBeenCalled();
    s.reg.stop();

    const off = setup(t0, { enabled: false });
    off.handlers.get("ready")!();
    expect(off.client.user.setPresence).not.toHaveBeenCalled();
    off.reg.stop();
  });
});
