import { describe, expect, it, vi } from "vitest";

vi.mock("discord.js", () => ({
  Events: { ClientReady: "ready" },
}));

vi.mock("../../deploy/panbot/ui.mjs", () => ({
  COLORS: { purple: 0xa855f7, red: 0xef4444, green: 0x22c55e, butter: 0xfde047 },
  card: (o: Record<string, unknown>) => o,
}));

const { CHECKS, buildOutageCard, buildRecoveryCard, runChecks } = await import("../../deploy/panbot/status.mjs");

function extractText(payload: unknown): string {
  const p = payload as { kicker?: string; title?: string; body?: string; footer?: string };
  return [p.kicker, p.title, p.body, p.footer].filter(Boolean).join("\n");
}

describe("panbot status auto-reports", () => {
  it("formats outage and recovery cards in clear community language without raw HTTP jargon", () => {
    const animeCheck = CHECKS.find((c) => c.key === "anime")!;
    const rateCard = buildOutageCard(animeCheck, "rate_limit", 1_700_000_000_000);
    const rateText = extractText(rateCard);

    expect(rateText).toContain("Buscador y catálogo de anime limitados temporalmente");
    expect(rateText).toContain("Qué está afectado");
    expect(rateText).toContain("Qué sigue funcionando");
    expect(rateText).not.toMatch(/Detalle técnico|HTTP 500|HTTP 503|fix 500/i);

    const recCard = buildRecoveryCard(animeCheck, 1_700_000_000_000, 1_700_000_240_000);
    const recText = extractText(recCard);
    expect(recText).toContain("Buscador y catálogo de anime restablecidos");
    expect(recText).toContain("4 min");
  });

  it("requires 3 consecutive failures before alerting and 2 good checks before recovery", async () => {
    const sent: unknown[] = [];
    const st: Record<string, unknown> = {};
    let playbackOk = false;

    const probe = vi.fn(async (check: { key: string }) => {
      if (check.key === "playback" && !playbackOk) {
        return { ok: false, kind: "error", detail: "HTTP 404" };
      }
      return { ok: true };
    });

    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 10_000);
    expect(sent).toHaveLength(0);

    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 130_000);
    expect(sent).toHaveLength(0);

    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 250_000);
    expect(sent).toHaveLength(1);
    expect(extractText(sent[0])).toContain("Fallos al cargar episodios en el reproductor");

    playbackOk = true;
    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 370_000);
    expect(sent).toHaveLength(1);

    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 490_000);
    expect(sent).toHaveLength(2);
    expect(extractText(sent[1])).toContain("Reproductor de episodios funcionando otra vez");
  });

  it("suppresses dependent sub-alerts when web or resolver is already down", async () => {    const sent: unknown[] = [];
    const st: Record<string, unknown> = {};
    const probe = vi.fn(async (check: { key: string }) => {
      if (check.key === "web") return { ok: false, kind: "down", detail: "HTTP 502" };
      return { ok: false, kind: "error", detail: "cascade" };
    });

    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 10_000);
    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 130_000);
    expect(sent).toHaveLength(0);
    await runChecks(st, async (p: unknown) => sent.push(p), probe, () => 250_000);

    const titles = sent.map((s) => extractText(s));
    expect(titles.some((t) => t.includes("La web de Orunei no está disponible"))).toBe(true);
    expect(titles.some((t) => t.includes("Buscador y catálogo de anime"))).toBe(false);
    expect(titles.some((t) => t.includes("Reproductor de episodios"))).toBe(false);
  });

  it("no alerta cuando Cloudflare reta la IP del bot (respuesta sin datos)", async () => {
    const sent: unknown[] = [];
    const st: Record<string, unknown> = {};
    const probe = vi.fn(async () => ({ ok: true, unknown: true, detail: "reto de Cloudflare (HTTP 403)" }));

    for (const t of [10_000, 130_000, 250_000, 400_000]) {
      await runChecks(st, async (p: unknown) => sent.push(p), probe, () => t);
    }

    expect(sent).toHaveLength(0);
  });
});
