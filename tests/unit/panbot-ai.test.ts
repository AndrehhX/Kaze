import { describe, expect, it, vi } from "vitest";

vi.mock("discord.js", () => ({
  ActionRowBuilder: class {},
  EmbedBuilder: class {},
  Events: { MessageCreate: "messageCreate", InteractionCreate: "interactionCreate" },
  MessageFlags: { Ephemeral: 64 },
  SlashCommandBuilder: class {
    setName() { return this; }
    setDescription() { return this; }
    addIntegerOption() { return this; }
    toJSON() { return {}; }
  },
}));

vi.mock("../../deploy/panbot/kaze-features.mjs", () => ({
  searchAnime: vi.fn(),
  titleOf: vi.fn(),
  kazeButton: vi.fn(),
  colorOf: vi.fn(),
  kazeUrl: vi.fn(),
}));

const { _test } = await import("../../deploy/panbot/ai.mjs");
const { gemini, looksAddressedByName, implicitAddressReason, parseModelJson, buildPanaSystemPrompt, PERSONA_PANA } = _test;

describe("panbot AI implicit addressing", () => {
  it("detects mentions by name or 'bot' without @mention and ignores other bots", () => {
    expect(looksAddressedByName("oye panbot qué recomiendas")).toBe(true);
    expect(looksAddressedByName("cállate Pan Bot jajaja")).toBe(true);
    expect(looksAddressedByName("la bot anda bien dormida hoy")).toBe(true);
    expect(looksAddressedByName("jaja nekotina me robó todo")).toBe(false);
    expect(looksAddressedByName("qué onda banda, alguien juega?")).toBe(false);
  });

  it("evaluates recent active turns only when not replying to someone else", () => {
    const now = 1_700_000_050_000;
    const recentReply = 1_700_000_010_000; // 40s ago
    const oldReply = 1_699_999_900_000; // 150s ago

    expect(implicitAddressReason("panbot dime algo", true, now, 0)).toBe("named");
    expect(implicitAddressReason("enserio dijiste eso?", false, now, recentReply)).toBe("recent");
    expect(implicitAddressReason("enserio dijiste eso?", true, now, recentReply)).toBeNull();
    expect(implicitAddressReason("enserio dijiste eso?", false, now, oldReply)).toBeNull();
    expect(implicitAddressReason("hola qué tal", false, now, 0)).toBeNull();
  });

  it("cools down 429 quota-exhausted models and falls through to healthy models without hammering", async () => {
    const calledModels: string[] = [];
    const origFetch = globalThis.fetch;
    process.env.GEMINI_API_KEY = "test-key";

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const m = url.match(/models\/([^:]+):generateContent/)?.[1] || "";
      calledModels.push(m);
      if (m === "model-exhausted") {
        return new Response(JSON.stringify({ error: { message: "You exceeded your current quota" } }), { status: 429 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "hola pana" }] } }] }), { status: 200 });
    }) as typeof fetch;

    try {
      const models = ["model-exhausted", "gemini-3.1-flash-lite"];
      const r1 = await gemini({ system: "sys", contents: [{ role: "user", parts: [{ text: "hi" }] }], json: false, models });
      expect(r1).toBe("hola pana");
      expect(calledModels).toEqual(["model-exhausted", "gemini-3.1-flash-lite"]);

      calledModels.length = 0;
      const r2 = await gemini({ system: "sys", contents: [{ role: "user", parts: [{ text: "hi2" }] }], json: false, models });
      expect(r2).toBe("hola pana");
      expect(calledModels).toEqual(["gemini-3.1-flash-lite"]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("identifies as Pan (female) with relaxed Latin chat style and injects historical memory cleanly", () => {
    expect(PERSONA_PANA).toContain('"Pan"');
    expect(PERSONA_PANA).toContain("chica");
    expect(PERSONA_PANA).toContain("ola");
    expect(PERSONA_PANA).toContain("apodos");

    expect(parseModelJson('Here is the JSON requested: ```json\n{"reply":"ola q tal","gif":""}\n```')).toEqual({
      reply: "ola q tal",
      gif: "",
    });

    const prompt = buildPanaSystemPrompt({
      groupSummary: "Andreh y wilbi siempre se tiran carrilla.",
      panExamples: ["jajaja tranquilo andreh"],
    });
    expect(prompt).toContain("Andreh y wilbi siempre se tiran carrilla.");
    expect(prompt).toContain("jajaja tranquilo andreh");
  });

  it("omits thinkingBudget=0 on Gemini 3.5+ models that reject it while keeping it on 3.1/2.5", async () => {
    const origFetch = globalThis.fetch;
    process.env.GEMINI_API_KEY = "test-key";
    const bodies: Array<{ model: string; body: Record<string, unknown> }> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const m = String(input).match(/models\/([^:]+):generateContent/)?.[1] || "";
      bodies.push({ model: m, body: JSON.parse(String(init?.body || "{}")) });
      if (m === "gemini-3.5-flash-lite") {
        return new Response(JSON.stringify({ error: { message: "Overloaded" } }), { status: 503 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ola" }] } }] }), { status: 200 });
    }) as typeof fetch;

    try {
      const res = await gemini({
        system: "sys",
        contents: [{ role: "user", parts: [{ text: "ola" }] }],
        json: false,
        fastChat: true,
        models: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
      });
      expect(res).toBe("ola");
      expect(bodies).toHaveLength(2);
      expect((bodies[0].body.generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined();
      expect((bodies[1].body.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({ thinkingBudget: 0 });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
