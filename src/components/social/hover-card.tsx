"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Tarjeta flotante al pasar el cursor o enfocar el disparador.
 *
 * Se renderiza en un portal sobre <body> con posición fija calculada desde el
 * elemento ancla: ningún contenedor con overflow, transform o backdrop-filter
 * puede recortarla (antes la tarjeta "a veces no salía" justo por eso).
 */
export function HoverCard({ card, children, width = 288 }: { card: ReactNode; children: ReactNode; width?: number }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const place = () => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
    const below = r.bottom + 8;
    // Debajo si cabe; si no, encima del disparador.
    const top = below + 200 < window.innerHeight ? below : Math.max(8, r.top - 208);
    setPos({ left, top });
  };
  const show = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    place();
  };
  const hide = () => {
    hideTimer.current = setTimeout(() => setPos(null), 150);
  };
  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  // Con posición fija, la tarjeta debe seguir al ancla al hacer scroll o redimensionar.
  const open = pos !== null;
  useEffect(() => {
    if (!open) return;
    const onMove = () => place();
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <>
      <span ref={anchor} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} className="inline-flex">
        {children}
      </span>
      {pos &&
        createPortal(
          <div
            style={{ position: "fixed", left: pos.left, top: pos.top, width, zIndex: 95 }}
            onMouseEnter={show}
            onMouseLeave={hide}
            onFocus={show}
            onBlur={hide}
          >
            {card}
          </div>,
          document.body,
        )}
    </>
  );
}
