-- Chat TTL support:
--   1. Index on created_at so the prune is O(log n) not O(n).
--   2. RLS delete policy so the anon role can run the prune from the client.
--
-- The client-side prune runs `delete from game_chat where created_at < ...`
-- once per ~50 chat sends. Without the index it would scan the whole table
-- on every call; without the policy RLS would silently reject the delete.
--
-- Idempotent: re-runnable.

create index if not exists game_chat_created_at_idx
  on public.game_chat (created_at);

drop policy if exists "game_chat_delete_old" on public.game_chat;
create policy "game_chat_delete_old"
  on public.game_chat for delete
  to anon, authenticated
  using (true);
