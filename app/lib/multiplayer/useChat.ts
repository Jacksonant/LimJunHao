'use client';

/**
 * useChat — Phase 4 text chat for the NorthKorea multiplayer section.
 *
 * - Subscribes to `room:{id}:chat` for live broadcast messages
 * - Loads the last 50 messages from `game_chat` on join (scrollback)
 * - send() broadcasts AND inserts into `game_chat` (persistence + delivery)
 * - Caps the local message buffer at 80 to prevent unbounded growth
 *
 * Persistence is fire-and-forget — broadcast is the source of truth for
 * realtime delivery; the table is just for late-joiner scrollback.
 */

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabase } from '../supabaseClient';
import type { NetChatMessage } from './types';

const MAX_BUFFER = 80;
const SCROLLBACK_LIMIT = 50;
// Chat retention. Anything older than this is pruned by the client TTL
// sweep so the table doesn't grow unbounded on free tier.
const CHAT_TTL_HOURS = 24;
// Run the prune at most once per N successful sends. With CHAT_TTL_HOURS=24
// and rate-limited at 1-in-50 sends, even a chatty 1000-message session
// only triggers ~20 deletes. The DELETE itself is fast thanks to the
// game_chat_created_at_idx we added in migration 20260411144201.
const PRUNE_EVERY_N_SENDS = 50;

export interface ChatState {
  messages: NetChatMessage[];
  ready: boolean;
  send: (text: string) => void;
}

interface UseChatOptions {
  roomId: string | null;
  selfAnonId: string;
  selfName: string;
  selfCountry: string;
}

export function useChat({ roomId, selfAnonId, selfName, selfCountry }: UseChatOptions): ChatState {
  const [messages, setMessages] = useState<NetChatMessage[]>([]);
  const [ready, setReady] = useState(false);
  const channelRef = useRef<RealtimeChannel | null>(null);

  // Latest identity in a ref so send() always uses fresh values without
  // re-creating the callback (and re-subscribing the channel).
  const identityRef = useRef({ selfAnonId, selfName, selfCountry });
  identityRef.current = { selfAnonId, selfName, selfCountry };

  // Counter for the rate-limited TTL prune in send().
  const sendCountRef = useRef(0);

  useEffect(() => {
    if (!roomId) {
      setReady(false);
      setMessages([]);
      return;
    }

    let cancelled = false;
    const supabase = getSupabase();

    // Load scrollback (best-effort).
    void (async () => {
      try {
        const { data } = await supabase
          .from('game_chat')
          .select('anon_id, name, message, created_at')
          .eq('room_id', roomId)
          .order('created_at', { ascending: false })
          .limit(SCROLLBACK_LIMIT);

        if (cancelled || !data) return;

        const scrollback: NetChatMessage[] = data.reverse().map((row) => ({
          anonId: row.anon_id ?? '',
          name: row.name ?? 'Anonymous',
          country: '',
          text: row.message ?? '',
          ts: new Date(row.created_at).getTime(),
        }));
        setMessages(scrollback.slice(-MAX_BUFFER));
      } catch {
        /* ignore — chat keeps working without scrollback */
      }
    })();

    // Live channel.
    const channel = supabase.channel(`room:${roomId}:chat`, {
      config: { broadcast: { self: false, ack: false } },
    });
    channelRef.current = channel;

    channel.on('broadcast', { event: 'msg' }, ({ payload }) => {
      const m = payload as NetChatMessage | undefined;
      if (!m || !m.text) return;
      setMessages((prev) => {
        const next = [...prev, m];
        return next.length > MAX_BUFFER ? next.slice(-MAX_BUFFER) : next;
      });
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') setReady(true);
    });

    return () => {
      cancelled = true;
      try {
        void supabase.removeChannel(channel);
      } catch {
        /* ignore */
      }
      channelRef.current = null;
      setReady(false);
    };
  }, [roomId]);

  const send = useCallback((text: string) => {
    const trimmed = text.trim().slice(0, 200);
    if (!trimmed || !roomId) return;
    const channel = channelRef.current;
    if (!channel) return;

    const { selfAnonId: id, selfName: name, selfCountry: country } = identityRef.current;
    const msg: NetChatMessage = {
      anonId: id,
      name,
      country,
      text: trimmed,
      ts: Date.now(),
    };

    // Echo locally so the sender sees their own message immediately
    // (broadcast self:false means we don't receive our own send).
    setMessages((prev) => {
      const next = [...prev, msg];
      return next.length > MAX_BUFFER ? next.slice(-MAX_BUFFER) : next;
    });

    void channel.send({ type: 'broadcast', event: 'msg', payload: msg });

    // Persist (fire-and-forget). Failures don't block delivery.
    void getSupabase()
      .from('game_chat')
      .insert({
        room_id: roomId,
        anon_id: id,
        name,
        message: trimmed,
      })
      .then(() => undefined, () => undefined);

    // Rate-limited TTL prune. Once every PRUNE_EVERY_N_SENDS sends, fire
    // a fire-and-forget DELETE for any chat older than CHAT_TTL_HOURS.
    // Cheap thanks to game_chat_created_at_idx.
    sendCountRef.current += 1;
    if (sendCountRef.current % PRUNE_EVERY_N_SENDS === 0) {
      const cutoff = new Date(Date.now() - CHAT_TTL_HOURS * 3600 * 1000).toISOString();
      void getSupabase()
        .from('game_chat')
        .delete()
        .lt('created_at', cutoff)
        .then(() => undefined, () => undefined);
    }
  }, [roomId]);

  return useMemo(() => ({ messages, ready, send }), [messages, ready, send]);
}
