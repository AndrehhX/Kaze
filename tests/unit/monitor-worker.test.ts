import { afterEach, describe, expect, it, vi } from "vitest";
import { probe } from "../../deploy/monitor-worker/worker.js";

afterEach(() => vi.restoreAllMocks());

describe("monitor HLS probe", () => {
  it("checks an HLS segment with a byte range on the expected host", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("#EXTM3U\n#EXTINF:6,\nsegment.ts\n"))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 206,
          headers: { "content-range": "bytes 0-2/3000" },
        }),
      );

    const result = await probe({
      url: "https://cdn.test/playlist.m3u8",
      expect: "#EXTM3U",
      hls: true,
      segmentHost: "cdn.test",
    });

    expect(result.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const segmentRequest = fetchSpy.mock.calls[1];
    expect(String(segmentRequest[0])).toBe("https://cdn.test/segment.ts");
    expect(new Headers(segmentRequest[1]?.headers).get("range")).toBe("bytes=0-1023");
  });

  it("finds a Worker segment when the playlist starts with a VPS-routed segment", async () => {
    const workerSegment = "https://cdn.test/worker-segment.ts";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(`#EXTM3U\n#EXTINF:6,\nhttps://resolver.orunei.sbs/api/stream/seg?url=vps\n#EXTINF:6,\n${workerSegment}\n`),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 206,
          headers: { "content-range": "bytes 0-2/3000" },
        }),
      );

    const result = await probe({
      url: "https://cdn.test/playlist.m3u8",
      expect: "#EXTM3U",
      hls: true,
      segmentHost: "cdn.test",
    });

    expect(result.ok).toBe(true);
    expect(String(fetchSpy.mock.calls[1]?.[0])).toBe(workerSegment);
  });

  it("fails when the expected HLS segment host is absent", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("#EXTM3U\n#EXTINF:6,\nhttps://other.test/segment.ts\n"),
    );

    const result = await probe({
      url: "https://cdn.test/playlist.m3u8",
      expect: "#EXTM3U",
      hls: true,
      segmentHost: "cdn.test",
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("servidor esperado");
  });
});
