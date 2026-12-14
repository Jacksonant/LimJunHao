-- Deathmatch: players fight each other instead of the boss.
-- Existing rooms and old clients (which insert only {status}) stay boss rooms.
alter table public.game_rooms
  add column if not exists mode text not null default 'boss',
  add column if not exists kill_target int not null default 10,
  add column if not exists rounds int not null default 1;

alter table public.game_rooms drop constraint if exists game_rooms_mode_check;
alter table public.game_rooms
  add constraint game_rooms_mode_check check (mode in ('boss', 'deathmatch'));

alter table public.game_rooms drop constraint if exists game_rooms_kill_target_check;
alter table public.game_rooms
  add constraint game_rooms_kill_target_check check (kill_target between 1 and 50);

alter table public.game_rooms drop constraint if exists game_rooms_rounds_check;
alter table public.game_rooms
  add constraint game_rooms_rounds_check check (rounds between 1 and 9);

create index if not exists game_rooms_mode_status_idx
  on public.game_rooms (mode, status, created_at);
