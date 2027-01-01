"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ArrowUpRight, Gift, Snowflake, Star } from "lucide-react";
import { cn } from "@/lib/utils";

type WinterDoor = {
  day: number;
  title: string;
  note: string;
  href?: string;
  cta?: string;
  special?: boolean;
};

/**
 * Calendario de invierno: una puerta por día del 19 al 31 de diciembre.
 * Se abre según la fecha LOCAL del visitante (no la del servidor), así que
 * «hoy» es el día que marca su calendario y la última puerta cae en Nochevieja.
 */
const DOORS: WinterDoor[] = [
  { day: 19, title: "Tokyo Godfathers", note: "Tres vagabundos, un bebé y Tokio bajo la nieve. La película navideña que no parece navideña.", href: "/anime/759", cta: "Ver ficha" },
  { day: 20, title: "Toradora!", note: "Tsunderes, invierno y el opening más pegajoso de la temporada. Un clásico de diciembre.", href: "/anime/4224", cta: "Ver ficha" },
  { day: 21, title: "Hyouka", note: "Misterios de instituto con estética de invierno. Perfecto con chocolate caliente.", href: "/anime/12189", cta: "Ver ficha" },
  { day: 22, title: "K-On!", note: "Una sala de música, una tetera y amistad. El plan más cozy para vacaciones.", href: "/anime/5680", cta: "Ver ficha" },
  { day: 23, title: "Mushishi", note: "Episodios lentos y atmosféricos para bajar el ritmo antes de Nochebuena.", href: "/anime/457", cta: "Ver ficha" },
  { day: 24, title: "Nochebuena", note: "Abre una sala de cine, invita a tus amigos y hagan maratón juntos hasta el amanecer.", href: "/watch-parties", cta: "Crear sala", special: true },
  { day: 25, title: "Feliz Navidad", note: "Tu año en KAZE ya está envuelto: revive tus horas, géneros y tu personalidad otaku.", href: "/wrapped", cta: "Abrir Wrapped", special: true },
  { day: 26, title: "Barakamon", note: "Una isla, un calígrafo orgulloso y niños que no lo dejan trabajar. Pura calidez.", href: "/anime/20722", cta: "Ver ficha" },
  { day: 27, title: "Wolf Children", note: "Una madre, dos hijos y un invierno que los cambia para siempre.", href: "/anime/12355", cta: "Ver ficha" },
  { day: 28, title: "Natsume Yuujinchou", note: "Youkai amables, té caliente y episodios que abrazan el alma.", href: "/anime/4081", cta: "Ver ficha" },
  { day: 29, title: "Usagi Drop", note: "Un padre improvisado y una niña pequeña. Furioso de lo sensible que es.", href: "/anime/10162", cta: "Ver ficha" },
  { day: 30, title: "Frieren", note: "Viajes largos, inviernos tranquilos y la belleza de las cosas pequeñas.", href: "/anime/154587", cta: "Ver ficha" },
  { day: 31, title: "Nochevieja", note: "Elige el anime que te acompañó este año y despídete con una última maratón.", href: "/discover", cta: "Explorar catálogo", special: true },
];

const noopSubscribe = () => () => {};

/** Fecha local como YYYY-MM-DD (comparable como texto). */
function localDayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function WinterCalendar() {
  // En el servidor no se muestra; en el navegador, según su calendario local.
  const today = useSyncExternalStore(noopSubscribe, localDayKey, () => "");

  if (!today) return null;
  const month = Number(today.slice(5, 7));
  if (month !== 12) return null;

  const year = Number(today.slice(0, 4));
  const todayDay = Number(today.slice(8, 10));
  const doorKey = (day: number) => `${year}-12-${String(day).padStart(2, "0")}`;
  const isOpen = (day: number) => doorKey(day) <= today;
  const current = DOORS.find((d) => d.day === todayDay && isOpen(d.day)) ?? DOORS.find((d) => isOpen(d.day));
  const openCount = DOORS.filter((d) => isOpen(d.day)).length;

  return (
    <section className="container-k mt-16" aria-labelledby="winter-calendar-h">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="k-label text-primary-ink">聖夜 · del 19 al 31 de diciembre</p>
          <h2 id="winter-calendar-h" className="mt-2 font-display text-section">
            Calendario de invierno
          </h2>
          <p className="mt-2 max-w-2xl text-muted">
            Una puerta por día hasta Nochevieja. Cada una se abre a <strong className="text-fg">tu medianoche</strong>, la del calendario de tu dispositivo.
          </p>
        </div>
        <span className="k-chip bg-primary/10 text-primary-ink">
          <Snowflake className="size-3.5" aria-hidden /> {openCount} de {DOORS.length} abiertas
        </span>
      </div>

      <div className="mt-5 grid grid-cols-3 gap-2.5 sm:grid-cols-5 lg:grid-cols-7">
        {DOORS.map((door) => {
          const open = isOpen(door.day);
          const isToday = door.day === todayDay;
          const isLast = door.day === 31;
          const sharedClass = cn(
            "group relative flex aspect-[4/5] flex-col justify-between overflow-hidden rounded-[var(--k-radius-card)] border p-3 transition-all",
            isLast && "lg:col-span-2 lg:aspect-auto",
            open
              ? "border-accent/35 bg-[linear-gradient(160deg,rgb(232_93_117/0.16),rgb(47_158_110/0.12)_55%,rgb(242_193_78/0.14))] hover:-translate-y-0.5 hover:shadow-[var(--k-hover-glow)]"
              : "cursor-not-allowed border-line bg-surface/80 opacity-85",
            isToday && open && "ring-2 ring-accent/70 ring-offset-2 ring-offset-bg",
          );
          const inner = (
            <>
              <span className="flex items-start justify-between">
                <span className={cn("font-display text-2xl leading-none", open ? "text-fg" : "text-fg/80")}>
                  {door.day}
                </span>
                {door.special ? (
                  <Gift className={cn("size-4", open ? "text-accent" : "text-fg/70")} aria-hidden />
                ) : open ? (
                  <Star className="size-4 text-accent" aria-hidden />
                ) : (
                  <Snowflake className="size-4 text-fg/70" aria-hidden />
                )}
              </span>
              <span className="min-w-0">
                <span className={cn("block truncate text-xs font-semibold", open ? "text-fg" : "text-fg/85")}>
                  {open ? door.title : "Cerrada"}
                </span>
                <span className={cn("mt-0.5 block text-[0.65rem]", open ? "text-muted" : "text-fg/70")}>
                  {isToday && open ? "Hoy" : open ? "Abrir" : `Se abre el ${door.day}`}
                </span>
              </span>
              {open && (
                <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent" />
              )}
            </>
          );
          if (!open) {
            return (
              <div
                key={door.day}
                aria-disabled="true"
                title={`Se abre el ${door.day} de diciembre`}
                className={sharedClass}
              >
                {inner}
              </div>
            );
          }
          return (
            <Link
              key={door.day}
              href={door.href ?? "#winter-calendar-h"}
              title={door.title}
              className={sharedClass}
            >
              {inner}
            </Link>
          );
        })}
      </div>

      {current && (
        <div className="k-card mt-4 flex flex-wrap items-center gap-4 p-5">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/15 text-primary-ink">
            {current.special ? <Gift className="size-5" aria-hidden /> : <Star className="size-5" aria-hidden />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              {current.day === todayDay ? "La puerta de hoy" : "Última puerta abierta"} · {current.day} de diciembre
            </p>
            <p className="font-display text-lg text-fg">{current.title}</p>
            <p className="text-sm text-muted">{current.note}</p>
          </div>
          {current.href && (
            <Link href={current.href} className="k-btn k-btn-primary k-btn-sm shrink-0">
              {current.cta ?? "Abrir"} <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
