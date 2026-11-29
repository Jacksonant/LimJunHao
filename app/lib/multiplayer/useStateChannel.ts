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
import { usePeerLink } from './usePeerLink';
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
// Direct (P2P) link rates. No quota on these, so send much faster than
// over Supabase; a smaller send gap means a smaller render delay.
const P2P_MOVING_INTERVAL_MS = 33; // ~30Hz
const P2P_IDLE_INTERVAL_MS = 200;
// When every peer already gets us over P2P, Supabase only carries a slow
// full-snapshot keepalive (for late joiners before their link is up).
const SUPABASE_BACKUP_INTERVAL_MS = 500;
// Ignore a peer's Supabase tank copies while its P2P stream is this fresh.
const P2P_FRESH_MS = 500;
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

// ---------- Remote tank smoothing (snapshot interpolation) ----------
//
// Realtime messages ride a TCP websocket, so they arrive in bursts: a lost
// packet stalls everything behind it for a few hundred ms, then several
// land at once. Rendering from *arrival* time turns that into freezes and
// jumps. Instead we:
//  1. place each snapshot on the sender's timeline (`st`, mapped onto our
//     clock via the smallest observed one-way offset),
//  2. render a little in the past (adaptive delay, sized from the measured
//     jitter) so there is usually a snapshot on both sides to blend between,
//  3. dead-reckon briefly from the last velocity when data runs late, and
//  4. blend away any correction over ~120ms instead of snapping.

const SNAPSHOT_CAP = 32;
/** Window of (arrival - send) samples used for clock offset + jitter. */
const OFFSET_WINDOW = 40;
const MIN_DELAY_MS = 30;
const MAX_DELAY_MS = 250;
/** Longest we keep extrapolating past the newest snapshot. */
const MAX_EXTRAPOLATION_MS = 150;
/** Time constant for blending away a position correction. */
const CORRECTION_TAU_MS = 120;
/** Corrections bigger than this (respawn, teleport) snap instead of glide. */
const SNAP_DISTANCE = 12;

export interface TankSnapshot {
  /** Local-clock time at which this state was true on the sender. */
  at: number;
  p: [number, number, number];
  r: number;
  tr: number;
  hp: number;
  moving: boolean;
}

/** Per-remote-tank state. One mutable object per player for its lifetime. */
export interface RemoteTankBuffer {
  /** Latest merged full state (delta payloads are merged onto this). */
  curr: NetTankUpdate & { ts: number };
  /** Time-ordered snapshots on the local clock. */
  snaps: TankSnapshot[];
  /** Recent (arrivalMs - sentMs) samples. */
  offsets: number[];
  /** min(offsets): clock difference + fastest one-way latency. */
  clockOffset: number;
  /** Current interpolation delay (ms), eased toward the jitter target. */
  delay: number;
  /** Visual correction being blended away (added to the sampled pose). */
  corr: { x: number; y: number; z: number; r: number; at: number };
  /** unix ms of last projectile spawn; used to render muzzle flash. */
  lastShellFireTs?: number;
  lastBulletFireTs?: number;
}

export interface RemoteTankPose {
  p: [number, number, number];
  r: number;
  tr: number;
  hp: number;
  moving: boolean;
}

function percentile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
}

function angleDiff(a: number, b: number): number {
  const TWO_PI = Math.PI * 2;
  let d = ((b - a) % TWO_PI + TWO_PI) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  return d;
}

/** Pose from the snapshot timeline alone (no correction blend). */
function sampleTimeline(buffer: RemoteTankBuffer, nowMs: number): RemoteTankPose {
  const snaps = buffer.snaps;
  const last = snaps[snaps.length - 1];
  if (!last) {
    const c = buffer.curr;
    return { p: [...c.p], r: c.r, tr: c.tr, hp: c.hp, moving: c.moving };
  }
  const renderAt = nowMs - buffer.delay;

  // Before the oldest snapshot: hold it.
  if (renderAt <= snaps[0].at) {
    const s = snaps[0];
    return { p: [...s.p], r: s.r, tr: s.tr, hp: last.hp, moving: s.moving };
  }

  // Inside the timeline: blend the two snapshots around renderAt.
  if (renderAt <= last.at) {
    let i = snaps.length - 1;
    while (i > 0 && snaps[i - 1].at > renderAt) i--;
    const a = snaps[i - 1];
    const b = snaps[i];
    const t = (renderAt - a.at) / Math.max(1, b.at - a.at);
    return {
      p: [
        a.p[0] + (b.p[0] - a.p[0]) * t,
        a.p[1] + (b.p[1] - a.p[1]) * t,
        a.p[2] + (b.p[2] - a.p[2]) * t,
      ],
      r: a.r + angleDiff(a.r, b.r) * t,
      tr: a.tr + angleDiff(a.tr, b.tr) * t,
      hp: last.hp,
      moving: b.moving,
    };
  }

  // Past the newest snapshot (data is late): keep going at the last
  // velocity for a short while, but only if the tank was moving.
  const prev = snaps[snaps.length - 2];
  if (!last.moving || !prev || last.at - prev.at > 600) {
    return { p: [...last.p], r: last.r, tr: last.tr, hp: last.hp, moving: last.moving };
  }
  const span = Math.max(1, last.at - prev.at);
  const ahead = Math.min(renderAt - last.at, MAX_EXTRAPOLATION_MS);
  const k = ahead / span;
  return {
    p: [
      last.p[0] + (last.p[0] - prev.p[0]) * k,
      last.p[1],
      last.p[2] + (last.p[2] - prev.p[2]) * k,
    ],
    r: last.r + angleDiff(prev.r, last.r) * k,
    tr: last.tr + angleDiff(prev.tr, last.tr) * k,
    hp: last.hp,
    moving: true,
  };
}

/**
 * Where to draw a remote tank right now. Used by rendering, collision and
 * hit detection so they all agree. Pure read; safe to call many times.
 */
export function sampleRemoteTank(buffer: RemoteTankBuffer, nowMs: number): RemoteTankPose {
  const pose = sampleTimeline(buffer, nowMs);
  const c = buffer.corr;
  const fade = Math.exp(-Math.max(0, nowMs - c.at) / CORRECTION_TAU_MS);
  if (fade > 0.001) {
    pose.p[0] += c.x * fade;
    pose.p[1] += c.y * fade;
    pose.p[2] += c.z * fade;
    pose.r += c.r * fade;
  }
  return pose;
}

export function createRemoteTankBuffer(state: NetTankUpdate & { ts: number }): RemoteTankBuffer {
  return {
    curr: state,
    snaps: [],
    offsets: [],
    clockOffset: 0,
    delay: MIN_DELAY_MS,
    corr: { x: 0, y: 0, z: 0, r: 0, at: 0 },
  };
}

/** Add a received state to the buffer, keeping the drawn tank continuous. */
export function pushRemoteSnapshot(
  buffer: RemoteTankBuffer,
  state: NetTankUpdate & { ts: number },
  sentAt: number | undefined,
  nowMs: number,
) {
  const first = buffer.snaps.length === 0;
  const before = first ? null : sampleRemoteTank(buffer, nowMs);

  // Clock mapping. Without a sender timestamp (older client) fall back to
  // arrival time, which is what the old code effectively did.
  const offset = sentAt !== undefined ? nowMs - sentAt : 0;
  buffer.offsets.push(offset);
  if (buffer.offsets.length > OFFSET_WINDOW) buffer.offsets.shift();
  buffer.clockOffset = Math.min(...buffer.offsets);
  const at = sentAt !== undefined ? sentAt + buffer.clockOffset : nowMs;

  // Drop out-of-order / duplicate snapshots.
  const last = buffer.snaps[buffer.snaps.length - 1];
  if (last && at <= last.at) {
    buffer.curr = state;
    return;
  }
  buffer.snaps.push({ at, p: [...state.p], r: state.r, tr: state.tr, hp: state.hp, moving: state.moving });
  if (buffer.snaps.length > SNAPSHOT_CAP) buffer.snaps.shift();
  buffer.curr = state;

  // Delay target = typical send gap + how late packets usually run.
  if (buffer.snaps.length >= 3) {
    const gaps: number[] = [];
    for (let i = Math.max(1, buffer.snaps.length - 10); i < buffer.snaps.length; i++) {
      if (buffer.snaps[i].moving) gaps.push(buffer.snaps[i].at - buffer.snaps[i - 1].at);
    }
    const sendGap = gaps.length ? percentile(gaps, 0.5) : 100;
    const lateness = buffer.offsets.map((o) => o - buffer.clockOffset);
    const target = Math.min(
      MAX_DELAY_MS,
      Math.max(MIN_DELAY_MS, sendGap + percentile(lateness, 0.5)),
    );
    // Ease toward the target so the render clock never jumps.
    buffer.delay += (target - buffer.delay) * 0.25;
  }

  if (!before) return;
  // Whatever moved the drawn tank (new data, new delay) becomes a
  // correction that fades out, unless it's a respawn-sized jump.
  const after = sampleTimeline(buffer, nowMs);
  const dx = before.p[0] - after.p[0];
  const dy = before.p[1] - after.p[1];
  const dz = before.p[2] - after.p[2];
  if (dx * dx + dz * dz > SNAP_DISTANCE * SNAP_DISTANCE) {
    buffer.corr = { x: 0, y: 0, z: 0, r: 0, at: nowMs };
  } else {
    buffer.corr = { x: dx, y: dy, z: dz, r: angleDiff(after.r, before.r), at: nowMs };
  }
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
  /** Direct-link round-trip time per peer (ms). Missing = no direct link. */
  peerRtt: Record<string, number>;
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
  const lastSentMovingRef = useRef<boolean>(false);
  const lastP2PSendAtRef = useRef<number>(0);
  const lastP2PMovingRef = useRef<boolean>(false);
  // Last time a tank frame arrived from each peer over the direct link.
  const p2pTankAtRef = useRef<Map<string, number>>(new Map());
  // Recently seen projectile ids (shots travel over both transports).
  const seenShotsRef = useRef<Set<string>>(new Set());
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

  // Shared by both transports (Supabase broadcast and direct P2P link).
  const handleTankRef = useRef<(p: Partial<NetTankUpdate> | undefined) => void>(() => {});
  handleTankRef.current = (p) => {
    // Tank broadcasts use field-omission delta encoding over Supabase: any
    // field equal to the previously-sent value is omitted to save bytes.
    // We merge the incoming partial payload onto the existing snapshot.
    // Direct-link frames are always full snapshots.
    if (!p || !p.id || p.id === selfAnonId) return;

    const now = Date.now();
    const map = remoteTanksRef.current;
    const existing = map.get(p.id);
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

    // One buffer object per remote for its whole life: RemoteTank reads
    // it every frame, so mutating in place is always seen immediately.
    if (existing) {
      pushRemoteSnapshot(existing, merged, p.st, now);
    } else {
      const buffer = createRemoteTankBuffer(merged);
      pushRemoteSnapshot(buffer, merged, p.st, now);
      map.set(p.id, buffer);
    }
  };

  const handleShootRef = useRef<(p: NetProjectile | undefined) => void>(() => {});
  handleShootRef.current = (p) => {
    if (!p || !p.id || p.id === selfAnonId) return;
    if (p.sid) {
      const seen = seenShotsRef.current;
      if (seen.has(p.sid)) return;
      seen.add(p.sid);
      if (seen.size > 500) seen.delete(seen.values().next().value as string);
    }

    // Tag the shooter's remote tank so RemoteTank can flash its muzzle.
    const buffer = remoteTanksRef.current.get(p.id);
    if (buffer) {
      const now = Date.now();
      if (p.kind === 'shell') buffer.lastShellFireTs = now;
      else buffer.lastBulletFireTs = now;
    }

    onProjectileRef.current?.(p);
  };

  const peer = usePeerLink(roomId, selfAnonId, !!roomId && enabled, (event, payload, from) => {
    if (event === 'tank') {
      const p = payload as Partial<NetTankUpdate> | undefined;
      if (!p || p.id !== from) return; // a peer may only speak for itself
      p2pTankAtRef.current.set(from, Date.now());
      handleTankRef.current(p);
    } else if (event === 'shoot') {
      const p = payload as NetProjectile | undefined;
      if (!p || p.id !== from) return;
      handleShootRef.current(p);
    }
  });
  const peerSendRef = useRef(peer.send);
  peerSendRef.current = peer.send;
  const openPeersRef = peer.openPeersRef;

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
      const p = payload as Partial<NetTankUpdate> | undefined;
      // While a peer's direct link is delivering, its Supabase copies are
      // older duplicates of what we already have; skip them.
      if (p?.id && Date.now() - (p2pTankAtRef.current.get(p.id) ?? 0) < P2P_FRESH_MS) return;
      handleTankRef.current(p);
    });

    channel.on('broadcast', { event: 'shoot' }, ({ payload }) => {
      handleShootRef.current(payload as NetProjectile | undefined);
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
      p2pTankAtRef.current.clear();
      seenShotsRef.current.clear();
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
        st: now,
      };

      // Direct link: fast, full snapshots (the channel is lossy, so no
      // deltas). Start/stop changes go out immediately.
      const p2pMovingChanged = update.moving !== lastP2PMovingRef.current;
      const p2pInterval = update.moving ? P2P_MOVING_INTERVAL_MS : P2P_IDLE_INTERVAL_MS;
      let reached = new Set<string>();
      if (now - lastP2PSendAtRef.current >= p2pInterval || p2pMovingChanged) {
        reached = peerSendRef.current('tank', rounded);
        if (reached.size > 0) {
          lastP2PSendAtRef.current = now;
          lastP2PMovingRef.current = update.moving;
        }
      }

      // Supabase: everyone not on a direct link still needs the normal
      // rate; if all peers are direct, just a slow keepalive.
      const others = Array.from(playersRef.current.keys()).filter((id) => id !== update.id);
      const allDirect =
        others.length > 0 && others.every((id) => openPeersRef.current.has(id));
      const interval = allDirect
        ? SUPABASE_BACKUP_INTERVAL_MS
        : pickSendInterval(playerCountRef.current, stationary);
      // Start/stop changes go out immediately so receivers don't keep
      // extrapolating a tank that already stopped (or sit on one that left).
      const movingChanged = !allDirect && update.moving !== lastSentMovingRef.current;

      if (elapsed < interval && !movingChanged) return;
      lastSendAtRef.current = now;
      lastSentMovingRef.current = update.moving;
      lastSentPRef.current = [update.p[0], update.p[1], update.p[2]];
      lastSentRRef.current = update.r;

      const channel = channelRef.current;
      if (!channel) return;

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
        payload = { t: 'tank', id: rounded.id, st: now };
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
  }, [openPeersRef]);

  const sendProjectile = useMemo(() => {
    return (projectile: Omit<NetProjectile, 't'>) => {
      // Not throttled — projectile events are discrete and rare compared
      // to position updates. Clients should fire at most ~10Hz machine-gun.
      // Sent on both transports (direct is fast but lossy, Supabase is
      // reliable); receivers drop the second copy by `sid`.
      const payload: NetProjectile = {
        t: 'shoot',
        ...projectile,
        sid: `${projectile.id.slice(0, 8)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      };
      peerSendRef.current('shoot', payload);
      const channel = channelRef.current;
      if (!channel) return;
      void channel.send({ type: 'broadcast', event: 'shoot', payload });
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
    peerRtt: peer.rtt,
  };
}

/** Muzzle flash helper for RemoteTank — returns true while inside the window. */
export function isMuzzleFlashing(lastTs: number | undefined, now: number): boolean {
  if (!lastTs) return false;
  return now - lastTs < MUZZLE_FLASH_MS;
}
