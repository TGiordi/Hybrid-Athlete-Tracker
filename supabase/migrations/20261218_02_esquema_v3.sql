-- HAT · Migración 2: lo que necesita la v3.
-- Solo agrega columnas y tablas; la versión actual de la app sigue funcionando igual.
begin;

-- Sesiones: hora de inicio y fin reales, notas al empezar y al terminar,
-- cambios del coach que valen solo para esa sesión, y un id generado en el
-- celular para que reintentar el guardado sin señal no duplique la sesión.
alter table public.workout_sessions
  add column if not exists client_id uuid,
  add column if not exists started_at timestamptz,
  add column if not exists ended_at timestamptz,
  add column if not exists day_of_week text,
  add column if not exists note_start text,
  add column if not exists note_end text,
  add column if not exists changes jsonb;
create unique index if not exists workout_sessions_client_id_key on public.workout_sessions (client_id);

-- Ejercicios de la rutina: descanso propio, tiempo objetivo para los
-- cronometrados (plancha) y vínculo con el catálogo ilustrado.
alter table public.user_routines
  add column if not exists rest_seconds integer,
  add column if not exists target_seconds integer,
  add column if not exists catalog_id text,
  add column if not exists notes text;

-- Entrada en calor de cada día de la rutina.
create table if not exists public.routine_warmups (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day_of_week text not null,
  items jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, day_of_week)
);

-- Trayectos guardados (por ejemplo "Casa → Toscana").
create table if not exists public.routes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'bici' check (kind in ('bici', 'trote', 'caminata')),
  distance_m numeric,
  track jsonb,
  created_at timestamptz not null default now()
);

-- Recorridos hechos (bici, trote, caminata).
create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id uuid unique,
  kind text not null check (kind in ('bici', 'trote', 'caminata')),
  title text,
  route_id uuid references public.routes(id) on delete set null,
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_seconds integer not null default 0,
  moving_seconds integer,
  distance_m numeric,
  track jsonb,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists activities_user_started_idx on public.activities (user_id, started_at desc);

alter table public.routine_warmups enable row level security;
alter table public.routes enable row level security;
alter table public.activities enable row level security;

drop policy if exists "Cada usuario maneja su entrada en calor" on public.routine_warmups;
create policy "Cada usuario maneja su entrada en calor" on public.routine_warmups
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Cada usuario maneja sus trayectos" on public.routes;
create policy "Cada usuario maneja sus trayectos" on public.routes
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Cada usuario maneja sus recorridos" on public.activities;
create policy "Cada usuario maneja sus recorridos" on public.activities
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

commit;
