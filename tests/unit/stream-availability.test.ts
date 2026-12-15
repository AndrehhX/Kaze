import { afterEach, describe, expect, it, vi } from "vitest";
import { isStreamAvailable } from "@/lib/media/stream-availability";
import type { MediaAsset } from "@/lib/media/types";

function asset(kind: MediaAsset["kind"], src: string): MediaAsset {
  return { id: "test", kind, src, subtitles: [], markers: [], duration: 60 };
}

afterEach(() => vi.restoreAllMocks());

describe("comprobación ligera de fuentes", () => {
  it("descarta MP4 que el servidor responde con 403", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 403 }));
    await expect(isStreamAvailable(asset("mp4", "https://a.mp4upload.com/video.mp4"))).resolves.toBe(false);
  });

  it("no consulta destinos locales o privados", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    await expect(isStreamAvailable(asset("mp4", "http://127.0.0.1:8080/private.mp4"))).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("acepta MP4 que devuelve un byte con Range", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new Uint8Array([1]), {
      status: 206,
      headers: { "content-range": "bytes 0-0/100", "content-type": "video/mp4" },
    }));

    await expect(isStreamAvailable(asset("mp4", "https://a.mp4upload.com/video.mp4"))).resolves.toBe(true);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get("range")).toBe("bytes=0-0");
  });

  it("descarta HLS si el primer segmento devuelve 404", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("#EXTM3U\n#EXTINF:5,\nsegment.ts\n", {
        status: 200,
        headers: { "content-type": "application/vnd.apple.mpegurl" },
      }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    await expect(isStreamAvailable(asset("hls", "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"))).resolves.toBe(false);
  });

  it("acepta HLS si el manifiesto y el primer segmento responden", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("#EXTM3U\n#EXTINF:5,\nsegment.ts\n", {
        status: 200,
        headers: { "content-type": "application/vnd.apple.mpegurl" },
      }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 206 }));

    await expect(isStreamAvailable(asset("hls", "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"))).resolves.toBe(true);
  });
});
