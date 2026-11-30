-- Saved analysis per game, written once after the daily scrape so the page
-- does not replay the whole backtest on every visit. `fingerprint` identifies
-- the draws and algorithm version the payload was computed from; the API
-- ignores a row whose fingerprint no longer matches.
create table if not exists public.lottery_analysis_cache (
  game_id text primary key,
  fingerprint text not null,
  payload jsonb not null,
  computed_at timestamptz not null default now()
);

-- Public read, writes only through the service role (edge function / SQL).
alter table public.lottery_analysis_cache enable row level security;
drop policy if exists "public read" on public.lottery_analysis_cache;
create policy "public read" on public.lottery_analysis_cache for select using (true);
