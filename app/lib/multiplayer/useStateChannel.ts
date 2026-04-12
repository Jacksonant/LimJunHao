'use client';

/**
 * useStateChannel — Phase 2 multiplayer wire layer.
 *
 * Subscribes to `room:{id}:state` and tracks two kinds of payloads:
 *  - `boss` events from the backend boss loop (~5Hz) → exposed as `boss`
 *  - `tank` events from other players (~10Hz throttled) → buffered for
 *    interpolation and exposed as a snapshot map keyed by anonId.
 *
 * Also exposes `sendTank()` to broadcast our own tank state. The hook
 * throttles sends to a max of 10Hz internally so callers can fire it from
 * `useFrame` (60Hz) without thinking about it.
 *
 * The boss is the source of truth on the backend (HP only). Damage is
 * reported via the `/api/boss/damage` POST route — clients should NOT
 * decrement HP locally.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabase } from '../supabaseClient';
import type {
  NetBoss,
  NetKill,
  NetPickup,
  NetPlayer,
  NetProjectile,
  NetTankUpdate,
} from './types';

// Adaptive broadcast rates by room density. Each row is
// [maxRoomSize, movingIntervalMs, idleIntervalMs]. The first row whose
// `maxRoomSize` is >= the current player count wins. Smaller rooms use
// the high-fidelity 10Hz cadence; busy rooms drop down to conserve
// realtime quota and bandwidth (room messages scale O(N^2) since every
// broadcast goes to every other client).
const SEND_RATE_TIERS: Array<[number, number, number]> = [
  [4, 100, 500],   // 1-4 players: 10Hz moving, 2Hz idle
  [7, 167, 500],   // 5-7 players: 6Hz moving, 2Hz idle
  [16, 250, 1000], // 8+ players (paid tier): 4Hz moving, 1Hz idle
];
const TANK_STALE_AFTER_MS = 4_000; // drop tanks not heard from in 4s
const MUZZLE_FLASH_MS = 300; // how long a firing remote tank shows muzzle flash
// Movement threshold below which we treat the tank as "stationary" and use
// the slower send rate. ~0.05 units per call ≈ very small drift.
const STATIONARY_THRESHOLD_SQ = 0.05 * 0.05;

function pickSendInterval(playerCount: number, stationary: boolean): number {
  for (const [cap, moving, idle] of SEND_RATE_TIERS) {
    if (playerCount <= cap) return stationary ? idle : moving;
  }
  // Beyond the largest tier (shouldn't happen with cap=8 enforced
  // server-side, but defensive). Default to the slowest tier.
  const [, moving, idle] = SEND_RATE_TIERS[SEND_RATE_TIERS.length - 1];
  return stationary ? idle : moving;
}

/** Two snapshots per remote tank for client-side interpolation. */
export interface RemoteTankBuffer {
  prev: NetTankUpdate & { ts: number };
  curr: NetTankUpdate & { ts: number };
  /** unix ms of last projectile spawn; used to render muzzle flash. */
  lastShellFireTs?: number;
  lastBulletFireTs?: number;
}

export interface StateChannelOptions {
  /**
   * Called whenever a remote player broadcasts a projectile. Called on every
   * `shoot` event except those we sent ourselves. Use this to spawn the
   * projectile into the local scene and play a fire sound.
   */
  onProjectile?: (projectile: NetProjectile) => void;
  /**
   * Called when the broadcast carries fresh kill events. The callback
   * receives only the kills since the previous broadcast.
   */
  onKills?: (kills: NetKill[]) => void;
  /**
   * Set to false to keep the websocket closed even when roomId is set.
   * Used to defer the realtime connection until the player actually
   * clicks "play" — without this, every browser tab visiting the page
   * burns one of the 200 free-tier Supabase Realtime concurrent
   * connection slots, even if the visitor never joins the fight.
   */
  enabled?: boolean;
}

export interface StateChannel {
  ready: boolean;
  boss: NetBoss | null;
  /** Active pickups on the map. Updated only when the set actually changes. */
  pickups: NetPickup[];
  /**
   * Authoritative roster of every player in the room (HP, alive, kills,
   * deaths). Updated whenever the backend includes a fresh `players` array
   * on the boss broadcast (5Hz).
   */
  players: NetPlayer[];
  /** Lookup by anonId for O(1) client access. */
  playersRef: { current: Map<string, NetPlayer> };
  /** Frozen snapshot of remote tanks; updated whenever new data arrives. */
  remoteTanksRef: { current: Map<string, RemoteTankBuffer> };
  sendTank: (update: Omit<NetTankUpdate, 't'>) => void;
  sendProjectile: (projectile: Omit<NetProjectile, 't'>) => void;
  /**
   * Diagnostic counter (ref-only, no re-renders): how many tank broadcasts
   * have actually been sent over the wire since this hook mounted. If this
   * stays at 0 while you're playing, sendTank is being early-returned —
   * either the channel isn't open or the throttle is gating everything.
   */
  tankSentRef: { current: number };
}

export function useStateChannel(
  roomId: string | null,
  selfAnonId: string,
  options: StateChannelOptions = {},
): StateChannel {
  // Keep the latest callback references without re-subscribing the channel.
  const onProjectileRef = useRef(options.onProjectile);
  onProjectileRef.current = options.onProjectile;
  const onKillsRef = useRef(options.onKills);
  onKillsRef.current = options.onKills;

  const [boss, setBoss] = useState<NetBoss | null>(null);
  const [pickups, setPickups] = useState<NetPickup[]>([]);
  const [players, setPlayers] = useState<NetPlayer[]>([]);
  const [ready, setReady] = useState(false);

  const playersRef = useRef<Map<string, NetPlayer>>(new Map());

  // Mutable refs (avoid React re-render storms at 10Hz).
  const remoteTanksRef = useRef<Map<string, RemoteTankBuffer>>(new Map());
  const channelRef = useRef<RealtimeChannel | null>(null);
  const lastSendAtRef = useRef<number>(0);
  // Last broadcast position for stationary detection
  const lastSentPRef = useRef<[number, number, number]>([0, 0, 0]);
  const lastSentRRef = useRef<number>(0);
  // Last fully-sent tank snapshot. Used by sendTank to compute the
  // field-omission delta and decide when to send a keepalive full snapshot.
  const lastFullTankRef = useRef<NetTankUpdate | null>(null);
  const lastFullTankSentAtRef = useRef<number>(0);
  // Sent count for diagnostics (surfaced via /health-style debug overlay
  // and the StateChannel return value).
  const tankSentRef = useRef<number>(0);
  // Live player count (1 = just me, no remotes). Read by sendTank to pick
  // the adaptive throttle tier. Updated whenever the server roster
  // broadcast lands. Defaults to 1 so an unknown roster doesn't get
  // accidentally throttled.
  const playerCountRef = useRef<number>(1);

  // Default to enabled for backwards compatibility, but allow callers to
  // gate the websocket on isPlaying so visitors who never click play
  // don't consume realtime connection quota.
  const enabled = options.enabled !== false;

  useEffect(() => {
    if (!roomId || !enabled) {
      setReady(false);
      return;
    }

    const supabase = getSupabase();
    const channel = supabase.channel(`room:${roomId}:state`, {
      config: { broadcast: { self: false, ack: false } },
    });
    channelRef.current = channel;

    channel.on('broadcast', { event: 'boss' }, ({ payload }) => {
      const p = payload as NetBoss | undefined;
      if (!p) return;
      setBoss(p);

      // Pickups are piggybacked on the boss broadcast. Only call setState
      // when the pickup set actually changed (compare by sorted id list)
      // so we don't churn React state at the boss broadcast rate (5Hz).
      const incomingPickups = Array.isArray(p.pickups) ? p.pickups : [];
      setPickups((prev) => {
        if (prev.length !== incomingPickups.length) return incomingPickups;
        const a = prev.map((x) => x.id).sort();
        const b = incomingPickups.map((x) => x.id).sort();
        for (let i = 0; i < a.length; i++) {
          if (a[i] !== b[i]) return incomingPickups;
        }
        return prev;
      });

      // Authoritative player roster.
      const incomingPlayers = Array.isArray(p.players) ? p.players : [];
      // Track player count for the adaptive sendTank throttle. At least 1
      // (us) — guards against an empty broadcast resetting throttle.
      playerCountRef.current = Math.max(1, incomingPlayers.length);
      if (incomingPlayers.length > 0 || playersRef.current.size > 0) {
        const nextMap = new Map<string, NetPlayer>();
        for (const pl of incomingPlayers) nextMap.set(pl.id, pl);
        playersRef.current = nextMap;
        setPlayers(incomingPlayers);
      }

      // Kill events (transient — piggybacked for a single broadcast).
      if (Array.isArray(p.kills) && p.kills.length > 0) {
        onKillsRef.current?.(p.kills);
      }
    });

    channel.on('broadcast', { event: 'tank' }, ({ payload }) => {
      // Tank broadcasts use field-omission delta encoding: any field
      // equal to the previously-sent value is omitted to save bytes.
      // We merge the incoming partial payload onto the existing snapshot.
      // Required fields on every send: t, id. Everything else is optional
      // and inherits from the prior snapshot.
      const p = payload as Partial<NetTankUpdate> | undefined;
      if (!p || !p.id || p.id === selfAnonId) return;

      const now = Date.now();
      const map = remoteTanksRef.current;
      const existing = map.get(p.id);

      // Build the merged snapshot. For a brand-new player we need a
      // bootstrap full payload — sender guarantees that the first send
      // is full and the keepalive every 2s is full. If we somehow get a
      // partial first, fill missing fields with safe defaults so the
      // tank still renders (just at origin).
      const base = existing?.curr;
      const merged: NetTankUpdate & { ts: number } = {
        t: 'tank',
        id: p.id,
        tankId: p.tankId ?? base?.tankId ?? 'dprk',
        p: p.p ?? base?.p ?? [0, -0.05, 0],
        r: p.r ?? base?.r ?? 0,
        tr: p.tr ?? base?.tr ?? 0,
        hp: p.hp ?? base?.hp ?? 100,
        moving: p.moving ?? base?.moving ?? false,
        ts: now,
      };

      if (existing) {
        // Slide window: prev = old curr, curr = new; preserve fire timestamps.
        map.set(p.id, {
          prev: existing.curr,
          curr: merged,
          lastShellFireTs: existing.lastShellFireTs,
          lastBulletFireTs: existing.lastBulletFireTs,
        });
      } else {
        map.set(p.id, { prev: merged, curr: merged });
      }
    });

    channel.on('broadcast', { event: 'shoot' }, ({ payload }) => {
      const p = payload as NetProjectile | undefined;
      if (!p || !p.id || p.id === selfAnonId) return;

      // Tag the shooter's remote tank so RemoteTank can flash its muzzle.
      const map = remoteTanksRef.current;
      const buffer = map.get(p.id);
      if (buffer) {
        const now = Date.now();
        if (p.kind === 'shell') buffer.lastShellFireTs = now;
        else buffer.lastBulletFireTs = now;
      }

      onProjectileRef.current?.(p);
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') setReady(true);
    });

    // Periodic stale cleanup so tanks that disconnected vanish from the map.
    const sweep = setInterval(() => {
      const cutoff = Date.now() - TANK_STALE_AFTER_MS;
      const map = remoteTanksRef.current;
      for (const [id, buf] of map) {
        if (buf.curr.ts < cutoff) map.delete(id);
      }
    }, 1_000);

    return () => {
      clearInterval(sweep);
      try {
        void supabase.removeChannel(channel);
      } catch {
        /* ignore */
      }
      channelRef.current = null;
      setReady(false);
      setBoss(null);
      setPickups([]);
      setPlayers([]);
      playersRef.current = new Map();
      playerCountRef.current = 1;
      lastFullTankRef.current = null;
      lastFullTankSentAtRef.current = 0;
      remoteTanksRef.current.clear();
    };
  }, [roomId, selfAnonId, enabled]);

  const sendTank = useMemo(() => {
    return (update: Omit<NetTankUpdate, 't'>) => {
      const now = Date.now();
      const last = lastSendAtRef.current;
      const elapsed = now - last;

      // Adaptive throttle: rate depends on whether we moved AND on the
      // current room density. See SEND_RATE_TIERS — busier rooms drop
      // their per-client send rate to keep total realtime quota under
      // control (each broadcast goes to N-1 receivers, so cost is O(N²)).
      const lp = lastSentPRef.current;
      const dx = update.p[0] - lp[0];
      const dy = update.p[1] - lp[1];
      const dz = update.p[2] - lp[2];
      const movedSq = dx * dx + dy * dy + dz * dz;
      const stationary = movedSq < STATIONARY_THRESHOLD_SQ &&
                         Math.abs(update.r - lastSentRRef.current) < 0.01;
      const interval = pickSendInterval(playerCountRef.current, stationary);

      if (elapsed < interval) return;
      lastSendAtRef.current = now;
      lastSentPRef.current = [update.p[0], update.p[1], update.p[2]];
      lastSentRRef.current = update.r;

      const channel = channelRef.current;
      if (!channel) return;

      // Round to trim payload size before computing the delta.
      const rounded: NetTankUpdate = {
        t: 'tank',
        id: update.id,
        tankId: update.tankId,
        p: [
          Math.round(update.p[0] * 100) / 100,
          Math.round(update.p[1] * 100) / 100,
          Math.round(update.p[2] * 100) / 100,
        ],
        r: Math.round(update.r * 1000) / 1000,
        tr: Math.round(update.tr * 1000) / 1000,
        hp: Math.round(update.hp),
        moving: update.moving,
      };

      // Field-omission delta: only include fields whose VALUE differs from
      // the previously-sent snapshot. Position is compared by element so a
      // tiny drift on x doesn't force re-sending y/z.
      // Force a full keepalive snapshot every 2s so new joiners (who
      // missed prior deltas) bootstrap quickly.
      const KEEPALIVE_MS = 2000;
      const prev = lastFullTankRef.current;
      const forceFull = !prev || now - lastFullTankSentAtRef.current >= KEEPALIVE_MS;

      let payload: Partial<NetTankUpdate> & { t: 'tank'; id: string };
      if (forceFull) {
        payload = rounded;
        lastFullTankRef.current = rounded;
        lastFullTankSentAtRef.current = now;
      } else {
        payload = { t: 'tank', id: rounded.id };
        if (rounded.tankId !== prev!.tankId) payload.tankId = rounded.tankId;
        // Position: send the WHOLE p array if any element differs (tiny array).
        if (
          rounded.p[0] !== prev!.p[0] ||
          rounded.p[1] !== prev!.p[1] ||
          rounded.p[2] !== prev!.p[2]
        ) {
          payload.p = rounded.p;
        }
        if (rounded.r !== prev!.r) payload.r = rounded.r;
        if (rounded.tr !== prev!.tr) payload.tr = rounded.tr;
        if (rounded.hp !== prev!.hp) payload.hp = rounded.hp;
        if (rounded.moving !== prev!.moving) payload.moving = rounded.moving;

        // Update the cached "last full" snapshot to reflect what the
        // receiver should now have after applying this delta.
        lastFullTankRef.current = rounded;
      }

      tankSentRef.current += 1;
      void channel.send({
        type: 'broadcast',
        event: 'tank',
        payload,
      });
    };
  }, []);

  const sendProjectile = useMemo(() => {
    return (projectile: Omit<NetProjectile, 't'>) => {
      // Not throttled — projectile events are discrete and rare compared
      // to position updates. Clients should fire at most ~10Hz machine-gun.
      const channel = channelRef.current;
      if (!channel) return;
      void channel.send({
        type: 'broadcast',
        event: 'shoot',
        payload: { t: 'shoot', ...projectile } as NetProjectile,
      });
    };
  }, []);

  return {
    ready,
    boss,
    pickups,
    players,
    playersRef,
    remoteTanksRef,
    sendTank,
    sendProjectile,
    tankSentRef,
  };
}

/** Muzzle flash helper for RemoteTank — returns true while inside the window. */
export function isMuzzleFlashing(lastTs: number | undefined, now: number): boolean {
  if (!lastTs) return false;
  return now - lastTs < MUZZLE_FLASH_MS;
}

/**
 * Helper used by RemoteTank to compute the interpolated render position
 * with a fixed render delay. The render delay matches SEND_INTERVAL_MS so
 * we always have a `prev → curr` segment to lerp between.
 */
export function interpolateBuffer(
  buffer: RemoteTankBuffer,
  renderTimeMs: number,
): {
  p: [number, number, number];
  r: number;
  tr: number;
  hp: number;
  moving: boolean;
} {
  const { prev, curr } = buffer;
  const span = Math.max(1, curr.ts - prev.ts);
  const t = Math.max(0, Math.min(1, (renderTimeMs - prev.ts) / span));

  return {
    p: [
      prev.p[0] + (curr.p[0] - prev.p[0]) * t,
      prev.p[1] + (curr.p[1] - prev.p[1]) * t,
      prev.p[2] + (curr.p[2] - prev.p[2]) * t,
    ],
    // Wrap-aware angular lerp.
    r: lerpAngle(prev.r, curr.r, t),
    tr: lerpAngle(prev.tr, curr.tr, t),
    hp: curr.hp,
    moving: curr.moving,
  };
}

function lerpAngle(a: number, b: number, t: number): number {
  const TWO_PI = Math.PI * 2;
  let diff = ((b - a) % TWO_PI + TWO_PI) % TWO_PI;
  if (diff > Math.PI) diff -= TWO_PI;
  return a + diff * t;
}
