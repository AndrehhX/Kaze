"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type DetailTabId = "overview" | "cast" | "related" | "community";

const HASH_TO_TAB: Record<string, DetailTabId> = {
  overview: "overview",
  episodes: "overview",
  availability: "overview",
  characters: "cast",
  staff: "cast",
  cast: "cast",
  related: "related",
  manga: "related",
  recommendations: "related",
  trailer: "related",
  reviews: "community",
  discussions: "community",
  friends: "community",
  community: "community",
};

const TABS: Array<{ id: DetailTabId; label: string; shortLabel: string }> = [
  { id: "overview", label: "Episodios y Resumen", shortLabel: "Episodios" },
  { id: "cast", label: "Personajes y Equipo", shortLabel: "Reparto" },
  { id: "related", label: "Relaciones y Manga", shortLabel: "Relaciones" },
  { id: "community", label: "Comunidad", shortLabel: "Comunidad" },
];

export function AnimeDetailTabs({
  overview,
  cast,
  related,
  community,
}: {
  overview: ReactNode;
  cast: ReactNode;
  related: ReactNode;
  community: ReactNode;
}) {
  const [active, setActive] = useState<DetailTabId>("overview");

  useEffect(() => {
    const syncHash = () => {
      const hash = window.location.hash.replace(/^#/, "").toLowerCase();
      const target = HASH_TO_TAB[hash];
      if (!target) return;
      setActive(target);
      if (hash && hash !== target) {
        requestAnimationFrame(() => {
          document.getElementById(hash)?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    };
    const raf = requestAnimationFrame(syncHash);
    window.addEventListener("hashchange", syncHash);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("hashchange", syncHash);
    };
  }, []);

  const panels: Record<DetailTabId, ReactNode> = {
    overview,
    cast,
    related,
    community,
  };

  return (
    <>
      <nav aria-label="Secciones de la ficha" className="k-nav sticky top-[var(--k-nav-h)] z-40 mt-8">
        <div role="tablist" className="container-k scrollbar-none flex items-center gap-1 overflow-x-auto py-1.5">
          {TABS.map((t) => {
            const selected = active === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={selected}
                aria-controls={`panel-${t.id}`}
                data-active={selected}
                onClick={() => setActive(t.id)}
                className={cn(
                  "k-nav-item !min-h-10 shrink-0 rounded-[var(--k-radius-btn)] text-[0.8125rem] sm:text-sm transition-colors",
                  selected && "bg-primary/15 text-primary-ink font-semibold",
                )}
              >
                <span className="sm:hidden">{t.shortLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <div id={`panel-${active}`} role="tabpanel" aria-labelledby={`tab-${active}`} className="pb-12">
        {panels[active]}
      </div>
    </>
  );
}
