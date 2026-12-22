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
  it("no inventa 1080p por ser MP4 cuando el proveedor no informa resoluci├│n", () => {
    expect(buildServerOptions("clean", stream({}), "fast", null)).toEqual([]);
  });

  it("usa la resoluci├│n informada y ordena la m├ís alta primero", () => {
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
        verified: false,
      },
      {
        id: "clean",
        name: "720p",
        badge: "MP4 Directo",
        description: "Directo desde el CDN, sin proxy",
        verified: false,
      },
    ]);
  });

  it("mantiene MP4 y HLS como opciones distintas aunque tengan la misma resoluci├│n", () => {
    const mp4 = stream({ quality: "1080p" });
    const hls1080 = stream({
      quality: "1080p",
      asset: { ...stream({}).asset, kind: "hls", src: "https://example.test/video.m3u8" },
    });

    expect(buildServerOptions("clean", mp4, "fast", hls1080)).toEqual([
      { id: "clean", name: "1080p", badge: "MP4 Directo", description: "Directo desde el CDN, sin proxy", verified: false },
      { id: "fast", name: "1080p", badge: "HLS", description: "Streaming por segmentos", verified: false },
    ]);
  });

  it("no etiqueta una fuente con un formato distinto al modo solicitado", () => {
    const hls = stream({
      quality: "1080p",
      asset: { ...stream({}).asset, kind: "hls", src: "https://example.test/video.m3u8" },
    });

    expect(buildServerOptions("clean", hls, "fast", null)).toEqual([]);
    expect(buildServerOptions("clean", null, "fast", hls)).toHaveLength(1);
    expect(buildServerOptions("clean", null, "fast", hls)[0].id).toBe("fast");
  });

  it("toma la resoluci├│n declarada y no la inventa desde el nombre del proveedor", () => {
    const mislabeled = stream({ quality: "720p", serverName: "HD (1080p)" });
    expect(buildServerOptions("clean", mislabeled, "fast", null)[0].name).toBe("720p");
  });

  it("marca como verificada solo la resolución comprobada en el manifiesto", () => {
    const verified = stream({ quality: "1080p", qualityVerified: true });
    expect(buildServerOptions("clean", verified, "fast", null)[0].verified).toBe(true);
    expect(buildServerOptions("clean", stream({ quality: "1080p" }), "fast", null)[0].verified).toBe(false);
  });
});
