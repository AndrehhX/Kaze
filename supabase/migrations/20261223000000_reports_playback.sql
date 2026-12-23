-- Reportes de reproducción desde el reproductor de la web (el contexto técnico va en details).
-- Extiende el CHECK de target_type sin tocar los valores existentes.
alter table public.reports drop constraint if exists reports_target_type_check;
alter table public.reports
  add constraint reports_target_type_check
  check (target_type in ('review', 'discussion', 'comment', 'profile', 'watch_party_message', 'playback'));
