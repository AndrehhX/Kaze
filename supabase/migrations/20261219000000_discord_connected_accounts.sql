-- Permite vincular también la cuenta de Discord como servicio conectado.
-- (El token de AniList sigue viviendo cifrado en connected_account_secrets;
--  para Discord no se guarda ningún token.)
alter table public.connected_accounts
  drop constraint if exists connected_accounts_provider_check;
alter table public.connected_accounts
  add constraint connected_accounts_provider_check
  check (provider in ('anilist', 'discord'));
