import { describe, expect, it } from "vitest";
import { buildServerOptions } from "@/lib/media/server-options";
import type { ResolvedStream } from "@/lib/media/providers/stream/types";

function stream(input: Partial<ResolvedStream>): ResolvedStream {
  return {
    asset: {
      id: "asset",
      kind: "mp4",
      src: "https://example.test/video.mp4",
      subtitles: [],
      markers: [],
      duration: 100,
    },
    ...input,
  } as ResolvedStream;
}

describe("opciones de calidad del reproductor", () => {
  it("no inventa 1080p por ser MP4 cuando el proveedor no informa resolución", () => {
    expect(buildServerOptions("clean", stream({}), "fast", null)).toEqual([]);
  });

  it("usa la resolución informada y ordena la más alta primero", () => {
    const mp4 = stream({ quality: "720p" });
    const hls = stream({
      quality: "1080p",
      asset: { ...stream({}).asset, kind: "hls", src: "https://example.test/video.m3u8" },
    });

    expect(buildServerOptions("clean", mp4, "fast", hls)).toEqual([
      {
        id: "fast",
        name: "1080p",
        badge: "HLS",
        description: "Streaming por segmentos",
      },
      {
        id: "clean",
        name: "720p",
        badge: "MP4 Directo",
        description: "Directo desde el CDN, sin proxy",
      },
    ]);
  });

  it("conserva servidores distintos aunque ambos informen 1080p", () => {
    const mp4 = stream({ quality: "1080p" });
    const hls1080 = stream({
      quality: "1080p",
      asset: { ...stream({}).asset, kind: "hls", src: "https://example.test/video.m3u8" },
    });
    const hls720 = stream({
      quality: "720p",
      asset: { ...stream({}).asset, kind: "hls", src: "https://example.test/video-720.m3u8" },
    });

    expect(buildServerOptions("clean", mp4, "fast", hls1080).map((option) => [option.id, option.name, option.badge])).toEqual([
      ["clean", "1080p", "MP4 Directo"],
      ["fast", "1080p", "HLS"],
    ]);
    expect(buildServerOptions("clean", mp4, "fast", hls720).map((option) => option.name)).toEqual(["1080p", "720p"]);
    expect(buildServerOptions("clean", mp4, "fast", hls1080, "fast").map((option) => option.id)).toEqual(["fast", "clean"]);
  });
});
