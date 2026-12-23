import { describe, expect, it } from "vitest";
import { initialCodecPreference, isAppleMobile } from "@/lib/media/codec-preference";

const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15", platform: "iPhone", maxTouchPoints: 5 };
const ipadOS = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", platform: "MacIntel", maxTouchPoints: 5 };
const windows = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124", platform: "Win32", maxTouchPoints: 0 };
const macDesktop = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 0 };

describe("preferencia de códec del reproductor", () => {
  it("detecta Apple móvil (iOS y iPadOS que se anuncia como Mac)", () => {
    expect(isAppleMobile(iphone)).toBe(true);
    expect(isAppleMobile(ipadOS)).toBe(true);
    expect(isAppleMobile(windows)).toBe(false);
    expect(isAppleMobile(macDesktop)).toBe(false);
  });

  it("pide H.264 en Apple y AV1 en el resto por defecto", () => {
    expect(initialCodecPreference(null, iphone)).toBe("h264");
    expect(initialCodecPreference(null, windows)).toBe("av1");
  });

  it("pide H.264 cuando el navegador no puede decodificar AV1 (pantalla negra)", () => {
    expect(initialCodecPreference(null, windows, false)).toBe("h264");
    expect(initialCodecPreference(null, windows, true)).toBe("av1");
    expect(initialCodecPreference("av1", windows, false)).toBe("h264");
  });

  it("respeta la elección manual de H.264 (pantalla verde con AV1)", () => {
    expect(initialCodecPreference("h264", windows)).toBe("h264");
  });
});
