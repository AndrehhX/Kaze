-- Privacidad del perfil (23/12/2026)
-- 1) La política profiles_read anterior dejaba leer perfiles "friends" a cualquiera
--    y perfiles "private" a los amigos. Ahora usa can_view(), que ya respeta
--    visibilidad (public/friends/private), bloqueos y amistad.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select
  using (id = auth.uid() or public.can_view(id, 'profile'));

-- 2) Respaldo para que un usuario solo pueda insertar notificaciones de logros
--    que realmente tenga ganados (la API usa service role cuando está disponible).
drop policy if exists notifications_insert_own_achievement on public.notifications;
create policy notifications_insert_own_achievement on public.notifications for insert
  with check (
    user_id = auth.uid()
    and kind = 'achievement'
    and actor_id is null
    and exists (
      select 1 from public.user_achievements ua
      where ua.user_id = auth.uid() and ua.achievement_id = payload->>'id'
    )
  );

-- 3) Bucket profile-media: permitir GIF (avatares/portadas animados) y 5 MB,
--    igual que acepta el formulario de perfil y el editor de fondo.
update storage.buckets
set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif'],
    file_size_limit = 5242880
where id = 'profile-media';
