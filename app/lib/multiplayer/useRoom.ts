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
import type { ControlScheme, GameMode, PresenceTank, TankId } from './types';

/** What kind of room to join. Deathmatch rooms also fix the win rules. */
export interface MatchSettings {
  mode: GameMode;
  /** Deathmatch: kills to win a round. */
  killTarget: number;
  /** Deathmatch: best of this many rounds. */
  rounds: number;
}

export interface RoomJoinOptions {
  name: string;
  country: string;
  tankId: TankId;
  controlScheme: ControlScheme;
  match: MatchSettings;
}

export const DEFAULT_MATCH: MatchSettings = { mode: 'boss', killTarget: 10, rounds: 1 };

export interface RoomState {
  roomId: string | null;
  /** Settings of the joined room (null before joining). */
  match: MatchSettings | null;
  status: 'idle' | 'connecting' | 'joined' | 'error';
  error: string | null;
  players: PresenceTank[]; // everyone in the room, including self
  self: PresenceTank | null;
}

const initialState: RoomState = {
  roomId: null,
  match: null,
  status: 'idle',
  error: null,
  players: [],
  self: null,
};

/** Maximum players per room. Matches backend ROOM_PLAYER_CAP. */
const ROOM_PLAYER_CAP = 8;

/**
 * Picks the room to join and returns it with the settings that room uses.
 *
 * Boss raid: the oldest boss room with a free seat, else a new one.
 *
 * Deathmatch: a match someone is already playing always wins, so friends
 * land together even if they picked different kill targets or rounds:
 *   1. a match with players and the same settings,
 *   2. otherwise the busiest match with players (its settings apply),
 *   3. otherwise an empty room with the chosen settings,
 *   4. otherwise a new room with the chosen settings.
 * The chosen settings only decide the rules of a brand-new match.
 *
 * Multi-room scaling: thousands of users can play concurrently because each
 * room is independent (own boss, own broadcast topic, own player set).
 */
async function findOrCreateRoom(
  match: MatchSettings,
): Promise<{ id: string; match: MatchSettings }> {
  const supabase = getSupabase();

  // Pull the rooms of this mode + their player counts in two cheap queries.
  const { data: rooms, error: selectErr } = await supabase
    .from('game_rooms')
    .select('id,kill_target,rounds')
    .in('status', ['lobby', 'active'])
    .eq('mode', match.mode)
    .order('created_at', { ascending: true });

  if (selectErr) throw selectErr;

  if (rooms && rooms.length > 0) {
    const ids = rooms.map((r) => r.id);
    const { data: players, error: playersErr } = await supabase
      .from('game_players')
      .select('room_id')
      .in('room_id', ids);

    if (playersErr) throw playersErr;

    const counts = new Map<string, number>();
    for (const id of ids) counts.set(id, 0);
    for (const p of players ?? []) {
      counts.set(p.room_id, (counts.get(p.room_id) ?? 0) + 1);
    }
    const count = (id: string) => counts.get(id) ?? 0;
    const hasSeat = (id: string) => count(id) < ROOM_PLAYER_CAP;
    const settingsOf = (r: { kill_target: number; rounds: number }): MatchSettings => ({
      mode: match.mode,
      killTarget: r.kill_target,
      rounds: r.rounds,
    });

    if (match.mode !== 'deathmatch') {
      // Pick the OLDEST room with capacity. This packs players into
      // existing rooms instead of fragmenting across many half-empty ones.
      const room = rooms.find((r) => hasSeat(r.id));
      if (room) return { id: room.id, match };
    } else {
      const same = (r: { kill_target: number; rounds: number }) =>
        r.kill_target === match.killTarget && r.rounds === match.rounds;
      const playing = rooms.filter((r) => count(r.id) > 0 && hasSeat(r.id));
      const exact = playing.find(same);
      if (exact) return { id: exact.id, match: settingsOf(exact) };
      if (playing.length > 0) {
        // Busiest first; ties go to the oldest (rooms are oldest first and
        // the sort is stable).
        const busiest = [...playing].sort((a, b) => count(b.id) - count(a.id))[0];
        return { id: busiest.id, match: settingsOf(busiest) };
      }
      const empty = rooms.find((r) => same(r) && count(r.id) === 0);
      if (empty) return { id: empty.id, match: settingsOf(empty) };
    }
  }

  // No room with capacity → create a new one.
  const { data: created, error: insertErr } = await supabase
    .from('game_rooms')
    .insert({
      status: 'lobby',
      mode: match.mode,
      kill_target: match.killTarget,
      rounds: match.rounds,
    })
    .select('id')
    .single();

  if (insertErr) throw insertErr;
  if (!created?.id) throw new Error('Failed to create room');
  return { id: created.id, match };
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
    // Clear the refs first: the seat-restore check below runs on focus and
    // would otherwise see the row gone mid-leave and insert it again.
    const channel = channelRef.current;
    const rowId = playerRowIdRef.current;
    channelRef.current = null;
    playerRowIdRef.current = null;
    roomIdRef.current = null;
    selfRef.current = null;

    if (channel) {
      try {
        await channel.untrack();
      } catch {
        /* ignore */
      }
      try {
        await supabase.removeChannel(channel);
      } catch {
        /* ignore */
      }
    }

    if (rowId) {
      try {
        await supabase.from('game_players').delete().eq('id', rowId);
      } catch {
        /* ignore */
      }
    }

    setState(initialState);
  };

  const join = async (opts: RoomJoinOptions) => {
    setState((s) => ({ ...s, status: 'connecting', error: null }));
    const supabase = getSupabase();
    const anonId = getAnonId();

    try {
      const { id: roomId, match } = await findOrCreateRoom(opts.match);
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

      const presentPlayers = (): PresenceTank[] => {
        const state = channel.presenceState<PresenceTank>();
        const flat: PresenceTank[] = [];
        for (const key of Object.keys(state)) {
          for (const entry of state[key]) {
            flat.push(entry);
          }
        }
        flat.sort((a, b) => a.joinedAt - b.joinedAt);
        return flat;
      };

      channel.on('presence', { event: 'sync' }, () => {
        setState((s) => ({ ...s, players: presentPlayers() }));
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

      // Use who is actually present. Resetting to [self] here wiped out
      // players from a presence sync that landed before this line, so a
      // teammate could be missing from the squad list (and show as a hex id
      // on the scoreboard) until someone else joined or left.
      const present = presentPlayers();
      setState({
        roomId,
        match,
        status: 'joined',
        error: null,
        players: present.some((p) => p.anonId === anonId) ? present : [...present, self],
        self,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Best-effort cleanup, but don't await — we want to surface the error fast.
      void leave();
      setState({
        roomId: null,
        match: null,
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

  // Closing the tab never unmounts React, so leave() above doesn't run and
  // the game_players row used to linger forever ("ghost" players filling
  // rooms). A keepalive request survives the page going away.
  useEffect(() => {
    const onPageHide = () => {
      const rowId = playerRowIdRef.current;
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (!rowId || !url || !key) return;
      try {
        void fetch(`${url}/rest/v1/game_players?id=eq.${encodeURIComponent(rowId)}`, {
          method: 'DELETE',
          keepalive: true,
          headers: { apikey: key, Authorization: `Bearer ${key}` },
        });
      } catch {
        /* best effort; the backend ghost sweep is the fallback */
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, []);

  // If the backend swept us as a ghost (e.g. the tab sat in the background
  // long enough for timers to be throttled), put our row back when the
  // player returns so we keep our seat in this room.
  useEffect(() => {
    // focus and visibilitychange usually fire together; one check at a time.
    let restoring = false;
    const restoreRow = async () => {
      if (document.visibilityState !== 'visible' || restoring) return;
      const rowId = playerRowIdRef.current;
      const roomId = roomIdRef.current;
      const self = selfRef.current;
      if (!rowId || !roomId || !self) return;
      restoring = true;
      try {
        await restore(rowId, roomId, self);
      } finally {
        restoring = false;
      }
    };
    const restore = async (rowId: string, roomId: string, self: PresenceTank) => {
      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('game_players')
        .select('id')
        .eq('id', rowId)
        .maybeSingle();
      if (error || data) return;
      // Left the room while we were checking: don't take the seat back.
      if (playerRowIdRef.current !== rowId) return;
      const { data: row } = await supabase
        .from('game_players')
        .insert({
          room_id: roomId,
          anon_id: self.anonId,
          name: self.name,
          country: self.country,
          tank_model: self.tankId,
          control_scheme: self.controlScheme,
        })
        .select('id')
        .single();
      if (!row?.id) return;
      if (playerRowIdRef.current === rowId) {
        playerRowIdRef.current = row.id;
      } else {
        // Left while inserting: give the seat back up.
        await supabase.from('game_players').delete().eq('id', row.id);
      }
    };
    const onVisible = () => void restoreRow();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);

  return { ...state, join, leave };
}

export interface OpenMatch {
  killTarget: number;
  rounds: number;
  players: number;
}

/**
 * Deathmatch rooms that have players right now, grouped by settings, so
 * the lobby can offer to join one instead of starting an empty match.
 */
export async function listOpenDeathmatches(): Promise<OpenMatch[]> {
  const supabase = getSupabase();
  const { data: rooms, error } = await supabase
    .from('game_rooms')
    .select('id,kill_target,rounds')
    .in('status', ['lobby', 'active'])
    .eq('mode', 'deathmatch');
  // Errors throw instead of returning [] so the lobby keeps its last
  // answer: an empty list reads as "nobody is playing", which was wrong.
  if (error) throw error;
  if (!rooms?.length) return [];
  const { data: players, error: playersErr } = await supabase
    .from('game_players')
    .select('room_id')
    .in('room_id', rooms.map((r) => r.id));
  if (playersErr) throw playersErr;
  const counts = new Map<string, number>();
  for (const p of players ?? []) counts.set(p.room_id, (counts.get(p.room_id) ?? 0) + 1);
  const bySettings = new Map<string, OpenMatch>();
  for (const r of rooms) {
    const n = counts.get(r.id) ?? 0;
    if (n === 0) continue;
    const key = `${r.kill_target}:${r.rounds}`;
    const prev = bySettings.get(key);
    if (prev) prev.players += n;
    else bySettings.set(key, { killTarget: r.kill_target, rounds: r.rounds, players: n });
  }
  return [...bySettings.values()].sort((a, b) => b.players - a.players);
}
