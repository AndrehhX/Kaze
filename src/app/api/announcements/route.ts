const CACHE_HEADERS = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };
const TEMPLATES = new Set(["modal", "banner", "card"]);

type Announcement = {
  id?: unknown;
  title?: unknown;
  message?: unknown;
  template?: unknown;
  placement?: unknown;
  url?: unknown;
  buttonText?: unknown;
  frequencyHours?: unknown;
  maxViews?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
};

export async function GET(request: Request) {
  const requestedPlacement = new URL(request.url).searchParams.get("placement");
  const placement = requestedPlacement === "global" ? "global" : "home";
  const endpoint = process.env.ORUNEI_CONSOLE_ANNOUNCEMENTS_URL || "http://127.0.0.1:4179/api/public/announcements";

  try {
    const response = await fetch(`${endpoint}?placement=${placement}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return Response.json({ announcements: [] }, { status: 503, headers: CACHE_HEADERS });

    const payload = await response.json() as { announcements?: Announcement[] };
    const announcements = Array.isArray(payload.announcements)
      ? payload.announcements.slice(0, 20).flatMap((item) => {
          if (typeof item.id !== "string" || typeof item.title !== "string" || typeof item.message !== "string") return [];
          const template = TEMPLATES.has(String(item.template)) ? item.template : "modal";
          const itemPlacement = item.placement === "global" ? "global" : "home";
          if (placement === "global" && itemPlacement !== "global") return [];
          const url = typeof item.url === "string" && item.url.startsWith("https://") ? item.url : "";
          return [{
            id: item.id.slice(0, 64),
            title: item.title.slice(0, 100),
            message: item.message.slice(0, 1_000),
            template,
            placement: itemPlacement,
            url,
            buttonText: typeof item.buttonText === "string" ? item.buttonText.slice(0, 40) : "Ver más",
            frequencyHours: typeof item.frequencyHours === "number" ? Math.min(720, Math.max(1, item.frequencyHours)) : 24,
            maxViews: typeof item.maxViews === "number" ? Math.min(20, Math.max(1, item.maxViews)) : 1,
          }];
        })
      : [];

    return Response.json({ announcements }, { headers: CACHE_HEADERS });
  } catch {
    return Response.json({ announcements: [] }, { status: 503, headers: CACHE_HEADERS });
  }
}
