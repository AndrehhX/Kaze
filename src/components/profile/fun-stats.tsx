"use client";

import { computeFunStats, type Dna } from "@/lib/dna";

/** Datos curiosos del perfil: comparaciones divertidas con datos reales de la biblioteca. */
export function FunStats({ dna }: { dna: Dna }) {
  const stats = computeFunStats(dna);
  if (!stats.length)
    return <p className="text-sm text-muted">Añade y mira algunos animes para descubrir cuántas temporadas de Game of Thrones llevas encima.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {stats.map((s) => (
        <li key={s.id} className="rounded-xl border border-line bg-bg/40 p-4">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-xl" aria-hidden>
              {s.emoji}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">{s.label}</p>
              <p className="font-display text-2xl font-bold leading-tight text-fg break-words">{s.value}</p>
            </div>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted">{s.hint}</p>
        </li>
      ))}
    </ul>
  );
}
