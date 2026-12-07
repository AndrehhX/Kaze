import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteStore } from "@/lib/data/remote";
import { useProgress } from "@/stores/progress";

const episode = (episodeId: string, position = 42) => ({
  seriesId: "21",
  episodeId,
  position,
  duration: 1200,
  title: null,
});

function connect(saveProgress = vi.fn<RemoteStore["saveProgress"]>().mockResolvedValue(undefined)) {
  useProgress.getState().setRemote({ saveProgress } as unknown as RemoteStore);
  return saveProgress;
}

describe("sincronización del progreso web", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useProgress.setState({ items: {} });
  });

  afterEach(() => {
    useProgress.getState().setRemote(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("envía una sola vez el mismo avance al pausar y salir", async () => {
    const saveProgress = connect();
    const { save } = useProgress.getState();

    save(episode("1"), { flush: true });
    save(episode("1"), { flush: true });
    await vi.advanceTimersByTimeAsync(5);
    save(episode("1"), { flush: true });
    await vi.advanceTimersByTimeAsync(30_000);

    expect(saveProgress).toHaveBeenCalledTimes(1);
    expect(useProgress.getState().get("21", "1")?.position).toBe(42);
  });

  it("envía el progreso pendiente de cada episodio", async () => {
    const saveProgress = connect();
    const { save } = useProgress.getState();

    save(episode("1"));
    save(episode("2", 21));
    await vi.advanceTimersByTimeAsync(30_000);

    expect(saveProgress.mock.calls.map(([item]) => [item.episodeId, item.position])).toEqual([
      ["1", 42],
      ["2", 21],
    ]);
  });

  it("reintenta el último avance cuando falla una escritura", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const saveProgress = connect(vi.fn<RemoteStore["saveProgress"]>()
      .mockRejectedValueOnce(new Error("Red interrumpida"))
      .mockResolvedValue(undefined));
    useProgress.getState().save(episode("1"), { flush: true });
    await vi.advanceTimersByTimeAsync(30_001);
    expect(saveProgress).toHaveBeenCalledTimes(2);
  });

  it("descarta el envío pendiente de una cuenta al iniciar otra", async () => {
    const oldRemote = connect();
    useProgress.getState().save(episode("1"));
    const newRemote = connect();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(oldRemote).not.toHaveBeenCalled();
    expect(newRemote).not.toHaveBeenCalled();
  });
});
