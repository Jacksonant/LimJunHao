-- Keep the Render game server (boss loop) awake. Render's free plan puts a
-- service to sleep after 15 min without requests, and waking it takes about
-- a minute, so the first online player used to wait for the boss.
-- A ping every 10 minutes keeps it up 24/7 (~744 h in a 31-day month, under
-- the 750 free hours a month that Render shares across all free services).
-- Undo: select cron.unschedule('render_keep_awake');
select cron.unschedule(jobid) from cron.job where jobname = 'render_keep_awake';

select cron.schedule(
  'render_keep_awake',
  '*/10 * * * *',
  $$
  select net.http_get(
    url := 'https://limjunhao.onrender.com/health',
    timeout_milliseconds := 60000
  );
  $$
);
