-- Respuesta del staff visible para quien reportó (el ticket de Discord es solo interno).
alter table public.reports add column if not exists staff_reply text;
alter table public.reports add column if not exists replied_at timestamptz;
