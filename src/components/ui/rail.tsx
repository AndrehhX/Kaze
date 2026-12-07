"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const GLIDE_DURATION_MS = 380;
const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);

function pickPageTarget(el: HTMLUListElement, from: number, dir: 1 | -1): number {
  const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
  const raw = Math.max(0, Math.min(maxLeft, from + dir * Math.max(240, el.clientWidth * 0.85)));
  const pad = Number.parseFloat(getComputedStyle(el).paddingLeft) || 0;
  const items = Array.from(el.children) as HTMLElement[];
  const stops = items.map((li) => Math.max(0, Math.min(maxLeft, li.offsetLeft - pad)));
  const hasDistinctStops = stops.some((s) => Math.abs(s - from) > 8 && Math.sign(s - from) === dir);
  if (!hasDistinctStops) return Math.round(raw);

  if (dir === 1) {
    const within = stops.filter((s) => s > from + 8 && s <= raw + 4);
    const chosen = within.length ? within[within.length - 1] : stops.find((s) => s > from + 8);
    return chosen !== undefined ? Math.min(maxLeft, Math.round(chosen)) : Math.round(raw);
  }
  const within = stops.filter((s) => s < from - 8 && s >= raw - 4);
  const chosen = within.length ? within[0] : [...stops].reverse().find((s) => s < from - 8);
  return chosen !== undefined ? Math.max(0, Math.round(chosen)) : Math.round(raw);
}

/** Horizontal, scroll-snapping content rail with keyboard-accessible paging buttons. */
export function Rail({ children, label, className, itemClassName }: { children: ReactNode[]; label: string; className?: string; itemClassName?: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const animRef = useRef<{ rafId: number; targetLeft: number } | null>(null);
  const edgeRafRef = useRef<number | null>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const updateEdges = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft < 8;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 8;
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  const scheduleEdgeUpdate = useCallback(() => {
    if (edgeRafRef.current !== null) return;
    edgeRafRef.current = requestAnimationFrame(() => {
      edgeRafRef.current = null;
      updateEdges();
    });
  }, [updateEdges]);

  const cancelGlide = useCallback(() => {
    if (animRef.current !== null) {
      cancelAnimationFrame(animRef.current.rafId);
      animRef.current = null;
    }
    if (ref.current) ref.current.style.scrollSnapType = "";
  }, []);

  useEffect(() => {
    updateEdges();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateEdges);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [updateEdges, children.length]);

  useEffect(() => {
    return () => {
      cancelGlide();
      if (edgeRafRef.current !== null) {
        cancelAnimationFrame(edgeRafRef.current);
        edgeRafRef.current = null;
      }
    };
  }, [cancelGlide]);

  const page = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const baseLeft = animRef.current ? animRef.current.targetLeft : el.scrollLeft;
    const targetLeft = pickPageTarget(el, baseLeft, dir);
    const reduced = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced) {
      cancelGlide();
      el.scrollLeft = targetLeft;
      updateEdges();
      return;
    }

    if (animRef.current !== null) cancelAnimationFrame(animRef.current.rafId);
    const startLeft = el.scrollLeft;
    if (Math.abs(targetLeft - startLeft) < 1) {
      cancelGlide();
      updateEdges();
      return;
    }

    // Desactivar CSS scroll-snap temporalmente para que no pelee cuadro a cuadro contra el glide suave.
    el.style.scrollSnapType = "none";
    const startedAt = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / GLIDE_DURATION_MS);
      el.scrollLeft = startLeft + (targetLeft - startLeft) * easeOutQuart(t);
      if (t < 1) {
        animRef.current = { rafId: requestAnimationFrame(step), targetLeft };
      } else {
        el.scrollLeft = targetLeft;
        el.style.scrollSnapType = "";
        animRef.current = null;
        updateEdges();
      }
    };

    animRef.current = { rafId: requestAnimationFrame(step), targetLeft };
  };

  return (
    <div className={cn("group/rail relative", className)}>
      <ul
        ref={ref}
        onScroll={scheduleEdgeUpdate}
        onPointerDown={cancelGlide}
        onWheel={cancelGlide}
        onTouchStart={cancelGlide}
        aria-label={label}
        className="scrollbar-none -mx-[var(--k-gutter)] flex snap-x snap-proximity gap-3 overflow-x-auto scroll-px-[var(--k-gutter)] px-[var(--k-gutter)] pb-4 pt-1 sm:gap-4"
      >
        {children.map((child, i) => (
          <li key={i} className={cn("shrink-0 snap-start", itemClassName ?? "w-[38vw] xs:w-[30vw] sm:w-[22vw] md:w-[17vw] lg:w-[13.5vw] xl:w-[11.5vw] 3xl:w-[180px]")}>
            {child}
          </li>
        ))}
      </ul>
      <button
        type="button"
        aria-label={`Retroceder en ${label}`}
        onClick={() => page(-1)}
        disabled={edges.start}
        className="k-btn k-btn-icon k-panel absolute -left-3 top-[38%] z-10 hidden -translate-y-1/2 opacity-0 transition-[opacity,transform] duration-150 ease-out hover:scale-105 active:scale-95 focus-visible:opacity-100 disabled:!opacity-0 group-hover/rail:opacity-100 md:inline-flex"
      >
        <ChevronLeft className="size-5" />
      </button>
      <button
        type="button"
        aria-label={`Avanzar en ${label}`}
        onClick={() => page(1)}
        disabled={edges.end}
        className="k-btn k-btn-icon k-panel absolute -right-3 top-[38%] z-10 hidden -translate-y-1/2 opacity-0 transition-[opacity,transform] duration-150 ease-out hover:scale-105 active:scale-95 focus-visible:opacity-100 disabled:!opacity-0 group-hover/rail:opacity-100 md:inline-flex"
      >
        <ChevronRight className="size-5" />
      </button>
    </div>
  );
}
