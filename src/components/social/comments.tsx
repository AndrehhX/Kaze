"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CornerDownRight, Heart, MessageSquare, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { COMMENT_SELECT, friendlyDbError, type Comment } from "@/lib/social";
import { useAuth } from "@/stores/auth";
import { Avatar } from "@/components/shell/user-menu";
import { Spoiler } from "./spoiler";
import { ReportButton } from "./report";
import { cn, relativeTime } from "@/lib/utils";
import { useNow } from "@/lib/hooks";
import { Skeleton } from "@/components/ui/primitives";
import { SupporterBadges, SupporterName, commentFrameClass, supporterFrame } from "@/components/support/supporter-name";
import { ProfileEffect } from "@/components/support/profile-effect";
import { useSupporter } from "@/components/support/use-supporter";
import { visibleCosmetics } from "@/lib/support/tiers";
import { parseProfileCustom } from "@/lib/profile-custom";
import { THEMES, isThemeId, type ThemeId } from "@/lib/themes";
import { HoverCard } from "./hover-card";

export function useComments(targetType: "review" | "discussion" | "episode", targetId: string, enabled = true) {
  return useQuery({
    queryKey: ["comments", targetType, targetId],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowser()!.from("comments").select(COMMENT_SELECT).eq("target_type", targetType).eq("target_id", targetId).eq("status", "published").order("created_at").limit(200);
      if (error) throw error;
      return data as unknown as Comment[];
    },
  });
}

export function CommentComposer({ targetType, targetId, parentId, onDone, autoFocus }: { targetType: "review" | "discussion" | "episode"; targetId: string; parentId?: string; onDone?: () => void; autoFocus?: boolean }) {
  const me = useAuth((s) => s.user?.id);
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const m = useMutation({
    mutationFn: async () => {
      const { error } = await getSupabaseBrowser()!.from("comments").insert({ user_id: me, target_type: targetType, target_id: targetId, parent_id: parentId ?? null, body: body.trim(), has_spoilers: spoiler });
      if (error) throw error;
    },
    onSuccess: () => {
      setBody("");
      setSpoiler(false);
      qc.invalidateQueries({ queryKey: ["comments", targetType, targetId] });
      onDone?.();
    },
    onError: (e) => toast.error(friendlyDbError(e)),
  });
  if (!me) return <p className="text-xs text-muted"><Link href="/login" className="font-semibold text-primary-ink">Inicia sesión</Link> para unirte a la conversación.</p>;
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim()) m.mutate();
      }}
    >
      <label className="sr-only" htmlFor={`c-${targetId}-${parentId ?? "root"}`}>
        {parentId ? "Responder" : "Comentar"}
      </label>
      <textarea
        id={`c-${targetId}-${parentId ?? "root"}`}
        autoFocus={autoFocus}
        className="k-input !min-h-16 text-sm"
        maxLength={4000}
        placeholder={parentId ? "Escribe una respuesta…" : "Escribe un comentario…"}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={spoiler} onChange={(e) => setSpoiler(e.target.checked)} className="accent-[var(--k-primary)]" /> Contiene spoilers
        </label>
        <button type="submit" className="k-btn k-btn-primary k-btn-sm ml-auto" disabled={!body.trim() || m.isPending}>
          {m.isPending ? "Publicando…" : parentId ? "Responder" : "Comentar"}
        </button>
      </div>
    </form>
  );
}

type AuthorPreview = {
  profile: {
    username: string;
    display_name: string | null;
    avatar_url: string | null;
    banner_url: string | null;
    bio: string | null;
    avatar_frame: string | null;
    profile_theme: string | null;
    pinned_sections: unknown;
  } | null;
  comments: number;
  likes: number;
};

function isVideoMedia(url: string | null | undefined): boolean {
  return Boolean(url && /\.(mp4|webm|mov)(\?|#|$)/i.test(url));
}

/** Tarjeta al pasar el cursor: banner/fondo animado, efectos, avatar con aro y métricas en vivo. */
function AuthorCard({ id, username }: { id: string; username: string }) {
  const supporter = useSupporter(id).data ?? null;
  const q = useQuery({
    queryKey: ["author-preview", id],
    staleTime: 30_000,
    queryFn: async (): Promise<AuthorPreview> => {
      const sb = getSupabaseBrowser()!;
      const [{ data: p }, { count }, { data: reviews }, { data: myComments }] = await Promise.all([
        sb
          .from("profiles")
          .select("username, display_name, avatar_url, banner_url, bio, avatar_frame, profile_theme, pinned_sections")
          .eq("id", id)
          .maybeSingle(),
        sb.from("comments").select("id", { count: "exact", head: true }).eq("user_id", id),
        sb.from("reviews").select("like_count").eq("user_id", id),
        sb.from("comments").select("id").eq("user_id", id).limit(1000),
      ]);
      const reviewLikes = ((reviews ?? []) as { like_count: number | null }[]).reduce((n, r) => n + (r.like_count ?? 0), 0);
      // content_likes usa clave primaria compuesta (sin columna id); consultamos por target_id en bloques de 100.
      const commentIds = ((myComments ?? []) as { id: string }[]).map((c) => c.id);
      let commentLikes = 0;
      if (commentIds.length) {
        const chunks: string[][] = [];
        for (let i = 0; i < commentIds.length; i += 100) chunks.push(commentIds.slice(i, i + 100));
        const counts = await Promise.all(
          chunks.map(async (chunk) => {
            const { count: likeCount } = await sb
              .from("content_likes")
              .select("target_id", { count: "exact", head: true })
              .eq("target_type", "comment")
              .in("target_id", chunk);
            return likeCount ?? 0;
          }),
        );
        commentLikes = counts.reduce((acc, n) => acc + n, 0);
      }
      return { profile: p as AuthorPreview["profile"], comments: count ?? 0, likes: reviewLikes + commentLikes };
    },
  });
  const p = q.data?.profile;
  const shown = p?.display_name || username;
  if (q.isError) {
    return <div className="w-full rounded-xl border border-line bg-surface p-3 text-xs text-muted">No se pudo cargar el perfil.</div>;
  }
  const pTheme: ThemeId = p?.profile_theme && isThemeId(p.profile_theme) ? p.profile_theme : "midnight";
  const customBg = parseProfileCustom(p?.pinned_sections).background;
  const coverUrl = p?.banner_url || customBg?.url || null;
  const frame = supporterFrame(supporter) ?? p?.avatar_frame;
  return (
    <div
      data-theme={pTheme}
      style={{ colorScheme: THEMES[pTheme].scheme }}
      className="w-full overflow-hidden rounded-xl border border-line bg-surface text-left text-fg shadow-2xl"
    >
      <div className="relative h-24 w-full overflow-hidden bg-surface-high">
        {coverUrl ? (
          isVideoMedia(coverUrl) ? (
            <video src={coverUrl} autoPlay loop muted playsInline className="size-full object-cover" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coverUrl} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />
          )
        ) : (
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_20%_20%,var(--k-primary),transparent_60%),radial-gradient(ellipse_at_85%_60%,var(--k-accent),transparent_55%)] opacity-65" />
        )}
        <ProfileEffect effect={visibleCosmetics(supporter).profileEffect} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-surface via-surface/35 to-transparent" />
      </div>
      <div className="relative px-3.5 pb-3.5">
        <div className="-mt-7 mb-1.5 inline-flex rounded-full bg-surface p-0.5 shadow-md">
          <Avatar src={p?.avatar_url} name={shown} size={52} frame={frame} />
        </div>
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <SupporterName supporter={supporter} className="truncate">{shown}</SupporterName>
          <SupporterBadges supporter={supporter} size="sm" link={false} />
        </p>
        <p className="text-xs text-muted">@{p?.username || username}</p>
        {p?.bio && <p className="mt-1.5 line-clamp-2 text-xs text-fg/80">{p.bio}</p>}
        <p className="mt-2.5 flex items-center gap-3 text-xs text-muted">
          <span><b className="text-fg">{q.data?.comments ?? "…"}</b> comentarios</span>
          <span><b className="text-fg">{q.data?.likes ?? "…"}</b> me gusta</span>
        </p>
        <Link href={`/profile/${p?.username || username}`} className="mt-2 inline-block text-xs font-semibold text-primary-ink hover:underline">
          Ver perfil →
        </Link>
      </div>
    </div>
  );
}

export function CommentThread({ targetType, targetId }: { targetType: "review" | "discussion" | "episode"; targetId: string }) {
  const { data, isLoading, error } = useComments(targetType, targetId);
  const me = useAuth((s) => s.user?.id);
  const qc = useQueryClient();
  const now = useNow();
  const [replyTo, setReplyTo] = useState<string | null>(null);

  const remove = async (id: string) => {
    const { error } = await getSupabaseBrowser()!.from("comments").delete().eq("id", id);
    if (error) toast.error(friendlyDbError(error));
    else qc.invalidateQueries({ queryKey: ["comments", targetType, targetId] });
  };

  // Likes globales (content_likes) de todos los comentarios del hilo, en una sola consulta.
  const likesQueryKey = ["comment-likes", targetType, targetId, (data ?? []).map((c) => c.id).join(",")] as const;
  const likeRows = useQuery({
    // Los ids van en la clave: al añadir/borrar comentarios la consulta se refresca sola.
    queryKey: likesQueryKey,
    enabled: !!data?.length,
    staleTime: 60_000,
    queryFn: async () => {
      const ids = (data ?? []).map((c) => c.id);
      const { data: rows, error: e } = await getSupabaseBrowser()!
        .from("content_likes").select("target_id, user_id").eq("target_type", "comment").in("target_id", ids);
      if (e) throw e;
      return (rows ?? []) as { target_id: string; user_id: string }[];
    },
  });
  const likesOf = (id: string) => (likeRows.data ?? []).filter((r) => r.target_id === id);
  const toggleLike = async (comment: Comment) => {
    if (!me) return toast("Inicia sesión para dar me gusta");
    const sb = getSupabaseBrowser()!;
    const id = comment.id;
    const mine = likesOf(id).some((r) => r.user_id === me);
    const delta = mine ? -1 : 1;

    // Actualización optimista inmediata en el hilo y en la tarjeta del autor.
    const prevLikes = qc.getQueryData<{ target_id: string; user_id: string }[]>(likesQueryKey);
    const prevAuthor = qc.getQueryData<AuthorPreview>(["author-preview", comment.user_id]);
    qc.setQueryData<{ target_id: string; user_id: string }[]>(likesQueryKey, (cur = []) =>
      mine ? cur.filter((r) => !(r.target_id === id && r.user_id === me)) : [...cur, { target_id: id, user_id: me }],
    );
    if (prevAuthor) {
      qc.setQueryData<AuthorPreview>(["author-preview", comment.user_id], {
        ...prevAuthor,
        likes: Math.max(0, prevAuthor.likes + delta),
      });
    }

    const { error: e } = mine
      ? await sb.from("content_likes").delete().eq("target_type", "comment").eq("target_id", id).eq("user_id", me)
      : await sb.from("content_likes").insert({ target_type: "comment", target_id: id, user_id: me });
    // 23505 = clave duplicada (doble clic): el like ya estaba, no es un fallo.
    if (e && e.code !== "23505") {
      if (prevLikes) qc.setQueryData(likesQueryKey, prevLikes);
      if (prevAuthor) qc.setQueryData(["author-preview", comment.user_id], prevAuthor);
      toast.error(friendlyDbError(e));
    } else {
      qc.invalidateQueries({ queryKey: ["comment-likes", targetType, targetId] });
      qc.invalidateQueries({ queryKey: ["author-preview", comment.user_id] });
    }
  };

  if (isLoading) return <Skeleton className="h-20" />;
  if (error) return <p className="text-sm text-danger">No se pudieron cargar los comentarios.</p>;
  const roots = (data ?? []).filter((c) => !c.parent_id);
  const replies = (id: string) => (data ?? []).filter((c) => c.parent_id === id);

  const Item = ({ c, depth }: { c: Comment; depth: number }) => {
    const name = c.author?.display_name || c.author?.username || "Usuario";
    return (
      <li className={depth ? "ml-6 border-l border-line pl-4" : ""}>
        <div className="flex gap-3 py-3">
          <Avatar src={c.author?.avatar_url} name={name} size={28} frame={supporterFrame(c.author?.supporter)} />
          <div className={cn("min-w-0 flex-1", commentFrameClass(c.author?.supporter))}>
            <HoverCard card={c.author ? <AuthorCard id={c.user_id} username={c.author.username} /> : null}>
            <p className="text-xs">
              {c.author ? (
                <Link href={`/profile/${c.author.username}`} className="font-semibold hover:text-primary-ink">
                  <SupporterName supporter={c.author.supporter}>{name}</SupporterName>
                </Link>
              ) : (
                name
              )}{" "}
              <SupporterBadges supporter={c.author?.supporter} />{" "}
              <span className="text-muted">{now ? relativeTime(new Date(c.created_at).getTime(), now) : ""}</span>
            </p>
            </HoverCard>
            <Spoiler active={c.has_spoilers}>
              <p className="mt-1 whitespace-pre-line break-words text-sm">{c.body}</p>
            </Spoiler>
            <div className="mt-1 flex items-center gap-1">
              <button
                className="k-btn k-btn-ghost k-btn-sm !min-h-8 text-xs"
                onClick={() => toggleLike(c)}
                aria-pressed={likesOf(c.id).some((r) => r.user_id === me)}
                aria-label="Me gusta"
              >
                <Heart className={cn("size-3.5", me && likesOf(c.id).some((r) => r.user_id === me) && "fill-current text-danger")} aria-hidden />
                {likesOf(c.id).length || "Me gusta"}
              </button>
              {me && depth === 0 && (
                <button className="k-btn k-btn-ghost k-btn-sm !min-h-8 text-xs" onClick={() => setReplyTo(replyTo === c.id ? null : c.id)}>
                  <CornerDownRight className="size-3.5" aria-hidden /> Responder
                </button>
              )}
              {me === c.user_id ? (
                <button className="k-btn k-btn-ghost k-btn-sm !min-h-8 text-xs text-muted" onClick={() => remove(c.id)}>
                  <Trash2 className="size-3.5" aria-hidden /> Borrar
                </button>
              ) : (
                <ReportButton targetType="comment" targetId={c.id} />
              )}
            </div>
            {replyTo === c.id && (
              <div className="mt-2">
                <CommentComposer targetType={targetType} targetId={targetId} parentId={c.id} onDone={() => setReplyTo(null)} autoFocus />
              </div>
            )}
          </div>
        </div>
        {replies(c.id).length > 0 && (
          <ul>
            {replies(c.id).map((r) => (
              <Item key={r.id} c={r} depth={depth + 1} />
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div>
      {roots.length === 0 && (
        <p className="flex items-center gap-2 py-2 text-sm text-muted">
          <MessageSquare className="size-4" aria-hidden /> Aún no hay comentarios. ¡Sé el primero!
        </p>
      )}
      <ul className="divide-y divide-line">
        {roots.map((c) => (
          <Item key={c.id} c={c} depth={0} />
        ))}
      </ul>
      <div className="mt-3">
        <CommentComposer targetType={targetType} targetId={targetId} />
      </div>
    </div>
  );
}
