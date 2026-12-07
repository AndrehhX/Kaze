import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Player } from "@/components/player/player";
import { DEFAULT_PLAYER, useSettings } from "@/stores/settings";
import type { PlaybackGrant } from "@/lib/media/types";

vi.mock("@/components/player/use-hls", () => ({
  useHls: () => ({
    state: { levels: [], currentLevel: -1, autoLevel: true, audioTracks: [], audioTrack: 0, subtitleTracks: [], fatal: null, engine: "progressive" },
    setLevel: vi.fn(),
    setAudio: vi.fn(),
    setHlsSubtitle: vi.fn(),
    hls: { current: null },
  }),
}));

vi.mock("@/components/player/enhance", () => ({
  enhanceSupported: () => false,
  useEnhance: () => {},
  webgpuAvailable: async () => false,
}));

function makeGrant(seriesId = "21", episodeId = "1"): PlaybackGrant {
  return {
    sessionId: `${seriesId}-${episodeId}`,
    series: {
      id: seriesId,
      title: `Anime ${seriesId}`,
      titleJp: `Anime ${seriesId}`,
      license: { name: "Test", url: "", attribution: "" },
      demo: false,
      color: "#a855f7",
      anilistId: Number(seriesId),
      banner: "",
      cover: "",
    },
    episode: {
      id: episodeId,
      number: Number(episodeId),
      title: `Episodio ${episodeId}`,
      synopsis: "",
      thumbnail: "",
    },
    asset: {
      id: `asset-${seriesId}-${episodeId}`,
      kind: "mp4",
      src: `https://example.com/${seriesId}/${episodeId}.mp4`,
      duration: 1440,
      subtitles: [],
      markers: [],
    },
    next: null,
    prev: null,
    episodes: [],
    expiresAt: Date.now() + 3_600_000,
  };
}

describe("Player mute & unmute behavior", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "textTracks", {
      configurable: true,
      value: { length: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    useSettings.setState({
      hydrated: true,
      player: { ...DEFAULT_PLAYER, volume: 0.8, muted: false },
      updatedAt: 1000,
    });
  });

  it("toggles mute and unmute cleanly via button and M shortcut", async () => {
    const user = userEvent.setup();
    const { container } = render(<Player grant={makeGrant()} autoPlay={false} persist={false} />);
    const video = container.querySelector("video")!;
    expect(video.muted).toBe(false);
    expect(video.volume).toBeCloseTo(0.8);

    await user.click(screen.getByRole("button", { name: "Mute (M)" }));
    expect(video.muted).toBe(true);
    expect(useSettings.getState().player.muted).toBe(true);

    const unmuteBtn = screen.getByRole("button", { name: "Unmute (M)" });
    await user.click(unmuteBtn);
    expect(video.muted).toBe(false);
    expect(video.volume).toBeCloseTo(0.8);
    expect(useSettings.getState().player.muted).toBe(false);
    expect(screen.getByRole("button", { name: "Mute (M)" })).toBeInTheDocument();

    const region = screen.getByRole("region");
    fireEvent.keyDown(region, { key: "m" });
    expect(video.muted).toBe(true);
    fireEvent.keyDown(region, { key: "m" });
    expect(video.muted).toBe(false);
  });

  it("recovers non-zero volume when unmuting after volume was lowered to 0", async () => {
    const user = userEvent.setup();
    const { container, unmount } = render(<Player grant={makeGrant("21", "1")} autoPlay={false} persist={false} />);
    const video = container.querySelector("video")!;
    const slider = screen.getByLabelText("Volumen");

    fireEvent.change(slider, { target: { value: "0" } });
    expect(video.volume).toBe(0);
    expect(video.muted).toBe(true);
    expect(useSettings.getState().player).toMatchObject({ volume: 0, muted: true });

    unmount();

    // Even when mounting another anime while stuck at volume 0 + muted true, clicking Unmute restores audible volume.
    const { container: c2 } = render(<Player grant={makeGrant("154587", "1")} autoPlay={false} persist={false} />);
    const video2 = c2.querySelector("video")!;
    expect(video2.muted).toBe(true);
    expect(video2.volume).toBe(0);

    await user.click(screen.getByRole("button", { name: "Unmute (M)" }));

    expect(video2.muted).toBe(false);
    expect(video2.volume).toBeGreaterThan(0.5);
    expect(useSettings.getState().player.muted).toBe(false);
    expect(useSettings.getState().player.volume).toBeGreaterThan(0.5);
  });

  it("stays in sync when hydrated/remote muted settings arrive after <video> mount", async () => {
    const user = userEvent.setup();
    useSettings.setState({ hydrated: false, player: { ...DEFAULT_PLAYER, volume: 0.9, muted: false }, updatedAt: 0 });
    const { container } = render(<Player grant={makeGrant()} autoPlay={false} persist={false} />);
    const video = container.querySelector("video")!;
    expect(video.muted).toBe(false);

    act(() => {
      useSettings.setState({ hydrated: true, player: { ...DEFAULT_PLAYER, volume: 0.6, muted: true }, updatedAt: 2000 });
    });

    expect(video.muted).toBe(true);
    expect(video.volume).toBeCloseTo(0.6);

    await user.click(screen.getByRole("button", { name: "Unmute (M)" }));
    expect(video.muted).toBe(false);
    expect(video.volume).toBeCloseTo(0.6);
    expect(useSettings.getState().player.muted).toBe(false);
  });
});
