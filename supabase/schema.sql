-- =============================================================================
-- Mi Casillero UNITEC — Supabase PostgreSQL Schema with Row-Level Security (RLS)
-- Cada usuario autenticado solo ve sus propios datos; solo administradores ven
-- y gestionan todos los casilleros y la bitácora de auditoría.
-- =============================================================================

-- 1. Tabla de perfiles y roles enlazada a auth.users
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role text not null default 'student' check (role in ('student', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Helper seguro para verificar rol de administrador sin recursión RLS
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- Políticas RLS de profiles: cada usuario solo ve su propio perfil; admin ve todos
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id or public.is_admin());

drop policy if exists "profiles_update_admin_only" on public.profiles;
create policy "profiles_update_admin_only"
  on public.profiles
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 2. Tabla principal de casilleros (1..40, 1..5 exclusivos Coach)
create table if not exists public.lockers (
  id smallint primary key check (id between 1 and 40),
  is_coach boolean not null generated always as (id <= 5) stored,
  status text not null default 'available' check (status in ('available', 'occupied', 'expired')),
  end_time timestamptz null,
  holder_user_id uuid null references auth.users(id) on delete set null,
  nombre text null check (nombre is null or char_length(nombre) <= 100),
  cuenta text null check (cuenta is null or char_length(cuenta) <= 20),
  carrera text null check (carrera is null or char_length(carrera) <= 80),
  correo text null check (correo is null or char_length(correo) <= 120),
  telefono text null check (telefono is null or char_length(telefono) <= 20),
  assigned_by text null,
  updated_at timestamptz not null default now()
);

alter table public.lockers enable row level security;

-- Sembrar los 40 casilleros iniciales (idempotente)
insert into public.lockers (id)
select generate_series(1, 40)
on conflict (id) do nothing;

-- Políticas RLS de lockers:
-- a) Un estudiante autenticado SOLO puede leer la fila de SU propio casillero
drop policy if exists "lockers_student_select_own" on public.lockers;
create policy "lockers_student_select_own"
  on public.lockers
  for select
  to authenticated
  using (auth.uid() = holder_user_id);

-- b) Administradores pueden leer y actualizar todos los casilleros
drop policy if exists "lockers_admin_select_all" on public.lockers;
create policy "lockers_admin_select_all"
  on public.lockers
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "lockers_admin_update_all" on public.lockers;
create policy "lockers_admin_update_all"
  on public.lockers
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Nadie puede borrar filas de casilleros desde el cliente (solo liberar con UPDATE)

-- 3. Funciones RPC públicas SIN PII (solo estado y tiempo restante)
create or replace function public.get_locker_public_status(p_locker_id int)
returns table (
  id smallint,
  is_coach boolean,
  status text,
  end_time timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    l.id,
    l.is_coach,
    case
      when l.status = 'occupied' and not l.is_coach and l.end_time is not null and l.end_time <= now()
        then 'expired'
      else l.status
    end as status,
    l.end_time
  from public.lockers l
  where l.id = p_locker_id;
$$;

create or replace function public.list_lockers_public_status()
returns table (
  id smallint,
  is_coach boolean,
  status text,
  end_time timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    l.id,
    l.is_coach,
    case
      when l.status = 'occupied' and not l.is_coach and l.end_time is not null and l.end_time <= now()
        then 'expired'
      else l.status
    end as status,
    l.end_time
  from public.lockers l
  order by l.id asc;
$$;

revoke all on function public.get_locker_public_status(int) from public;
grant execute on function public.get_locker_public_status(int) to anon, authenticated;

revoke all on function public.list_lockers_public_status() from public;
grant execute on function public.list_lockers_public_status() to anon, authenticated;

-- 4. Tabla de auditoría append-only (OWASP A09)
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor text not null,
  action text not null,
  locker_id smallint null references public.lockers(id),
  ip_address text null,
  metadata jsonb not null default '{}'::jsonb
);

alter table public.audit_logs enable row level security;

-- Solo administradores pueden consultar la bitácora; nadie puede modificarla ni borrarla
drop policy if exists "audit_logs_admin_select" on public.audit_logs;
create policy "audit_logs_admin_select"
  on public.audit_logs
  for select
  to authenticated
  using (public.is_admin());
