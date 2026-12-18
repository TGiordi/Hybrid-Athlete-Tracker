-- HAT · Migración 3: nombre opcional de cada día de la rutina (por ejemplo "Piernas").
alter table public.routine_warmups add column if not exists title text;
