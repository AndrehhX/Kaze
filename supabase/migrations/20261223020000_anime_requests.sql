-- Cola de peticiones de anime («pide este anime»), visible para su autor y el staff.
create table if not exists public.anime_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  anilist_id int,
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'seen', 'added', 'rejected')),
  created_at timestamptz not null default now()
);

alter table public.anime_requests enable row level security;

create policy anime_requests_insert on public.anime_requests for insert with check (user_id = auth.uid());
create policy anime_requests_read on public.anime_requests for select using (user_id = auth.uid() or public.is_moderator());
create policy anime_requests_moderate on public.anime_requests for update using (public.is_moderator()) with check (public.is_moderator());
