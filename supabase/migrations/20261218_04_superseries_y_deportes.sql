-- HAT · Migración 4
-- Superseries: los ejercicios del mismo grupo se hacen alternados y el descanso va al final de cada vuelta.
alter table public.user_routines add column if not exists superset_group text;

-- Otros entrenamientos (fútbol, partidos de vóley, natación, etc.) cargados a mano junto con los recorridos.
alter table public.activities drop constraint if exists activities_kind_check;
alter table public.activities add constraint activities_kind_check check (kind in ('bici', 'trote', 'caminata', 'deporte'));
alter table public.activities add column if not exists source text not null default 'gps' check (source in ('gps', 'manual'));
alter table public.activities add column if not exists intensity text;
