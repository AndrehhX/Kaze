import { afterEach, describe, expect, it, vi } from "vitest";
import { isStreamAvailable, isStreamCompatible } from "@/lib/media/stream-availability";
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

function box(type: string, ...payload: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.reduce((size, part) => size + part.length, 0));
  header.write(type, 4, "ascii");
  return Buffer.concat([header, ...payload]);
}

function track(handler: string, ...entries: Buffer[]) {
  const count = Buffer.alloc(8);
  count.writeUInt32BE(entries.length, 4);
  const descriptions = box("stsd", count, ...entries);
  return box("trak", box("mdia",
    box("hdlr", Buffer.alloc(8), Buffer.from(handler)),
    box("minf", box("stbl", descriptions)),
  ));
}

function aacTrack(audioObjectType = 2) {
  const config = Buffer.from([5, 2, audioObjectType << 3, 0]);
  const decoder = Buffer.concat([Buffer.from([4, 13 + config.length, 0x40]), Buffer.alloc(12), config]);
  const es = Buffer.concat([Buffer.from([3, 3 + decoder.length, 0, 1, 0]), decoder]);
  return track("soun", box("mp4a", Buffer.alloc(28), box("esds", Buffer.alloc(4), es)));
}

function initMp4(video?: string, audioObjectType = 2) {
  return box("moov", ...(video ? [track("vide", box(video))] : []), aacTrack(audioObjectType));
}

function transportStream() {
  const packet = (pid: number, section: number[]) => {
    const buffer = Buffer.alloc(188, 0xff);
    buffer.set([0x47, 0x40 | pid >> 8, pid & 255, 0x10, 0]);
    buffer.set(section, 5);
    return buffer;
  };
  const pat = [0, 0xb0, 13, 0, 1, 0xc1, 0, 0, 0, 1, 0xe1, 0, 0, 0, 0, 0];
  const pmt = [2, 0xb0, 23, 0, 1, 0xc1, 0, 0, 0xe1, 1, 0xf0, 0,
    0x1b, 0xe1, 1, 0xf0, 0, 0x0f, 0xe1, 2, 0xf0, 0, 0, 0, 0, 0];
  return Buffer.concat([packet(0, pat), packet(256, pmt)]);
}

function serve(resources: Record<string, string | Buffer>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const content = resources[String(input)];
    if (typeof content === "string") return new Response(content);
    if (!content) return new Response(null, { status: 404 });
    const range = new Headers(init?.headers).get("range");
    const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
    if (!match) return new Response(new Uint8Array(content));
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), content.length - 1);
    if (end < start) return new Response(null, { status: 416 });
    return new Response(new Uint8Array(content.subarray(start, end + 1)), {
      status: 206,
      headers: { "content-range": `bytes ${start}-${end}/${content.length}` },
    });
  });
}

const media = "https://test-streams.mux.dev/codec-test/";

describe("fuentes para el modo H.264", () => {
  it("mira las pistas del MP4 aunque moov esté después del vídeo", async () => {
    const src = media + "late-moov.mp4";
    const mdat = box("mdat", Buffer.alloc(96 * 1024));
    const fetchSpy = serve({ [src]: Buffer.concat([mdat, initMp4("avc1")]) });
    await expect(isStreamCompatible(asset("mp4", src), "h264")).resolves.toBe(true);
    expect(fetchSpy.mock.calls.map(([, options]) => new Headers(options?.headers).get("range"))).toEqual([
      "bytes=0-32767", `bytes=${mdat.length}-${mdat.length + 32767}`,
    ]);
  });

  it("rechaza AV1 en modo H.264 y conserva la comprobación anterior en modo AV1", async () => {
    const src = media + "video-av1.mp4";
    const fetchSpy = serve({ [src]: initMp4("av01") });
    const compatible = isStreamCompatible(asset("mp4", src), "h264");
    expect(isStreamCompatible(asset("mp4", src), "h264")).toBe(compatible);
    await expect(compatible).resolves.toBe(false);
    await expect(isStreamCompatible(asset("mp4", src), "av1")).resolves.toBe(true);
    expect(fetchSpy.mock.calls.map(([, options]) => new Headers(options?.headers).get("range"))).toEqual([
      "bytes=0-32767", "bytes=0-0",
    ]);
  });

  it("rechaza un audio MPEG-4 que no sea AAC compatible", async () => {
    const src = media + "avc-incompatible-audio.mp4";
    serve({ [src]: initMp4("avc1", 8) });
    await expect(isStreamCompatible(asset("mp4", src), "h264")).resolves.toBe(false);
  });

  it("detecta AV1 en el init de HLS aunque la lista declare AVC", async () => {
    const src = media + "mislabeled-av1.m3u8";
    serve({
      [src]: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="avc1.640028,mp4a.40.2"\nbad.m3u8\n',
      [media + "bad.m3u8"]: '#EXTM3U\n#EXT-X-MAP:URI="av1-init.mp4"\n#EXTINF:5,\nbad.m4s\n',
      [media + "av1-init.mp4"]: initMp4("av01"),
    });
    await expect(isStreamCompatible(asset("hls", src), "h264")).resolves.toBe(false);
  });

  it("acepta HLS con AVC y AAC en MPEG-TS", async () => {
    const src = media + "avc-ts.m3u8";
    serve({
      [src]: "#EXTM3U\n#EXTINF:5,\ncompatible.ts\n",
      [media + "compatible.ts"]: transportStream(),
    });
    await expect(isStreamCompatible(asset("hls", src), "h264")).resolves.toBe(true);
  });

  it("acepta HLS fMP4 con audio AAC en una lista separada", async () => {
    const src = media + "separate-audio.m3u8";
    serve({
      [src]: '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,AUDIO="audio",CODECS="avc1.640028,mp4a.40.2"\nvideo-only.m3u8\n',
      [media + "video-only.m3u8"]: '#EXTM3U\n#EXT-X-MAP:URI="video-init.mp4"\n#EXTINF:5,\nvideo.m4s\n',
      [media + "audio.m3u8"]: '#EXTM3U\n#EXT-X-MAP:URI="audio-init.mp4"\n#EXTINF:5,\naudio.m4s\n',
      [media + "video-init.mp4"]: box("moov", track("vide", box("avc1"))),
      [media + "audio-init.mp4"]: initMp4(),
      [media + "video.m4s"]: Buffer.from([1]),
      [media + "audio.m4s"]: Buffer.from([1]),
    });
    await expect(isStreamCompatible(asset("hls", src), "h264")).resolves.toBe(true);
  });

  it("solo consulta URLs autorizadas al seguir el init de HLS", async () => {
    const src = media + "external-init.m3u8";
    const fetchSpy = serve({
      [src]: '#EXTM3U\n#EXT-X-MAP:URI="https://unlisted.example/init.mp4"\n#EXTINF:5,\nsegment.m4s\n',
    });
    await expect(isStreamCompatible(asset("hls", src), "h264")).resolves.toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
