-- Multiplayer NorthKorea: rooms, players, and chat.
-- Realtime is enabled on all three tables so clients can subscribe.
-- RLS is permissive for anonymous play (no user accounts in this game).

-- ========== game_rooms ==========
create table if not exists public.game_rooms (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'lobby' check (status in ('lobby','countdown','active','ended')),
  boss_health int not null default 2500,
  boss_max_health int not null default 2500,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

-- ========== game_players ==========
create table if not exists public.game_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  anon_id text not null,
  name text not null,
  country text not null,
  tank_model text not null,       -- 'dprk' | 'usa' | 'russia' | 'china' | 'germany'
  control_scheme text not null default 'cs' check (control_scheme in ('cs','dota')),
  damage_dealt int not null default 0,
  kills int not null default 0,
  deaths int not null default 0,
  joined_at timestamptz not null default now()
);

create index if not exists game_players_room_idx
  on public.game_players (room_id);

create index if not exists game_players_anon_idx
  on public.game_players (anon_id);

-- ========== game_chat ==========
create table if not exists public.game_chat (
  id bigserial primary key,
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  anon_id text,
  name text,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists game_chat_room_time_idx
  on public.game_chat (room_id, created_at desc);

-- ========== Row Level Security ==========
-- Anonymous play: anon role can read/write freely. No secrets stored here.
alter table public.game_rooms enable row level security;
alter table public.game_players enable row level security;
alter table public.game_chat enable row level security;

-- game_rooms: anyone can read, anyone can create, anyone can update status/hp
drop policy if exists "game_rooms_select_all" on public.game_rooms;
create policy "game_rooms_select_all"
  on public.game_rooms for select
  to anon, authenticated
  using (true);

drop policy if exists "game_rooms_insert_all" on public.game_rooms;
create policy "game_rooms_insert_all"
  on public.game_rooms for insert
  to anon, authenticated
  with check (true);

drop policy if exists "game_rooms_update_all" on public.game_rooms;
create policy "game_rooms_update_all"
  on public.game_rooms for update
  to anon, authenticated
  using (true)
  with check (true);

-- game_players: anyone can read, insert, update, delete (anonymous play)
drop policy if exists "game_players_select_all" on public.game_players;
create policy "game_players_select_all"
  on public.game_players for select
  to anon, authenticated
  using (true);

drop policy if exists "game_players_insert_all" on public.game_players;
create policy "game_players_insert_all"
  on public.game_players for insert
  to anon, authenticated
  with check (true);

drop policy if exists "game_players_update_all" on public.game_players;
create policy "game_players_update_all"
  on public.game_players for update
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "game_players_delete_all" on public.game_players;
create policy "game_players_delete_all"
  on public.game_players for delete
  to anon, authenticated
  using (true);

-- game_chat: anyone can read, anyone can insert
drop policy if exists "game_chat_select_all" on public.game_chat;
create policy "game_chat_select_all"
  on public.game_chat for select
  to anon, authenticated
  using (true);

drop policy if exists "game_chat_insert_all" on public.game_chat;
create policy "game_chat_insert_all"
  on public.game_chat for insert
  to anon, authenticated
  with check (true);

-- ========== Realtime publication ==========
-- Idempotent: only add tables if not already in the publication.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_rooms'
  ) then
    alter publication supabase_realtime add table public.game_rooms;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_players'
  ) then
    alter publication supabase_realtime add table public.game_players;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_chat'
  ) then
    alter publication supabase_realtime add table public.game_chat;
  end if;
end $$;
