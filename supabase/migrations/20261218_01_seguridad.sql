-- HAT · Migración 1: seguridad y arreglos
-- Aplicada desde el SQL Editor de Supabase. Se puede correr más de una vez.
begin;

-- 1. Banco de imágenes: la app solo lo lee. Se quita el permiso que dejaba
--    a cualquiera (incluso sin cuenta) modificar o borrar filas.
drop policy if exists "Public Access" on public.global_media_bank;

-- 2. Perfiles: había dos políticas de lectura iguales.
drop policy if exists "Usuarios ven su propio perfil" on public.profiles;

-- 3. Usuarios sin perfil: sin perfil no pueden guardar series
--    (workout_logs.user_id apunta a profiles).
insert into public.profiles (id, email)
select u.id, u.email
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null;

-- 4. Créditos de IA: descuento y devolución atómicos, solo desde el servidor.
--    Antes la función coach intentaba descontar con la sesión del usuario y la
--    RLS lo bloqueaba en silencio, así que los créditos nunca bajaban.
create or replace function public.consume_ai_credit(p_user uuid)
returns table (ok boolean, remaining integer, infinite boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inf boolean;
  v_left integer;
begin
  select p.has_infinite_credits into v_inf from public.profiles p where p.id = p_user;
  if not found then
    return query select false, 0, false;
    return;
  end if;
  if v_inf then
    return query select true, null::integer, true;
    return;
  end if;
  update public.profiles p
     set ai_credits = p.ai_credits - 1
   where p.id = p_user and p.ai_credits > 0
  returning p.ai_credits into v_left;
  if found then
    return query select true, v_left, false;
  else
    return query select false, 0, false;
  end if;
end;
$$;

create or replace function public.refund_ai_credit(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles
     set ai_credits = ai_credits + 1
   where id = p_user and has_infinite_credits = false;
$$;

revoke all on function public.consume_ai_credit(uuid) from public, anon, authenticated;
revoke all on function public.refund_ai_credit(uuid) from public, anon, authenticated;
grant execute on function public.consume_ai_credit(uuid) to service_role;
grant execute on function public.refund_ai_credit(uuid) to service_role;

-- 5. Borrar una cuenta tiene que borrar sus datos (antes fallaba por las
--    claves foráneas sin ON DELETE). Los tickets de soporte se conservan sin usuario.
do $$
declare r record;
begin
  for r in
    select c.conname, c.conrelid::regclass::text as tbl
    from pg_constraint c
    where c.contype = 'f'
      and c.confrelid = 'auth.users'::regclass
      and c.conrelid in ('public.user_routines'::regclass, 'public.saved_routines'::regclass,
                         'public.workout_sessions'::regclass, 'public.support_tickets'::regclass)
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.user_routines
  add constraint user_routines_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.saved_routines
  add constraint saved_routines_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.workout_sessions
  add constraint workout_sessions_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.support_tickets
  add constraint support_tickets_user_id_fkey foreign key (user_id) references auth.users(id) on delete set null;

commit;

-- 6. Funciones de triggers: no tienen que poder llamarse desde la API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
