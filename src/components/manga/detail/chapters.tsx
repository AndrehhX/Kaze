"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BookOpen, Info } from "lucide-react";
import { chapterLabel, sortChapters, type MangaChapter, type MangaVolume } from "@/lib/manga/catalog";
import { ChapterStatus } from "./interactive";

type LangFilter = "all" | "es" | "en";

/**
 * Chapter & volume catalog. Only providers with real catalogs (KAZE Originals today, licensed sources later) list chapters.
 * For AniList titles we never fabricate a chapter list from the total count.
 */
export function ChapterCatalog({ mangaId, slug, chapters, volumes, tab }: { mangaId: number; slug: string; chapters: MangaChapter[]; volumes: MangaVolume[]; tab: "chapters" | "volumes" }) {
  const sorted = useMemo(() => sortChapters(chapters), [chapters]);
  const [langFilter, setLangFilter] = useState<LangFilter>("all");

  const esCount = useMemo(() => sorted.filter((c) => c.language.toLowerCase().startsWith("es")).length, [sorted]);
  const enCount = useMemo(() => sorted.filter((c) => c.language.toLowerCase().startsWith("en")).length, [sorted]);
  const hasMultiLang = esCount > 0 && enCount > 0;

  const visible = useMemo(() => {
    if (langFilter === "es") return sorted.filter((c) => c.language.toLowerCase().startsWith("es"));
    if (langFilter === "en") return sorted.filter((c) => c.language.toLowerCase().startsWith("en"));
    return sorted;
  }, [sorted, langFilter]);

  const firstNumbered = sorted.find((c) => c.kind === "regular" && c.sortKey > 0);
  const missingEarlyChapters = Boolean(firstNumbered && firstNumbered.sortKey > 2);
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Catálogo" className="flex gap-1.5">
          <Link role="tab" aria-selected={tab === "chapters"} href={`/manga/${slug}/chapters`} className="k-chip" data-active={tab === "chapters"}>
            Capítulos ({sorted.length})
          </Link>
          <Link role="tab" aria-selected={tab === "volumes"} href={`/manga/${slug}/volumes`} className="k-chip" data-active={tab === "volumes"}>
            Volúmenes ({volumes.length})
          </Link>
        </div>
        {tab === "chapters" && hasMultiLang && (
          <div role="group" aria-label="Idioma de los capítulos" className="flex gap-1.5">
            <button type="button" className="k-chip" data-active={langFilter === "all"} onClick={() => setLangFilter("all")}>
              Todos ({sorted.length})
            </button>
            <button type="button" className="k-chip" data-active={langFilter === "es"} onClick={() => setLangFilter("es")}>
              Español ({esCount})
            </button>
            <button type="button" className="k-chip" data-active={langFilter === "en"} onClick={() => setLangFilter("en")}>
              Inglés ({enCount})
            </button>
          </div>
        )}
      </div>
      {tab === "chapters" ? (
        <>
          {missingEarlyChapters && (
            <div className="mb-4 flex gap-3 rounded-lg border border-line bg-[var(--k-surface-elevated)] px-4 py-3 text-sm">
              <Info className="mt-0.5 size-4 shrink-0 text-primary-ink" aria-hidden />
              <p className="text-muted">
                Los primeros capítulos (empieza en el <span className="font-semibold text-fg">Cap. {firstNumbered?.number}</span>) fueron retirados del catálogo abierto por licencia oficial. Aquí abajo puedes leer los capítulos disponibles.
              </p>
            </div>
          )}
          <ol className="divide-y divide-line border-y border-line">
            {visible.map((c) => (
              <li key={c.id}>
                <Link href={`/manga/read/${slug}/${c.id}`} className="group flex items-center gap-4 px-2 py-3 hover:bg-[var(--k-btn-ghost)]">
                  <span className="km-number w-14 shrink-0 text-2xl text-muted">{c.number ?? "—"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold group-hover:text-primary-ink">{chapterLabel(c)}{c.title ? ` · ${c.title}` : ""}</span>
                    <span className="text-xs text-muted">
                      {c.pageCount > 0 ? `${c.pageCount} páginas` : "Lectura en línea"}
                      {c.kind !== "regular" ? " · capítulo extra" : ""}
                      {c.releasedAt ? ` · ${c.releasedAt}` : ""} · {c.language.toUpperCase()}
                    </span>
                  </span>
                  <ChapterStatus mangaId={mangaId} chapterId={c.id} />
                  <BookOpen className="size-4 text-muted group-hover:text-primary-ink" aria-hidden />
                </Link>
              </li>
            ))}
          </ol>
        </>
      ) : volumes.length ? (
        <ul className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-5">
          {volumes.map((v) => (
            <li key={v.id}>
              <div className="km-book">
                <div className="k-poster aspect-[2/3]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {v.cover && <img src={v.cover} alt="" className="size-full object-cover" />}
                </div>
              </div>
              <p className="mt-2 font-display text-lg">Volumen {v.number}</p>
              {v.title && <p className="text-sm text-muted">{v.title}</p>}
              <ul className="mt-2 space-y-1 text-sm">
                {v.chapterIds.map((id) => {
                  const c = chapters.find((x) => x.id === id);
                  return c ? (
                    <li key={id}>
                      <Link href={`/manga/read/${slug}/${id}`} className="hover:text-primary-ink">
                        {chapterLabel(c)}
                      </Link>
                    </li>
                  ) : null;
                })}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Esta obra se publica por episodios (formato webtoon) y no tiene tomos recopilatorios.</p>
      )}
    </div>
  );
}

/** Honest state for AniList titles: real totals only, plus where to read legally. */
export function NoCatalogNotice({ chapters, volumes, status }: { chapters: number | null; volumes: number | null; status: string | null }) {
  return (
    <div className="km-frame flex gap-3 p-5 text-sm">
      <Info className="mt-0.5 size-5 shrink-0 text-primary-ink" aria-hidden />
      <div>
        <p className="font-semibold">Esta obra todavía no se puede leer dentro de KAZE</p>
        <p className="mt-1 text-muted">
          Tiene licencia oficial y sus capítulos solo se publican en la plataforma del editor. Según AniList: {chapters ? `${chapters} capítulos` : "número de capítulos desconocido"}
          {volumes ? ` en ${volumes} volúmenes` : ""}
          {status === "RELEASING" ? " (sigue en publicación)" : ""}.
        </p>
        <p className="mt-2 text-muted">Si aparecen capítulos disponibles, se añadirán aquí automáticamente.</p>
      </div>
    </div>
  );
}
