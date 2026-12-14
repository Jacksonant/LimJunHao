/**
 * Wire types for the NorthKorea multiplayer tank battle.
 * All numeric arrays are [x, y, z] in Three.js world space.
 */

export type TankId = 'dprk' | 'usa' | 'russia' | 'china' | 'germany';
export type ControlScheme = 'cs' | 'dota';
/** boss: everyone vs the server boss. deathmatch: players vs players. */
export type GameMode = 'boss' | 'deathmatch';
export type ProjectileKind = 'shell' | 'bullet' | 'grenade' | 'ulti';

// ---------- Broadcast payloads on room:{id}:state ----------

/** Per-player throttled state update (~10Hz). */
export interface NetTankUpdate {
  t: 'tank';
  id: string; // anonId
  tankId: TankId; // which catalog entry to render
  p: [number, number, number]; // hull position
  r: number; // hull rotation (y)
  tr: number; // turret rotation (y), relative to hull
  hp: number;
  moving: boolean;
  /**
   * Sender wall-clock time (Date.now()) when this state was sampled.
   * Lets receivers place snapshots on the sender's timeline instead of
   * their (jittery) arrival time. Optional for older clients.
   */
  st?: number;
}

/** Projectile spawn announcement. Receivers simulate its flight locally. */
export interface NetProjectile {
  t: 'shoot';
  id: string; // owner anonId
  kind: ProjectileKind;
  p: [number, number, number];
  v: [number, number, number];
  /** Unique shot id; shots go over two transports and are de-duplicated. */
  sid?: string;
}

/** Damage event. Attacker broadcasts; victim trusts and applies. */
export interface NetDamage {
  t: 'dmg';
  from: string; // attacker anonId
  to: string | 'boss'; // target anonId, or literal 'boss'
  amount: number;
}

export interface NetPickupSpawn {
  t: 'pks';
  id: string;
  p: [number, number, number];
}

export interface NetPickupTake {
  t: 'pkt';
  id: string;
  by: string; // anonId
}

/** A live health pickup on the map (broadcast inside NetBoss for sync). */
export interface NetPickup {
  id: string;
  p: [number, number, number];
}

/** Authoritative per-player state broadcast by the backend. */
export interface NetPlayer {
  id: string;          // anonId
  hp: number;
  max: number;
  alive: boolean;
  kills: number;
  deaths: number;
  damageDealt: number;
}

/** Transient kill event piggybacked on a boss broadcast. */
export interface NetKill {
  killer: string;      // anonId or "boss"
  victim: string;      // anonId
  /** Weapon kind used for the killing blow. */
  weapon?: 'shell' | 'bullet' | 'collision';
  ts: number;          // unix ms
}

/** Deathmatch progress, sent inside NetBoss for deathmatch rooms. */
export interface NetDeathmatch {
  /** Kills needed to win a round. */
  target: number;
  /** Best of this many rounds. */
  rounds: number;
  /** Current round, from 1. */
  round: number;
  /** Rounds won so far this match, by anonId. */
  wins: Record<string, number>;
  phase: 'playing' | 'round_end' | 'match_end';
  /** Seconds until the next round or match (0 while playing). */
  left: number;
  roundWinner: string | null;
  matchWinner: string | null;
}

/** Boss state, broadcast by the backend boss loop. */
export interface NetBoss {
  t: 'boss';
  hp: number;
  max: number;
  p: [number, number, number];
  r: number;
  /** Active pickups on the map; piggybacked so clients only need one channel. */
  pickups?: NetPickup[];
  /** Authoritative player roster (hp/alive/kills/deaths) for this room. */
  players?: NetPlayer[];
  /** Kill events since the last broadcast. Transient — not retained. */
  kills?: NetKill[];
  /** Backend send time (unix ms); see NetTankUpdate.st. */
  st?: number;
  /** Set for deathmatch rooms; the boss fields are then unused. */
  mode?: GameMode;
  dm?: NetDeathmatch;
}

export interface NetMatchEnd {
  t: 'end';
  killedBy: string; // anonId of killing player, or 'boss' for wipe
  scores: Array<{ anonId: string; name: string; damage: number }>;
}

export type NetMessage =
  | NetTankUpdate
  | NetProjectile
  | NetDamage
  | NetPickupSpawn
  | NetPickupTake
  | NetBoss
  | NetMatchEnd;

// ---------- Presence payloads on room:{id}:presence ----------

export interface PresenceTank {
  anonId: string;
  name: string;
  country: string;
  tankId: TankId;
  controlScheme: ControlScheme;
  joinedAt: number; // unix ms
}

// ---------- Chat payloads on room:{id}:chat ----------

export interface NetChatMessage {
  anonId: string;
  name: string;
  country: string;
  text: string;
  ts: number; // unix ms
}
