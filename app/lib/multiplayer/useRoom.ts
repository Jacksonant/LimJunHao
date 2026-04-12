'use client';

/**
 * useRoom — Phase 1 multiplayer foundation.
 *
 * Responsibilities:
 * - Find (or create) the single active lobby room in game_rooms.
 * - Insert this player's row in game_players on join.
 * - Open a Supabase Realtime presence channel so everyone sees everyone.
 * - Expose a list of currently-connected players from presence state.
 * - Clean up (delete player row + untrack presence) on unmount.
 *
 * Phase 2 will add: broadcast tank state, project receive, damage events,
 * boss state subscription. For now the channel is presence-only.
 */

import { useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabase } from '../supabaseClient';
import { getAnonId } from '../anonId';
import type { ControlScheme, PresenceTank, TankId } from './types';

export interface RoomJoinOptions {
  name: string;
  country: string;
  tankId: TankId;
  controlScheme: ControlScheme;
}

export interface RoomState {
  roomId: string | null;
  status: 'idle' | 'connecting' | 'joined' | 'error';
  error: string | null;
  players: PresenceTank[]; // everyone in the room, including self
  self: PresenceTank | null;
}

const initialState: RoomState = {
  roomId: null,
  status: 'idle',
  error: null,
  players: [],
  self: null,
};

/** Maximum players per room. Matches backend ROOM_PLAYER_CAP. */
const ROOM_PLAYER_CAP = 8;

/**
 * Finds a room with capacity (player_count < ROOM_PLAYER_CAP), or creates
 * a new one if all existing rooms are full or none exist.
 *
 * Multi-room scaling: thousands of users can play concurrently because each
 * room is independent (own boss, own broadcast topic, own player set).
 */
async function findOrCreateRoom(): Promise<string> {
  const supabase = getSupabase();

  // Pull the active rooms + their player counts in two cheap queries.
  const { data: rooms, error: selectErr } = await supabase
    .from('game_rooms')
    .select('id')
    .in('status', ['lobby', 'active'])
    .order('created_at', { ascending: true });

  if (selectErr) throw selectErr;

  if (rooms && rooms.length > 0) {
    const ids = rooms.map((r) => r.id);
    const { data: players, error: playersErr } = await supabase
      .from('game_players')
      .select('room_id')
      .in('room_id', ids);

    if (playersErr) throw playersErr;

    // Count per room (Map preserves insertion order = oldest first).
    const counts = new Map<string, number>();
    for (const id of ids) counts.set(id, 0);
    for (const p of players ?? []) {
      counts.set(p.room_id, (counts.get(p.room_id) ?? 0) + 1);
    }

    // Pick the OLDEST room with capacity. This packs players into existing
    // rooms instead of fragmenting across many half-empty ones.
    for (const id of ids) {
      if ((counts.get(id) ?? 0) < ROOM_PLAYER_CAP) return id;
    }
  }

  // No room with capacity → create a new one.
  const { data: created, error: insertErr } = await supabase
    .from('game_rooms')
    .insert({ status: 'lobby' })
    .select('id')
    .single();

  if (insertErr) throw insertErr;
  if (!created?.id) throw new Error('Failed to create room');
  return created.id;
}

export function useRoom() {
  const [state, setState] = useState<RoomState>(initialState);

  // Stable refs for async cleanup
  const channelRef = useRef<RealtimeChannel | null>(null);
  const roomIdRef = useRef<string | null>(null);
  const playerRowIdRef = useRef<string | null>(null);
  const selfRef = useRef<PresenceTank | null>(null);

  const leave = async () => {
    const supabase = getSupabase();

    if (channelRef.current) {
      try {
        await channelRef.current.untrack();
      } catch {
        /* ignore */
      }
      try {
        await supabase.removeChannel(channelRef.current);
      } catch {
        /* ignore */
      }
      channelRef.current = null;
    }

    if (playerRowIdRef.current) {
      try {
        await supabase.from('game_players').delete().eq('id', playerRowIdRef.current);
      } catch {
        /* ignore */
      }
      playerRowIdRef.current = null;
    }

    roomIdRef.current = null;
    selfRef.current = null;
    setState(initialState);
  };

  const join = async (opts: RoomJoinOptions) => {
    setState((s) => ({ ...s, status: 'connecting', error: null }));
    const supabase = getSupabase();
    const anonId = getAnonId();

    try {
      const roomId = await findOrCreateRoom();
      roomIdRef.current = roomId;

      // Insert the player row for this session (leaderboard + persistence).
      const { data: playerRow, error: playerErr } = await supabase
        .from('game_players')
        .insert({
          room_id: roomId,
          anon_id: anonId,
          name: opts.name,
          country: opts.country,
          tank_model: opts.tankId,
          control_scheme: opts.controlScheme,
        })
        .select('id')
        .single();

      if (playerErr) throw playerErr;
      if (!playerRow?.id) throw new Error('Failed to create player row');
      playerRowIdRef.current = playerRow.id;

      // Open presence channel for this room.
      const presenceKey = anonId;
      const channel = supabase.channel(`room:${roomId}:presence`, {
        config: { presence: { key: presenceKey } },
      });
      channelRef.current = channel;

      const self: PresenceTank = {
        anonId,
        name: opts.name,
        country: opts.country,
        tankId: opts.tankId,
        controlScheme: opts.controlScheme,
        joinedAt: Date.now(),
      };
      selfRef.current = self;

      channel.on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<PresenceTank>();
        const flat: PresenceTank[] = [];
        for (const key of Object.keys(state)) {
          for (const entry of state[key]) {
            flat.push(entry);
          }
        }
        flat.sort((a, b) => a.joinedAt - b.joinedAt);
        setState((s) => ({ ...s, players: flat }));
      });

      await new Promise<void>((resolve, reject) => {
        channel.subscribe(async (status, err) => {
          if (status === 'SUBSCRIBED') {
            try {
              await channel.track(self);
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            reject(err ?? new Error(`Channel status: ${status}`));
          }
        });
      });

      setState({
        roomId,
        status: 'joined',
        error: null,
        players: [self],
        self,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Best-effort cleanup, but don't await — we want to surface the error fast.
      void leave();
      setState({
        roomId: null,
        status: 'error',
        error: message,
        players: [],
        self: null,
      });
    }
  };

  // Safety net: clean up on unmount.
  useEffect(() => {
    return () => {
      void leave();
    };
    // leave is captured via refs, so no deps needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { ...state, join, leave };
}
