-- Permite vincular también MyAnimeList como servicio conectado.
-- El token de MAL vive cifrado en connected_account_secrets (como el de AniList).
alter table public.connected_accounts
  drop constraint if exists connected_accounts_provider_check;
alter table public.connected_accounts
  add constraint connected_accounts_provider_check
  check (provider in ('anilist', 'discord', 'mal'));
