-- Tema navideño (01/01/2027)
-- La app añadió "navidad" a THEME_IDS, pero el check de user_settings.theme
-- solo permitía los cuatro temas originales y el guardado fallaba.
-- En producción profiles.profile_theme no tiene check, así que solo se toca user_settings.

alter table public.user_settings drop constraint if exists user_settings_theme_check;
alter table public.user_settings add constraint user_settings_theme_check
  check (theme in ('midnight', 'sakura', 'cyber', 'zen', 'navidad'));
