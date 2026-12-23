-- Shared Shorts timetable. Paste all of this into Supabase > SQL Editor and press Run.
-- Safe to run again. Then add the two people with cloud/add-people.sql.

create table if not exists public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 40),
  role text not null check (role in ('owner', 'friend'))
);

create table if not exists public.slots (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references public.members (user_id) on delete cascade,
  starts_at timestamptz not null,
  title text not null default '' check (length(title) <= 200),
  platforms text[] not null default '{}' check (platforms <@ array['youtube', 'tiktok', 'instagram']),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
-- Everyone posts to the same channels, so one exact time can only be booked once. The first one gets it.
create unique index if not exists slots_one_per_time on public.slots (starts_at);

-- One shared row: the times offered on each day and the smallest gap between posts.
create table if not exists public.timetable_settings (
  id int primary key default 1 check (id = 1),
  times jsonb not null default '[["17:00","20:00"],["18:00","21:00"],["18:00","21:00"],["18:00","21:00"],["16:00","19:00"],["11:00","19:00"],["17:00","20:00"]]'
    check (jsonb_typeof(times) = 'array' and jsonb_array_length(times) = 7 and length(times::text) < 1000), -- Monday to Sunday
  gap_hours numeric not null default 2 check (gap_hours between 0.25 and 24)
);
insert into public.timetable_settings default values on conflict do nothing;

-- Copy of what Buffer has scheduled and sent. Only the buffer-sync function writes here.
create table if not exists public.buffer_posts (
  id text primary key,
  service text not null,
  due_at timestamptz not null,
  status text not null,
  body text not null default '',
  synced_at timestamptz not null default now()
);

-- Having an account is not enough: you must be in members.
create schema if not exists private;
create or replace function private.is_member() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.members where user_id = (select auth.uid())) $$;
revoke all on function private.is_member() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_member() to authenticated;

alter table public.members enable row level security;
alter table public.slots enable row level security;
alter table public.buffer_posts enable row level security;
alter table public.timetable_settings enable row level security;

revoke all on public.members, public.slots, public.buffer_posts, public.timetable_settings from anon, authenticated;
grant select on public.members, public.buffer_posts, public.timetable_settings to authenticated;
grant update (times, gap_hours) on public.timetable_settings to authenticated;
grant select, insert, update, delete on public.slots to authenticated;
grant select, insert, update, delete on public.buffer_posts to service_role;

drop policy if exists "members see members" on public.members;
create policy "members see members" on public.members for select to authenticated using (private.is_member());

drop policy if exists "members see buffer" on public.buffer_posts;
create policy "members see buffer" on public.buffer_posts for select to authenticated using (private.is_member());

drop policy if exists "members see slots" on public.slots;
create policy "members see slots" on public.slots for select to authenticated using (private.is_member());

drop policy if exists "add own slots" on public.slots;
create policy "add own slots" on public.slots for insert to authenticated
  with check (owner = (select auth.uid()) and private.is_member());

drop policy if exists "change own slots" on public.slots;
create policy "change own slots" on public.slots for update to authenticated
  using (owner = (select auth.uid()) and private.is_member())
  with check (owner = (select auth.uid()) and private.is_member());

drop policy if exists "delete own slots" on public.slots;
create policy "delete own slots" on public.slots for delete to authenticated
  using (owner = (select auth.uid()) and private.is_member());

drop policy if exists "members see settings" on public.timetable_settings;
create policy "members see settings" on public.timetable_settings for select to authenticated using (private.is_member());

drop policy if exists "members change settings" on public.timetable_settings;
create policy "members change settings" on public.timetable_settings for update to authenticated
  using (private.is_member()) with check (private.is_member());

-- One row only the owner can change: the address of BrickRadar. Set it in the hub, not in this public file.
create table if not exists public.owner_settings (
  id int primary key default 1 check (id = 1),
  scanner_url text not null default '' check (scanner_url = '' or (scanner_url ~ '^https://[^[:space:]]+$' and length(scanner_url) <= 500))
);
insert into public.owner_settings default values on conflict do nothing;

create or replace function private.is_owner() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.members where user_id = (select auth.uid()) and role = 'owner') $$;
revoke all on function private.is_owner() from public;
grant execute on function private.is_owner() to authenticated;

alter table public.owner_settings enable row level security;
revoke all on public.owner_settings from anon, authenticated;
grant select on public.owner_settings to authenticated;
grant update (scanner_url) on public.owner_settings to authenticated;

drop policy if exists "members see owner settings" on public.owner_settings;
create policy "members see owner settings" on public.owner_settings for select to authenticated using (private.is_member());

drop policy if exists "owner changes owner settings" on public.owner_settings;
create policy "owner changes owner settings" on public.owner_settings for update to authenticated
  using (private.is_owner()) with check (private.is_owner());
