-- Tema navideño (01/01/2027)
-- La app añadió "navidad" a THEME_IDS, pero los checks de tema en la base de datos
-- solo permitían los cuatro temas originales y el guardado fallaba.

alter table public.user_settings drop constraint if exists user_settings_theme_check;
alter table public.user_settings add constraint user_settings_theme_check
  check (theme in ('midnight', 'sakura', 'cyber', 'zen', 'navidad'));

alter table public.profiles drop constraint if exists profiles_profile_theme_check;
alter table public.profiles add constraint profiles_profile_theme_check
  check (profile_theme in ('midnight', 'sakura', 'cyber', 'zen', 'navidad'));
