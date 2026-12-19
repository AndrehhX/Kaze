import { cn } from "@/lib/utils";

/**
 * Decoración navideña dibujada con SVG/CSS (sin assets externos).
 * Solo la usa el tema "navidad"; todo es aria-hidden y no intercepta clics.
 */

/** Rama de pino de esquina con bolas y bayas. Crece desde la esquina superior izquierda. */
export function PineCorner({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 160" className={cn("pointer-events-none select-none", className)} aria-hidden focusable="false">
      {/* Masa frondosa pegada a la esquina: hojas anchas superpuestas */}
      <g>
        <ellipse cx="22" cy="14" rx="24" ry="10" fill="#1d5c38" transform="rotate(28 22 14)" />
        <ellipse cx="14" cy="30" rx="24" ry="10" fill="#237048" transform="rotate(62 14 30)" />
        <ellipse cx="38" cy="26" rx="25" ry="10" fill="#2a7d4e" transform="rotate(12 38 26)" />
        <ellipse cx="30" cy="46" rx="24" ry="10" fill="#1d5c38" transform="rotate(48 30 46)" />
        <ellipse cx="50" cy="44" rx="24" ry="10" fill="#237048" transform="rotate(22 50 44)" />
        <ellipse cx="42" cy="64" rx="22" ry="9" fill="#2a7d4e" transform="rotate(52 42 64)" />
        <ellipse cx="62" cy="62" rx="22" ry="9" fill="#1d5c38" transform="rotate(18 62 62)" />
        <ellipse cx="54" cy="82" rx="20" ry="8" fill="#237048" transform="rotate(48 54 82)" />
        <ellipse cx="72" cy="80" rx="20" ry="8" fill="#2a7d4e" transform="rotate(24 72 80)" />
        <ellipse cx="66" cy="98" rx="17" ry="7" fill="#1d5c38" transform="rotate(42 66 98)" />
      </g>
      {/* Agujas cortas por encima para el borde dentado */}
      <g stroke="#2f9e6e" strokeWidth="4" strokeLinecap="round" fill="none" opacity="0.9">
        <path d="M18 10 L6 24 M34 18 L24 34 M48 34 L36 50 M62 52 L50 68 M72 72 L62 88" />
        <path d="M10 26 L26 32 M26 44 L42 50 M42 62 L58 68 M58 80 L72 86" />
      </g>
      {/* Bola dorada grande */}
      <circle cx="21" cy="22" r="8.5" fill="#f2c14e" />
      <circle cx="18" cy="18.5" r="2.4" fill="#fff7e0" opacity="0.9" />
      {/* Bola roja */}
      <circle cx="47" cy="40" r="7" fill="#d64545" />
      <circle cx="44.5" cy="37" r="2" fill="#ffd9d4" opacity="0.9" />
      {/* Bola dorada pequeña */}
      <circle cx="66" cy="66" r="5.5" fill="#f2c14e" />
      <circle cx="64" cy="63.5" r="1.6" fill="#fff7e0" opacity="0.9" />
      {/* Bayas */}
      <g fill="#e85d75">
        <circle cx="33" cy="56" r="3" />
        <circle cx="40" cy="61" r="2.4" />
        <circle cx="29" cy="63" r="2.2" />
      </g>
    </svg>
  );
}

/** Acebo: dos hojas verdes y tres bayas rojas. */
export function Holly({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn("pointer-events-none select-none", className)} aria-hidden focusable="false">
      <path d="M23 26C12 25 5 17 6 5c10 2 17 11 17 21Z" fill="#2e7d4f" />
      <path d="M25 26c11-1 18-9 17-21-10 2-17 11-17 21Z" fill="#35945e" />
      <path d="M23 26C16 18 12 12 8 7M25 26c7-8 11-14 15-19" stroke="#1d5c38" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <circle cx="24" cy="31" r="4.6" fill="#dc2b3a" />
      <circle cx="16.5" cy="34" r="3.6" fill="#c91f30" />
      <circle cx="31.5" cy="34" r="3.6" fill="#c91f30" />
      <circle cx="22.5" cy="29" r="1.4" fill="#ffd9d4" />
    </svg>
  );
}

/** Dos regalitos apoyados en la esquina (caja + lazo vía .k-xmas-gift). */
export function Gifts({ className }: { className?: string }) {
  return (
    <span className={cn("pointer-events-none inline-flex select-none items-end gap-1.5", className)} aria-hidden>
      <span className="k-xmas-gift text-[#f2c14e]" style={{ width: 34, height: 28, background: "linear-gradient(180deg,#b3202e,#8f1420)" }} />
      <span className="k-xmas-gift text-[#e85d75]" style={{ width: 24, height: 20, background: "linear-gradient(180deg,#1f6b43,#14532d)" }} />
    </span>
  );
}

/** Copo de nieve de trazo fino (giro lento opcional vía .k-xmas-spin-slow). */
export function SnowGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("pointer-events-none select-none", className)} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden focusable="false">
      <path d="M12 2v20M4 6l16 12M20 6L4 18" />
      <path d="M12 2l-2.5 3M12 2l2.5 3M12 22l-2.5-3M12 22l2.5-3" />
    </svg>
  );
}
