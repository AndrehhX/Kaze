-- Comentarios por episodio + likes globales
-- Aplicado manualmente desde el SQL Editor del dashboard (el esquema real no coincide al 100 % con las migraciones).

-- 1) Comentarios de episodio -------------------------------------------------
-- target_id pasa a text para aceptar "serieId:episodeId" además de UUIDs.
alter table public.comments alter column target_id type text using target_id::text;

alter table public.comments drop constraint if exists comments_target_type_check;
alter table public.comments
  add constraint comments_target_type_check check (target_type in ('review', 'discussion', 'episode'));

create or replace function public.check_comment_target() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.target_type = 'review' and not exists (select 1 from reviews where id::text = new.target_id and status = 'published') then
    raise exception 'review not found';
  end if;
  if new.target_type = 'discussion' and not exists (select 1 from discussions where id::text = new.target_id and status = 'published') then
    raise exception 'discussion not found or locked';
  end if;
  if new.target_type = 'episode' and new.target_id !~ '^[0-9]+(:[0-9]+)?$' then
    raise exception 'invalid episode target';
  end if;
  if new.parent_id is not null and not exists (select 1 from comments where id = new.parent_id and target_id = new.target_id) then
    raise exception 'parent mismatch';
  end if;
  return new;
end;
$$;

-- El contador del dueño solo aplica a reseñas y debates; los episodios no tienen fila propia.
create or replace function public.on_comment_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  owner uuid;
  parent_owner uuid;
begin
  if new.target_type = 'review' then
    update reviews set comment_count = comment_count + 1 where id::text = new.target_id returning user_id into owner;
  elsif new.target_type = 'discussion' then
    update discussions set comment_count = comment_count + 1, last_activity_at = now() where id::text = new.target_id returning user_id into owner;
  end if;
  if new.parent_id is not null then
    select user_id into parent_owner from comments where id = new.parent_id;
    if parent_owner is not null and parent_owner <> new.user_id and not is_blocked_between(parent_owner, new.user_id) then
      insert into notifications (user_id, actor_id, kind, payload)
      values (parent_owner, new.user_id, 'reply', jsonb_build_object('comment_id', new.id, 'target_type', new.target_type, 'target_id', new.target_id));
    end if;
  end if;
  if owner is not null and owner <> new.user_id and owner is distinct from parent_owner and not is_blocked_between(owner, new.user_id) then
    insert into notifications (user_id, actor_id, kind, payload)
    values (owner, new.user_id, 'comment', jsonb_build_object('comment_id', new.id, 'target_type', new.target_type, 'target_id', new.target_id));
  end if;
  return new;
end;
$$;

-- 2) Likes globales ----------------------------------------------------------
-- Una sola tabla polimórfica para cualquier contenido (comentario, reseña, episodio…).
create table if not exists public.content_likes (
  user_id uuid not null references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('comment', 'review', 'discussion', 'episode', 'manga', 'profile', 'watch_party_message')),
  target_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, target_type, target_id)
);
create index if not exists content_likes_target on public.content_likes (target_type, target_id);

alter table public.content_likes enable row level security;
drop policy if exists content_likes_read on public.content_likes;
drop policy if exists content_likes_own_insert on public.content_likes;
drop policy if exists content_likes_own_delete on public.content_likes;
create policy content_likes_read on public.content_likes for select using (true);
create policy content_likes_own_insert on public.content_likes for insert with check (user_id = auth.uid());
create policy content_likes_own_delete on public.content_likes for delete using (user_id = auth.uid());
