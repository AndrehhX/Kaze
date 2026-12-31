"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { Clock, Dna as DnaIcon, Film, Sparkles, Star, Target, Trophy } from "lucide-react";
import { useMemo, useState } from "react";
import { computeDna, formatLabel } from "@/lib/dna";
import { saveSeasonGoal, seasonProgress, useAchievements } from "./achievements";
import { toast } from "sonner";
import { statusMeta, LIBRARY_STATUSES, type LibraryEntry } from "@/lib/library/types";
import { useKazeMotion } from "@/lib/motion";
import { useSettings } from "@/stores/settings";
import { EmptyState } from "@/components/ui/primitives";
import { titleCase } from "@/lib/utils";
import { genreLabel } from "@/lib/anilist/browse-params";
import { FunStats } from "./fun-stats";
import { Badge, type ProfileData } from "./profile";

const C = (i: number) => `var(--k-chart-${(i % 5) + 1})`;
const SEASON_ES: Record<string, string> = {
  WINTER: "Invierno",
  SPRING: "Primavera",
  SUMMER: "Verano",
  FALL: "Otoño",
};

/** Hélice doble visual cuyos peldaños muestran los géneros reales de tu biblioteca. */
function Helix({ genres }: { genres: { name: string; share: number }[] }) {
  const { reduced } = useKazeMotion();
  const rungs = genres.slice(0, 10);
  const H = 500;
  const step = H / (rungs.length + 1);
  const path = (phase: number) => {
    let d = "";
    for (let y = 0; y <= H; y += 8) {
      const x = 160 + Math.sin(y / 50 + phase) * 98;
      d += `${y === 0 ? "M" : "L"}${x.toFixed(1)} ${y}`;
    }
    return d;
  };
  return (
    <div className="relative">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-6 rounded-full bg-gradient-to-b from-primary/15 via-accent/10 to-primary/15 blur-2xl"
      />
      <svg
        viewBox={`0 0 320 ${H}`}
        className="relative mx-auto h-[min(64vh,480px)] w-full max-w-xs"
        role="img"
        aria-label={`Hélice de géneros: ${rungs.map((g) => `${genreLabel(g.name)} ${Math.round(g.share * 100)}%`).join(", ")}`}
      >
        <motion.path
          d={path(0)}
          fill="none"
          stroke="var(--k-primary)"
          strokeWidth="3.5"
          strokeLinecap="round"
          initial={{ pathLength: reduced ? 1 : 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.5 }}
        />
        <motion.path
          d={path(Math.PI)}
          fill="none"
          stroke="var(--k-accent)"
          strokeWidth="3.5"
          strokeLinecap="round"
          initial={{ pathLength: reduced ? 1 : 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.5, delay: 0.1 }}
        />
        {rungs.map((g, i) => {
          const y = step * (i + 1);
          const x1 = 160 + Math.sin(y / 50) * 98;
          const x2 = 160 + Math.sin(y / 50 + Math.PI) * 98;
          const mid = (x1 + x2) / 2;
          const half = ((x2 - x1) / 2) * Math.max(0.18, Math.min(1, g.share * 1.6));
          const rightEdge = Math.max(x1, x2);
          const leftEdge = Math.min(x1, x2);
          const placeLeft = rightEdge + 12 > 282;
          const tx = placeLeft ? Math.max(6, leftEdge - 10) : Math.min(314, rightEdge + 10);
          return (
            <g key={g.name}>
              <line x1={x1} x2={x2} y1={y} y2={y} stroke="var(--k-line)" strokeWidth="1.5" strokeDasharray="3 3" />
              <motion.line
                x1={mid}
                x2={mid}
                y1={y}
                y2={y}
                stroke={C(i)}
                strokeWidth="8"
                strokeLinecap="round"
                initial={false}
                animate={{ x1: mid - half, x2: mid + half }}
                transition={{ duration: reduced ? 0 : 0.75, delay: reduced ? 0 : 0.5 + i * 0.06 }}
              />
              <circle cx={x1} cy={y} r="4" fill="var(--k-primary)" />
              <circle cx={x2} cy={y} r="4" fill="var(--k-accent)" />
              <text
                x={tx}
                y={y + 4}
                textAnchor={placeLeft ? "end" : "start"}
                className="fill-fg text-[11px] font-semibold"
              >
                {genreLabel(g.name)} {Math.round(g.share * 100)}%
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function Bars({ items, label }: { items: { label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2.5" aria-label={label}>
      {items.map((it, i) => (
        <li key={it.label} className="grid grid-cols-[minmax(5.5rem,7.5rem)_1fr_2.5rem] items-center gap-3 text-sm">
          <span className="truncate text-muted">{it.label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-line/70">
            <motion.span
              className="block h-full rounded-full"
              style={{ background: C(i) }}
              initial={{ width: 0 }}
              whileInView={{ width: `${(it.value / max) * 100}%` }}
              viewport={{ once: true }}
              transition={{ duration: 0.75, delay: i * 0.04 }}
            />
          </span>
          <span className="text-right font-medium tabular-nums">{it.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Card({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`k-card p-5 ${className ?? ""}`}>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function AnimeDna({ d }: { d: ProfileData }) {
  const dna = useMemo(() => computeDna(d.entries), [d.entries]);
  const gamification = useSettings((s) => s.gamification);
  const ach = useAchievements(d.entries, d.guest ? null : (d.profile?.id ?? null), d.isMe);
  if (d.listsHidden) return <EmptyState jp="秘" title="Este ADN es privado" />;
  if (dna.total < 1)
    return (
      <EmptyState
        jp="遺"
        title="Aún no hay ADN que secuenciar"
        body="El ADN anime se calcula solo con datos reales de tu biblioteca. Añade y completa algunos títulos para ver cómo toma forma tu gusto."
        action={d.isMe ? <Link href="/discover" className="k-btn k-btn-primary k-btn-sm">Descubrir anime</Link> : undefined}
      />
    );
  const top = dna.genres[0];
  const second = dna.genres[1];
  const earnedCount = ach.achievements.filter((a) => a.earned).length;
  return (
    <div className="space-y-6">
      {/* Cabecera visual ADN */}
      <section className="relative overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-primary/15 via-surface to-accent/10 p-6 shadow-lg">
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1 space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-primary-ink">
              <DnaIcon className="size-3.5" aria-hidden /> Secuencia ADN · 遺伝子
            </span>
            <h2 className="font-display text-2xl leading-tight sm:text-3xl">
              {top ? (
                <>
                  Alma de <span className="text-primary-ink">{genreLabel(top.name)}</span>
                  {second ? (
                    <>
                      {" "}con esencia de <span className="text-accent">{genreLabel(second.name)}</span>
                    </>
                  ) : null}
                </>
              ) : (
                "Tu perfil aún está tomando forma"
              )}
            </h2>
            {dna.genres.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {dna.genres.slice(0, 4).map((g, idx) => (
                  <span key={g.name} className="k-chip gap-1.5 border border-line/80 bg-surface/80 text-xs backdrop-blur">
                    <span className="size-2 rounded-full" style={{ background: C(idx) }} aria-hidden />
                    <span className="font-semibold">{genreLabel(g.name)}</span>
                    <span className="text-muted">{Math.round(g.share * 100)}%</span>
                    {g.meanScore != null && <span className="text-primary-ink">★ {g.meanScore}</span>}
                  </span>
                ))}
              </div>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:w-[430px] lg:grid-cols-2">
            <div className="rounded-xl border border-line/70 bg-surface/75 p-3.5 backdrop-blur">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Trophy className="size-3.5 text-primary-ink" aria-hidden /> Completados
              </dt>
              <dd className="font-display mt-1 text-2xl font-bold tabular-nums">{dna.completed}</dd>
            </div>
            <div className="rounded-xl border border-line/70 bg-surface/75 p-3.5 backdrop-blur">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Film className="size-3.5 text-accent" aria-hidden /> Episodios
              </dt>
              <dd className="font-display mt-1 text-2xl font-bold tabular-nums">{dna.episodes}</dd>
            </div>
            <div className="rounded-xl border border-line/70 bg-surface/75 p-3.5 backdrop-blur">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Clock className="size-3.5 text-primary-ink" aria-hidden /> Horas vistas
              </dt>
              <dd className="font-display mt-1 text-2xl font-bold tabular-nums">{Math.round(dna.hours)}</dd>
            </div>
            <div className="rounded-xl border border-line/70 bg-surface/75 p-3.5 backdrop-blur">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Star className="size-3.5 text-accent" aria-hidden /> Nota media
              </dt>
              <dd className="font-display mt-1 text-2xl font-bold tabular-nums">{dna.meanScore ?? "—"}</dd>
            </div>
          </dl>
        </div>
        {dna.completionRate != null && (
          <p className="relative mt-4 flex items-center gap-1.5 text-xs text-muted">
            <Sparkles className="size-3.5 text-primary-ink" aria-hidden />
            Termina el {Math.round(dna.completionRate * 100)}% de lo que empieza (sin contar abandonados) · {earnedCount} de {ach.achievements.length} logros conseguidos.
          </p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <Card title="Hélice genética de géneros" className="min-w-0">
          {dna.genres.length ? <Helix genres={dna.genres} /> : <p className="text-sm text-muted">Los géneros aparecen cuando empiezas un anime.</p>}
        </Card>
        <div className="grid min-w-0 gap-6 sm:grid-cols-2">
          <Card title="Estudios favoritos">{dna.studios.length ? <Bars label="Estudios" items={dna.studios.map((s) => ({ label: s.name, value: s.count }))} /> : <p className="text-sm text-muted">Sin datos de estudios.</p>}</Card>
          <Card title="Épocas favoritas">{dna.eras.length ? <Bars label="Décadas" items={dna.eras.map((e) => ({ label: e.decade, value: e.count }))} /> : <p className="text-sm text-muted">Sin años de estreno.</p>}</Card>
          <Card title="Distribución de notas">
            {dna.scored ? <Bars label="Notas" items={dna.scoreBuckets.map((b) => ({ label: b.bucket, value: b.count }))} /> : <p className="text-sm text-muted">Puntúa títulos (0–100) para ver cómo calificas.</p>}
          </Card>
          <Card title="Distribución por estado">
            <Bars label="Estados" items={LIBRARY_STATUSES.map((s) => ({ label: s.label, value: dna.statuses.find((x) => x.status === s.value)?.count ?? 0 }))} />
          </Card>
          <Card title="Formatos">
            <Bars label="Formatos" items={dna.formats.map((f) => ({ label: formatLabel(f.name), value: f.count }))} />
          </Card>
          <Card title="Patrón de visionado">
            <p className="mb-3 text-xs text-muted">Días en que actualizaste cada título por última vez (tu hora local).</p>
            <div className="flex h-28 items-end gap-2" role="img" aria-label={dna.weekdays.map((w) => `${w.day} ${w.count}`).join(", ")}>
              {dna.weekdays.map((w, i) => {
                const max = Math.max(1, ...dna.weekdays.map((x) => x.count));
                return (
                  <div key={w.day} className="flex flex-1 flex-col items-center gap-1">
                    <motion.div className="w-full rounded-t" style={{ background: C(i) }} initial={{ height: 0 }} whileInView={{ height: `${(w.count / max) * 80 + 4}px` }} viewport={{ once: true }} />
                    <span className="text-[0.625rem] text-muted">{w.day}</span>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </div>

      <section className="k-card p-5" aria-labelledby="fun-h">
        <h3 id="fun-h" className="font-display text-lg font-semibold">Datos curiosos</h3>
        <p className="mt-1 text-xs text-muted">Comparaciones divertidas calculadas con tus horas y episodios reales.</p>
        <div className="mt-4">
          <FunStats dna={dna} />
        </div>
      </section>
      {d.isMe && gamification && <SeasonGoal entries={d.entries} userId={d.guest ? null : (d.profile?.id ?? null)} remoteGoal={ach.goal} onSaved={() => ach.refetch()} />}
      {(gamification || !d.isMe) && (
        <Card title="Todos los logros">
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ach.achievements.map((a) => (
              <Badge key={a.id} a={a} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** Meta estacional opcional: se guarda en la cuenta o localmente si estás sin sesión. */
function SeasonGoal({ entries, userId, remoteGoal, onSaved }: { entries: LibraryEntry[]; userId: string | null; remoteGoal: number | null; onSaved: () => void }) {
  const { season, year, done } = seasonProgress(entries);
  const seasonEs = SEASON_ES[season.toUpperCase()] ?? titleCase(season);
  const key = `kaze:goal:${season}-${year}`;
  const [local, setLocal] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(key)) || 0;
    } catch {
      return 0;
    }
  });
  const target = userId ? (remoteGoal ?? local) : local;
  const save = async (n: number) => {
    setLocal(n);
    try {
      localStorage.setItem(key, String(n));
    } catch {}
    if (!userId) return;
    const { error } = await saveSeasonGoal(userId, n);
    if (error) toast.error("No se pudo guardar tu meta");
    else onSaved();
  };
  return (
    <section className="k-card flex flex-wrap items-center gap-5 p-5">
      <Target className="size-8 text-primary-ink" aria-hidden />
      <div className="min-w-48 flex-1">
        <h3 className="font-display text-lg font-semibold">
          Meta de {seasonEs} {year}
        </h3>
        <p className="text-sm text-muted">
          {target
            ? `${done} de ${target} completados esta temporada${done >= target ? " · ¡meta cumplida!" : ""}`
            : "Ponte una meta tranquila: sin rachas ni castigos."}
        </p>
        {target > 0 && (
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={target} aria-label="Meta de temporada">
            <div className="h-full rounded-full bg-gradient-to-r from-primary to-accent" style={{ width: `${Math.min(100, (done / target) * 100)}%` }} />
          </div>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        Objetivo
        <input
          type="number"
          min={0}
          max={200}
          className="k-input !min-h-9 w-20 text-center"
          key={target}
          defaultValue={target || ""}
          placeholder="—"
          onBlur={(e) => {
            const n = Math.max(0, Math.min(200, Number(e.target.value) || 0));
            if (n !== target) save(n);
          }}
        />
      </label>
    </section>
  );
}

export function ProfileLists({ d }: { d: ProfileData }) {
  const [status, setStatus] = useState<LibraryEntry["status"]>("CURRENT");
  if (d.listsHidden) return <EmptyState jp="秘" title="Estas listas son privadas" />;
  const list = d.entries.filter((e) => e.status === status).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-1.5" role="group" aria-label="Estado">
        {LIBRARY_STATUSES.map((s) => (
          <button key={s.value} className="k-chip" aria-pressed={status === s.value} onClick={() => setStatus(s.value)}>
            {s.label} · {d.entries.filter((e) => e.status === s.value).length}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <EmptyState title={`Nada en ${statusMeta(status).label}`} />
      ) : (
        <ul className="k-card divide-y divide-line">
          {list.map((e) => (
            <li key={e.mediaId}>
              <Link href={`/anime/${e.mediaId}`} className="flex items-center gap-4 p-3 hover:bg-[var(--k-btn-ghost)]">
                <span className="k-poster relative aspect-[2/3] w-11 shrink-0 overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {e.media.cover && <img src={e.media.cover} alt="" className="absolute inset-0 size-full object-cover" loading="lazy" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{e.media.title}</span>
                  <span className="block text-xs text-muted">{e.media.genres.slice(0, 3).map(genreLabel).join(", ")}</span>
                </span>
                <span className="text-sm tabular-nums text-muted">
                  {e.progress}/{e.media.episodes ?? "?"}
                </span>
                <span className="w-10 text-right font-semibold tabular-nums">{e.score ?? "—"}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
