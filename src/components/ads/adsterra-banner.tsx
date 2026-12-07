"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const DESKTOP_QUERY = "(min-width: 48rem)";

function subscribeToViewport(onChange: () => void) {
  const media = window.matchMedia(DESKTOP_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getViewportSnapshot(): "mobile" | "desktop" {
  return window.matchMedia(DESKTOP_QUERY).matches ? "desktop" : "mobile";
}

function getServerViewportSnapshot(): "mobile" {
  return "mobile";
}

const UNITS = {
  mobile: {
    key: "204579c153ba8a85854045de9ddfda5e",
    width: 320,
    height: 50,
  },
  desktop: {
    key: "9ab8bd629915bbaf089db67c630d53b8",
    width: 728,
    height: 90,
  },
} as const;

type Unit = (typeof UNITS)[keyof typeof UNITS];

export function AdsterraBanner() {
  const slotRef = useRef<HTMLDivElement>(null);
  const viewport = useSyncExternalStore(subscribeToViewport, getViewportSnapshot, getServerViewportSnapshot);
  const unit: Unit = UNITS[viewport];
  const [nearViewport, setNearViewport] = useState(false);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;

    if (typeof IntersectionObserver === "undefined") {
      window.setTimeout(() => setNearViewport(true), 0);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setNearViewport(true);
        observer.disconnect();
      },
      { rootMargin: "250px 0px", threshold: 0.01 },
    );

    observer.observe(slot);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot || !nearViewport) return;

    const config = document.createElement("script");
    config.textContent = `window.atOptions = ${JSON.stringify({
      key: unit.key,
      format: "iframe",
      height: unit.height,
      width: unit.width,
      params: {},
    })};`;

    const loader = document.createElement("script");
    loader.src = `https://bauval.org/22/${unit.key}`;
    loader.async = true;
    loader.dataset.cfasync = "false";

    slot.append(config, loader);
    return () => slot.replaceChildren();
  }, [nearViewport, unit]);

  return (
    <aside className="container-k my-8" aria-label="Publicidad">
      <div className="mx-auto flex w-full max-w-[760px] flex-col items-center gap-2 rounded-xl border border-line bg-surface/60 px-3 py-2">
        <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">
          Publicidad
        </span>
        <div
          ref={slotRef}
          className="flex min-h-[50px] w-full items-center justify-center overflow-hidden md:min-h-[90px]"
          aria-label="Espacio publicitario"
        >
        </div>
      </div>
    </aside>
  );
}
