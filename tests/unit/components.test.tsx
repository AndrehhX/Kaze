import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Spoiler } from "@/components/social/spoiler";
import { RatingInput } from "@/components/social/reviews";
import { ContinueWatching } from "@/components/home/personal";
import { ScheduleView } from "@/components/schedule/schedule-view";
import { SiteHeader } from "@/components/shell/site-header";
import { SupportCosmeticsPanel } from "@/components/support/cosmetics-panel";
import { Rail } from "@/components/ui/rail";
import { renderToString } from "react-dom/server";
import { api } from "@/lib/api-client";
import { useAuth } from "@/stores/auth";
import { useLibrary } from "@/stores/library";
import { useProgress } from "@/stores/progress";
import { useState } from "react";

describe("Spoiler shield", () => {
  it("keeps spoiler content inert until the reader reveals it", async () => {
    render(
      <Spoiler active>
        <p>The twist</p>
      </Spoiler>,
    );
    const hidden = screen.getByText("The twist").parentElement!;
    expect(hidden).toHaveAttribute("aria-hidden", "true");
    await userEvent.click(screen.getByRole("button", { name: /mostrar/i }));
    expect(screen.getByText("The twist").parentElement).not.toHaveAttribute("aria-hidden");
  });

  it("renders normally when not a spoiler", () => {
    render(<Spoiler active={false}>visible</Spoiler>);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("RatingInput", () => {
  function Harness() {
    const [v, setV] = useState(0);
    return <RatingInput value={v} onChange={setV} />;
  }
  it("exposes an accessible radio group", async () => {
    render(<Harness />);
    const seven = screen.getByRole("radio", { name: "7 sobre 10" });
    await userEvent.click(seven);
    expect(seven).toHaveAttribute("aria-checked", "true");
    expect(screen.getAllByRole("radio")).toHaveLength(10);
  });
});

describe("library store", () => {
  beforeEach(() => useLibrary.setState({ entries: {}, collections: {}, remote: null, lastCompleted: null }));
  const media = { id: 5, snapshot: { title: "Frieren", titleNative: null, cover: null, banner: null, color: null, episodes: 28, format: "TV", year: 2023, genres: ["Fantasy"], averageScore: 90, studio: "Madhouse", duration: 24 } };

  it("adds, progresses, completes and signals the celebration", () => {
    useLibrary.getState().upsert(media, { status: "CURRENT" });
    useLibrary.getState().update(5, { progress: 27 });
    expect(useLibrary.getState().entries[5].status).toBe("CURRENT");
    useLibrary.getState().update(5, { progress: 28 });
    expect(useLibrary.getState().entries[5].status).toBe("COMPLETED");
    expect(useLibrary.getState().lastCompleted?.mediaId).toBe(5);
  });

  it("bulk updates and removes", () => {
    useLibrary.getState().upsert(media, {});
    useLibrary.getState().upsert({ ...media, id: 6 }, {});
    useLibrary.getState().bulkUpdate([5, 6], { status: "PAUSED" });
    expect(Object.values(useLibrary.getState().entries).every((e) => e.status === "PAUSED")).toBe(true);
    useLibrary.getState().bulkRemove([5, 6]);
    expect(useLibrary.getState().entries).toEqual({});
  });

  it("manages collections and membership", () => {
    useLibrary.getState().upsert(media, {});
    const c = useLibrary.getState().createCollection({ name: "  Comfy  " });
    expect(c.name).toBe("Comfy");
    useLibrary.getState().toggleInCollection(c.id, 5);
    expect(useLibrary.getState().collections[c.id].mediaIds).toEqual([5]);
    useLibrary.getState().toggleInCollection(c.id, 5);
    expect(useLibrary.getState().collections[c.id].mediaIds).toEqual([]);
  });

  it("does not let an older import clobber newer local edits", () => {
    useLibrary.getState().upsert(media, { progress: 10, status: "CURRENT" });
    const local = useLibrary.getState().entries[5];
    const n = useLibrary.getState().importEntries([{ ...local, progress: 2, updatedAt: local.updatedAt - 1000 }]);
    expect(n).toBe(0);
    expect(useLibrary.getState().entries[5].progress).toBe(10);
  });
});

describe("ContinueWatching resilience and progress mergeRemote", () => {
  beforeEach(() => {
    useProgress.setState({ items: {}, hydrated: true });
    useLibrary.setState({ entries: {}, collections: {}, remote: null, lastCompleted: null, hydrated: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("preserves local seriesTitle, thumbnail, and episodeNumber when merging remote rows", () => {
    useProgress.setState({
      hydrated: true,
      items: {
        "21::5": {
          seriesId: "21",
          episodeId: "5",
          episodeNumber: 5,
          title: "Episodio 5",
          seriesTitle: "One Piece",
          thumbnail: "https://img/op.jpg",
          position: 120,
          duration: 1400,
          completed: false,
          updatedAt: 1000,
        },
      },
    });

    useProgress.getState().mergeRemote([
      {
        seriesId: "21",
        episodeId: "5",
        episodeNumber: 0,
        title: null,
        position: 420,
        duration: 1400,
        completed: false,
        updatedAt: 2000,
      },
    ]);

    const merged = useProgress.getState().items["21::5"];
    expect(merged.position).toBe(420);
    expect(merged.seriesTitle).toBe("One Piece");
    expect(merged.thumbnail).toBe("https://img/op.jpg");
    expect(merged.episodeNumber).toBe(5);
  });

  it("falls back to library snapshot title and artwork when batch metadata fails", () => {
    vi.spyOn(api, "batch").mockRejectedValue(new Error("AniList 503"));
    useProgress.setState({
      hydrated: true,
      items: {
        "154587::2": {
          seriesId: "154587",
          episodeId: "2",
          episodeNumber: 2,
          title: null,
          position: 300,
          duration: 1440,
          completed: false,
          updatedAt: 5000,
        },
      },
    });
    useLibrary.getState().upsert(
      {
        id: 154587,
        snapshot: {
          title: "Frieren: Beyond Journey's End",
          titleNative: null,
          cover: "https://img/frieren-cover.jpg",
          banner: "https://img/frieren-banner.jpg",
          color: null,
          episodes: 28,
          format: "TV",
          year: 2023,
          genres: ["Fantasy"],
          averageScore: 91,
          studio: "Madhouse",
          duration: 24,
        },
      },
      { status: "CURRENT" },
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ContinueWatching />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/Frieren: Beyond Journey's End/i)).toBeInTheDocument();
    expect(screen.queryByText(/ANIME · EP/i)).toBeNull();
    const img = screen.getByAltText("Frieren: Beyond Journey's End");
    expect(img).toHaveAttribute("src", "https://img/frieren-banner.jpg");
  });
});

describe("Rail carousel smoothness", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("uses snap-proximity, skips redundant scroll re-renders, and animates arrow paging cleanly", () => {
    let renders = 0;
    function SpyItem({ label }: { label: string }) {
      renders += 1;
      return <div>{label}</div>;
    }

    render(
      <Rail label="Tendencias">
        {Array.from({ length: 8 }, (_, i) => (
          <SpyItem key={i} label={`Anime ${i + 1}`} />
        ))}
      </Rail>,
    );

    const list = screen.getByRole("list", { name: "Tendencias" });
    expect(list.className).toContain("snap-proximity");
    expect(list.className).not.toContain("snap-mandatory");

    let left = 120;
    Object.defineProperty(list, "clientWidth", { configurable: true, get: () => 500 });
    Object.defineProperty(list, "scrollWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(list, "scrollLeft", {
      configurable: true,
      get: () => left,
      set: (v: number) => {
        left = v;
      },
    });
    const scrollToSpy = vi.fn((opts?: ScrollToOptions | number) => {
      if (typeof opts === "object" && opts && typeof opts.left === "number") {
        left = opts.left;
      }
    });
    list.scrollTo = scrollToSpy as typeof list.scrollTo;

    // Primer scroll establece edges={start:false, end:false}; los siguientes dentro del rango no deben re-renderizar hijos.
    vi.useFakeTimers();
    act(() => {
      fireEvent.scroll(list);
      vi.advanceTimersByTime(32);
    });
    const afterFirstEdge = renders;
    act(() => {
      left = 180;
      fireEvent.scroll(list);
      left = 240;
      fireEvent.scroll(list);
      vi.advanceTimersByTime(32);
    });
    expect(renders).toBe(afterFirstEdge);

    // Avanzar pagina suavemente hacia la derecha sin error.
    const nextBtn = screen.getByRole("button", { name: "Avanzar en Tendencias" });
    expect(nextBtn).not.toBeDisabled();
    act(() => {
      fireEvent.click(nextBtn);
      vi.advanceTimersByTime(500);
    });
    expect(left).toBeGreaterThan(240);
  });
});

describe("ScheduleView SSR hydration safety & SiteHeader 1280px spacing", () => {
  it("does not bake server timezone into initial SSR HTML before mount", () => {
    const html = renderToString(<ScheduleView items={[]} />);
    const serverTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (serverTz) {
      expect(html).not.toContain(`(${serverTz})`);
    }
  });

  it("keeps desktop nav compact and prevents right-side toolbar collapse at xl width", () => {
    render(<SiteHeader />);
    const nav = screen.getByRole("navigation", { name: "Principal" });
    const more = screen.getByRole("button", { name: "Más secciones" });
    const search = screen.getByText("Buscar anime…").closest("button")!;
    expect(nav.className).toContain("overflow-hidden");
    expect(more.className).toContain("lg:px-2.5");
    expect(search.className).toContain("w-44");
    expect(search.className).toContain("2xl:w-64");
  });
});

describe("SupportCosmeticsPanel fresh support-me fetch", () => {
  const origFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = origFetch;
    useAuth.setState({ status: "signed-out", user: null, profile: null });
  });

  it("bypasses edge cache via query param + no-store and unlocks Brisa name colors", async () => {
    useAuth.setState({
      status: "signed-in",
      user: { id: "u-brisa" } as never,
      profile: { id: "u-brisa", username: "b4nja", display_name: "B4nj" } as never,
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          supporter: { tier: 1, expires_at: "2027-01-04T04:58:00.000Z", founder: true, show_on_wall: true, equipped: {} },
          activeTier: 1,
          vote: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SupportCosmeticsPanel />
      </QueryClientProvider>,
    );

    const menta = await screen.findByRole("button", { name: /^Menta$/i });
    expect(menta).not.toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [reqUrl, reqInit] = fetchMock.mock.calls[0];
    expect(String(reqUrl)).toMatch(/^\/api\/support\/me\?_=\d+$/);
    expect((reqInit as RequestInit)?.cache).toBe("no-store");
  });
});
