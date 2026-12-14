"""
Authoritative boss loop for the NorthKorea multiplayer tank battle.

Multi-room edition with server-authoritative player HP, kill tracking,
respawns, and a targeting boss AI that fires real shells.

Position sourcing — IMPORTANT:
The boss AI needs to know where every player is in order to target them.
We do NOT use a separate HTTP heartbeat. Instead, the backend opens a
Supabase Realtime websocket, subscribes to the same `room:{id}:state`
channel that clients use, and listens for `tank` broadcasts. Every
client already broadcasts its own tank position 10x/sec for other clients
to render — the boss loop just taps into the same stream. Zero extra
bandwidth, zero extra HTTP, and the boss tracking lag is the same ~100ms
the other players see.

Responsibilities:
- 20Hz async tick loop as a FastAPI lifespan task
- Per-room state: boss, pickups, player roster (HP/alive/kills/deaths)
- Realtime websocket: subscribes to room:{id}:state per active room,
  caches the latest tank position from each `tank` broadcast
- 5Hz broadcast of boss + pickups + players + recent kill events
- /player/damage — apply inter-player damage + handle kills + broadcast
- /boss/damage — unchanged
- /boss/pickup/take — unchanged
- Boss AI: target nearest alive player, face them, fire shells + MG at
  intervals. Shells are broadcast as `shoot` events so clients spawn them
  and the existing projectile collision path handles impacts.
- Respawn: 5s after a player's HP hits 0, restore them to full HP.
- Garbage-collect rooms empty for > ROOM_IDLE_AFTER_SEC.
- Deathmatch rooms (mode="deathmatch"): no boss; first to the kill target
  wins the round, best of `rounds` wins the match, then a new match starts.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import random
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

import httpx
from realtime_v2 import RealtimeChannel, RealtimeClient

logger = logging.getLogger("northkorea.boss")

# ---------- Tunables ----------
TICK_HZ = 20
TICK_INTERVAL = 1.0 / TICK_HZ
BROADCAST_HZ = 5
BROADCAST_INTERVAL = 1.0 / BROADCAST_HZ
DEFAULT_BOSS_HP = 2500
BOUNDARY_LIMIT = 48.0
BOSS_SPAWN = (25.0, -0.05, 0.0)
MATCH_END_LINGER_SEC = 8.0
ROOM_WATCH_INTERVAL = 5.0
ROOM_IDLE_AFTER_SEC = 60.0
ROOM_PLAYER_CAP = 8

# Players
PLAYER_MAX_HP = 100
PLAYER_RESPAWN_SEC = 5.0
# If we haven't seen a `tank` broadcast for a player in this long, treat
# them as absent for boss-AI targeting. Clients broadcast at 10Hz so 3s
# is generous (handles ~30 dropped frames in a row).
PLAYER_STALE_SEC = 3.0
# A player row we haven't heard from (heartbeat or tank broadcast) for this
# long is a ghost: the tab closed without its leave() running. We delete
# the game_players row so it stops counting toward ROOM_PLAYER_CAP and
# matchmaking stops treating the room as full. Clients heartbeat every
# 1s while playing and every 10s while idle in the lobby.
GHOST_AFTER_SEC = 90.0

# Pickups
PICKUP_SPAWN_INTERVAL_SEC = 15.0
PICKUP_MAX_ACTIVE = 5
PICKUP_HEAL_AMOUNT = 25
PICKUP_MIN_DISTANCE = 8.0
PICKUP_SPAWN_RADIUS = 22.0

# Boss AI
BOSS_SHELL_COOLDOWN_SEC = 2.5
BOSS_MG_COOLDOWN_SEC = 0.25    # 4Hz — same as before, damage is higher instead
# Boss AI tunables — these mirror the working EnemyTank.tsx AI exactly,
# scaled from per-frame (60Hz client) to per-second (continuous time) so
# the backend's 20Hz tick produces the same behavior.
#
# Original EnemyTank.tsx values (per frame at ~60Hz):
#   max rotation per frame: 0.08 rad   → 4.8 rad/s continuous
#   move speed:             0.08       → 4.8 units/sec
#   facing threshold:       0.1 rad    (~5.7°) for movement
#   aim threshold:          0.2 rad    (~11.5°) for shooting
#   line of sight range:    25 units
#   advance distance:       > 8 units
#   retreat distance:       < 4 units
#   boundary:               45
BOSS_AGGRO_RANGE = 60.0        # ignore players further than this
BOSS_LINE_OF_SIGHT = 25.0      # only fire when within this range
BOSS_SHELL_SPEED = 0.9
BOSS_MG_SPEED = 0.7
BOSS_MUZZLE_FORWARD = 7.5      # where the main gun "exits" the boss hull
BOSS_TURN_RATE = 4.8           # rad/sec (matches original 0.08/frame at 60Hz)
BOSS_MOVE_SPEED = 4.8          # units/sec (matches original 0.08/frame at 60Hz)
BOSS_FACING_THRESHOLD = 0.1    # ~5.7° — must face target this closely to move
BOSS_AIM_THRESHOLD = 0.2       # ~11.5° — must aim this closely to fire
BOSS_ADVANCE_DIST = 8.0        # advance toward target if further than this
BOSS_RETREAT_DIST = 4.0        # back up if closer than this
BOSS_BOUNDARY = 45.0           # boss boundary clamp (matches original)

# Deathmatch: players fight each other, no boss. A round ends when someone
# reaches the room's kill target; the match is best of `rounds`.
DM_ROUND_END_SEC = 6.0         # scoreboard between rounds
DM_MATCH_END_SEC = 12.0        # final results before a new match starts

# Local testing only: a backend run on a laptop sets this to "countdown" so
# it only serves rooms with that status, which the live server and the site
# never use. Two servers on the same room make the boss jump.
ROOM_STATUSES = os.environ.get("GAME_ROOM_STATUSES", "lobby,active")


# ---------- Dataclasses ----------

@dataclass
class Pickup:
    id: str
    x: float
    z: float
    spawned_at: float = field(default_factory=time.time)

    def to_wire(self) -> dict:
        return {"id": self.id, "p": [self.x, -0.05, self.z]}


@dataclass
class Player:
    anon_id: str
    hp: int = PLAYER_MAX_HP
    max_hp: int = PLAYER_MAX_HP
    alive: bool = True
    kills: int = 0
    deaths: int = 0
    damage_dealt: int = 0
    died_at: Optional[float] = None
    last_x: float = 0.0
    last_z: float = 0.0
    last_heartbeat_at: float = 0.0
    # Any sign of life (idle or playing). Starts at creation so rows we
    # inherit at startup get a full GHOST_AFTER_SEC grace period.
    last_seen_at: float = field(default_factory=time.time)

    def to_wire(self) -> dict:
        return {
            "id": self.anon_id,
            "hp": self.hp,
            "max": self.max_hp,
            "alive": self.alive,
            "kills": self.kills,
            "deaths": self.deaths,
            "damageDealt": self.damage_dealt,
        }


@dataclass
class BossState:
    hp: int = DEFAULT_BOSS_HP
    max_hp: int = DEFAULT_BOSS_HP
    x: float = BOSS_SPAWN[0]
    y: float = BOSS_SPAWN[1]
    z: float = BOSS_SPAWN[2]
    rotation: float = 0.0
    alive: bool = True
    died_at: Optional[float] = None

    def to_wire(self) -> dict:
        return {
            "t": "boss",
            "hp": self.hp,
            "max": self.max_hp,
            "p": [round(self.x, 2), round(self.y, 2), round(self.z, 2)],
            "r": round(self.rotation, 3),
        }

    def to_dict(self) -> dict:
        return {
            "hp": self.hp,
            "max": self.max_hp,
            "p": [self.x, self.y, self.z],
            "r": self.rotation,
            "alive": self.alive,
        }

    def reset(self) -> None:
        self.hp = DEFAULT_BOSS_HP
        self.max_hp = DEFAULT_BOSS_HP
        self.x, self.y, self.z = BOSS_SPAWN
        self.rotation = 0.0
        self.alive = True
        self.died_at = None


@dataclass
class Room:
    id: str
    state: BossState = field(default_factory=BossState)
    pickups: Dict[str, Pickup] = field(default_factory=dict)
    players: Dict[str, Player] = field(default_factory=dict)
    last_pickup_spawn_at: float = 0.0
    last_broadcast_at: float = 0.0
    last_seen_players_at: float = field(default_factory=time.time)
    created_at: float = field(default_factory=time.time)
    last_boss_shell_at: float = 0.0
    last_boss_mg_at: float = 0.0
    # For dt-based boss movement so speed is independent of tick jitter.
    last_tick_at: float = 0.0
    # Realtime channel handle (room:{id}:state) for tank-position
    # subscription. None until the channel is open.
    realtime_channel: Optional[RealtimeChannel] = None
    # Hash of the last boss broadcast we sent. If the next broadcast would
    # be byte-identical, we skip it to save server egress on idle rooms.
    last_broadcast_hash: int = 0
    # Wall-clock of the last broadcast we actually sent (vs. computed and
    # skipped). Used to enforce a max 2s gap so clients always get a
    # heartbeat-style refresh and never go fully stale.
    last_broadcast_sent_at: float = 0.0
    # Transient — drained each broadcast cycle.
    pending_kills: List[dict] = field(default_factory=list)
    pending_shoots: List[dict] = field(default_factory=list)
    # "boss" (co-op vs the boss) or "deathmatch" (players vs players).
    mode: str = "boss"
    kill_target: int = 10
    rounds: int = 1
    # Deathmatch progress.
    dm_round: int = 1
    dm_round_wins: Dict[str, int] = field(default_factory=dict)
    dm_phase: str = "playing"  # playing | round_end | match_end
    dm_phase_until: float = 0.0
    dm_round_winner: Optional[str] = None
    dm_match_winner: Optional[str] = None

    @property
    def is_deathmatch(self) -> bool:
        return self.mode == "deathmatch"

    # Convenience
    @property
    def player_count(self) -> int:
        return len(self.players)


# ---------- BossLoop ----------

class BossLoop:
    def __init__(self) -> None:
        self._rooms: Dict[str, Room] = {}
        self._task: Optional[asyncio.Task] = None
        self._stop_event: Optional[asyncio.Event] = None
        self._started_at: float = 0.0
        self._tick_count: int = 0
        self._last_room_check_at: float = 0.0

        self.supabase_url: str = ""
        self.supabase_key: str = ""
        self._http: Optional[httpx.AsyncClient] = None
        # Realtime websocket for reading the same `tank` broadcasts every
        # client publishes. Lets the boss AI target players without any
        # extra HTTP traffic.
        self._realtime: Optional[RealtimeClient] = None

    def _load_supabase_env(self) -> None:
        self.supabase_url = (
            os.environ.get("SUPABASE_URL")
            or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
            or ""
        ).rstrip("/")
        self.supabase_key = (
            os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
            or os.environ.get("SUPABASE_ANON_KEY")
            or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
            or ""
        )

    async def _ensure_realtime(self) -> None:
        """Connect the Supabase Realtime websocket once. Idempotent."""
        if self._realtime is not None:
            return
        if not self.supabase_url or not self.supabase_key:
            return
        try:
            self._realtime = RealtimeClient(self.supabase_url, self.supabase_key)
            await self._realtime.start()
            logger.info("BossLoop realtime websocket started")
        except Exception:
            logger.exception("Failed to start Supabase Realtime client")
            self._realtime = None

    async def _subscribe_room_state(self, room: Room) -> None:
        """Open a realtime channel on `room:{id}:state` and forward incoming
        `tank` broadcasts into the boss's per-player position cache."""
        if room.realtime_channel is not None:
            return
        if self._realtime is None:
            return
        try:
            channel = self._realtime.channel(f"room:{room.id}:state")

            def on_tank(_event: str, inner: Dict[str, Any]) -> None:
                # `inner` is a NetTankUpdate from a client. Clients use
                # field-omission delta encoding: any field equal to the
                # previously-sent value is omitted to save bytes. We only
                # require the `id` field; everything else (including `p`)
                # may be missing, in which case we keep the existing
                # cached value. Clients send a full snapshot every 2s as
                # a keepalive, so the boss never goes long without seeing
                # a fresh `p`.
                try:
                    anon_id = inner.get("id")
                    if not isinstance(anon_id, str):
                        return
                    p = room.players.get(anon_id)
                    if p is None:
                        # Stub the player so the boss can target it now,
                        # even before the next REST sync of game_players.
                        p = Player(anon_id=anon_id)
                        room.players[anon_id] = p
                    pos = inner.get("p")
                    if isinstance(pos, list) and len(pos) >= 3:
                        p.last_x = float(pos[0])
                        p.last_z = float(pos[2])
                    # Always refresh the heartbeat timestamp on any tank
                    # broadcast — even a delta with no `p` proves the
                    # client is still alive and shouldn't go stale.
                    p.last_heartbeat_at = time.time()
                    p.last_seen_at = p.last_heartbeat_at
                except Exception:
                    logger.exception("on_tank handler crashed")

            channel.on_broadcast("tank", on_tank)
            ok = await self._realtime.subscribe(channel)
            if ok:
                room.realtime_channel = channel
                logger.info("Boss subscribed to room:%s:state", room.id)
            else:
                logger.warning("Failed to subscribe (timeout) to room:%s:state", room.id)
        except Exception:
            logger.exception("Failed to subscribe to room %s state channel", room.id)

    async def _unsubscribe_room_state(self, room: Room) -> None:
        # Native client doesn't have per-channel unsubscribe; we just
        # forget the reference. The next reconnect will not re-subscribe
        # because we set channel to None and the room is already removed
        # from `_rooms` by the time this is called.
        room.realtime_channel = None

    # -------- lifecycle --------

    async def start(self) -> None:
        if self._task and not self._task.done():
            logger.warning("BossLoop.start() called while already running")
            return
        self._load_supabase_env()
        self._stop_event = asyncio.Event()
        self._started_at = time.time()
        self._tick_count = 0
        self._last_room_check_at = 0.0
        self._rooms.clear()
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=5.0)
        if not self.supabase_url or not self.supabase_key:
            logger.warning("BossLoop starting without Supabase config — broadcasts disabled")
        else:
            logger.info("BossLoop Supabase target: %s", self.supabase_url)
        # Connect the realtime websocket so boss AI can read tank positions
        # from the same broadcast stream clients use.
        await self._ensure_realtime()
        self._task = asyncio.create_task(self._run(), name="boss-loop")
        logger.info("BossLoop started (multi-room, tick=%dHz, broadcast=%dHz)",
                    TICK_HZ, BROADCAST_HZ)

    async def stop(self) -> None:
        if not self._task:
            return
        if self._stop_event:
            self._stop_event.set()
        try:
            await asyncio.wait_for(self._task, timeout=2.0)
        except asyncio.TimeoutError:
            self._task.cancel()
        self._task = None
        self._stop_event = None
        # Tear down all per-room realtime channels and close the websocket.
        for room in self._rooms.values():
            await self._unsubscribe_room_state(room)
        if self._realtime is not None:
            try:
                await self._realtime.stop()
            except Exception:
                pass
            self._realtime = None
        if self._http is not None:
            try:
                await self._http.aclose()
            except Exception:
                pass
            self._http = None
        logger.info("BossLoop stopped")

    # -------- main loop --------

    async def _run(self) -> None:
        assert self._stop_event is not None
        try:
            while not self._stop_event.is_set():
                tick_start = time.perf_counter()
                await self._tick()
                self._tick_count += 1
                elapsed = time.perf_counter() - tick_start
                await asyncio.sleep(max(0.0, TICK_INTERVAL - elapsed))
        except asyncio.CancelledError:
            logger.info("BossLoop cancelled")
            raise
        except Exception:
            logger.exception("BossLoop crashed; loop will exit")
            raise

    async def _tick(self) -> None:
        now = time.time()

        if now - self._last_room_check_at >= ROOM_WATCH_INTERVAL:
            self._last_room_check_at = now
            await self._refresh_active_rooms()

        broadcast_messages: List[dict] = []

        for room_id in list(self._rooms.keys()):
            room = self._rooms.get(room_id)
            if room is None:
                continue
            self._tick_room(room, now)

            if (
                room.player_count > 0
                and now - room.last_broadcast_at >= BROADCAST_INTERVAL
            ):
                room.last_broadcast_at = now
                msg = self._build_boss_broadcast(room)
                if msg is not None:
                    broadcast_messages.append(msg)
                # Drain pending shoot events into the batch.
                while room.pending_shoots:
                    broadcast_messages.append(room.pending_shoots.pop(0))

        # Drop empty rooms after idle grace
        stale = [
            rid for rid, r in self._rooms.items()
            if r.player_count == 0 and now - r.last_seen_players_at > ROOM_IDLE_AFTER_SEC
        ]
        for rid in stale:
            logger.info("Dropping idle room %s", rid)
            del self._rooms[rid]

        if broadcast_messages:
            await self._broadcast_batch(broadcast_messages)

    def _reset_round_stats(self, room: Room) -> None:
        for p in room.players.values():
            p.kills = 0
            p.deaths = 0
            p.damage_dealt = 0
            p.hp = p.max_hp
            p.alive = True
            p.died_at = None

    def _tick_deathmatch(self, room: Room, now: float) -> None:
        if room.dm_phase == "playing" or now < room.dm_phase_until:
            return
        if room.dm_phase == "round_end":
            room.dm_round += 1
        else:  # match_end: start a fresh match with the same settings
            room.dm_round = 1
            room.dm_round_wins.clear()
            room.dm_match_winner = None
        room.dm_phase = "playing"
        room.dm_round_winner = None
        room.pickups.clear()
        self._reset_round_stats(room)
        logger.info("Deathmatch room %s: round %d starts", room.id, room.dm_round)

    def _end_deathmatch_round(self, room: Room, winner_id: str, now: float) -> None:
        room.dm_round_wins[winner_id] = room.dm_round_wins.get(winner_id, 0) + 1
        room.dm_round_winner = winner_id
        wins = room.dm_round_wins[winner_id]
        # Best of N: over once someone can't be caught, or all rounds played.
        if wins * 2 > room.rounds or room.dm_round >= room.rounds:
            present = [pid for pid in room.players if pid in room.dm_round_wins]
            # Most round wins; a tie goes to whoever won the last round.
            room.dm_match_winner = max(
                present or [winner_id],
                key=lambda pid: (room.dm_round_wins.get(pid, 0), pid == winner_id),
            )
            room.dm_phase = "match_end"
            room.dm_phase_until = now + DM_MATCH_END_SEC
        else:
            room.dm_phase = "round_end"
            room.dm_phase_until = now + DM_ROUND_END_SEC
        logger.info("Deathmatch room %s: round %d won by %s", room.id, room.dm_round, winner_id)

    def _tick_room(self, room: Room, now: float) -> None:
        if room.is_deathmatch:
            self._tick_deathmatch(room, now)

        # Boss death/restart
        if not room.state.alive:
            if room.state.died_at and now - room.state.died_at >= MATCH_END_LINGER_SEC:
                logger.info("Match cooldown done; resetting room %s", room.id)
                room.state.reset()
                room.pickups.clear()
                # Reset per-match player counters so the next round starts clean.
                for p in room.players.values():
                    p.kills = 0
                    p.deaths = 0
                    p.damage_dealt = 0
                    p.hp = p.max_hp
                    p.alive = True
                    p.died_at = None

        # Player respawn
        for p in room.players.values():
            if not p.alive and p.died_at and now - p.died_at >= PLAYER_RESPAWN_SEC:
                p.alive = True
                p.hp = p.max_hp
                p.died_at = None

        # dt for movement integration. First tick has dt=0 so the boss
        # doesn't lurch when the room is created.
        dt = now - room.last_tick_at if room.last_tick_at > 0 else 0.0
        room.last_tick_at = now
        # Cap dt to avoid teleport jumps if a tick was delayed (e.g., backend
        # was momentarily blocked).
        if dt > 0.25:
            dt = 0.25

        # Boss AI — straight port of the working EnemyTank.tsx logic from
        # app/components/three/EnemyTank.tsx (the original single-player
        # AI). Stages: face target → check facing → advance/retreat →
        # fire shells + MG when aim is locked AND in line of sight.
        if room.state.alive and room.player_count > 0 and not room.is_deathmatch:
            target = self._pick_boss_target(room, now)
            if target is not None:
                # 1. FACE PLAYER. The original computes the target rotation
                # from the normalized direction vector and adds π/2 to align
                # with the tank's actual front. We do the same here so the
                # boss's "forward" matches the rendered barrel direction.
                ex, ez = room.state.x, room.state.z
                px, pz = target.last_x, target.last_z
                dx = px - ex
                dz = pz - ez
                dist = math.sqrt(dx * dx + dz * dz)
                if dist > 0.001:
                    # Normalized direction vector (matches original code).
                    nx = dx / dist
                    nz = dz / dist
                    # Original formula: atan2(-direction.x, -direction.z) + π/2
                    target_rotation = math.atan2(-nx, -nz) + math.pi / 2

                    # Shortest-path delta into (-π, π].
                    rot_diff = target_rotation - room.state.rotation
                    if rot_diff > math.pi:
                        rot_diff -= 2 * math.pi
                    if rot_diff < -math.pi:
                        rot_diff += 2 * math.pi

                    # Apply turn rate cap. Original uses 0.08 rad per frame
                    # at ~60Hz; BOSS_TURN_RATE = 4.8 rad/sec gives the same
                    # angular velocity in continuous time.
                    max_step_rot = BOSS_TURN_RATE * dt
                    if abs(rot_diff) > max_step_rot:
                        applied = max_step_rot if rot_diff > 0 else -max_step_rot
                    else:
                        applied = rot_diff
                    room.state.rotation += applied

                    facing_player = abs(rot_diff) < BOSS_FACING_THRESHOLD

                    # 2. MOVEMENT. Only move when the boss is roughly facing
                    # the target. Inside BOSS_RETREAT_DIST, back up. Outside
                    # BOSS_ADVANCE_DIST, drive forward. In between, hold.
                    if facing_player:
                        near_boundary = (
                            abs(ex) > BOSS_BOUNDARY or abs(ez) > BOSS_BOUNDARY
                        )
                        should_move = False
                        move_direction = 1
                        if near_boundary:
                            should_move = True
                            move_direction = -1
                        elif dist > BOSS_ADVANCE_DIST:
                            should_move = True
                            move_direction = 1
                        elif dist < BOSS_RETREAT_DIST:
                            should_move = True
                            move_direction = -1

                        if should_move:
                            # Forward direction matches the original:
                            #   newX += cos(rot) * speed
                            #   newZ -= sin(rot) * speed
                            new_rot = room.state.rotation
                            step = BOSS_MOVE_SPEED * dt * move_direction
                            new_x = ex + math.cos(new_rot) * step
                            new_z = ez - math.sin(new_rot) * step
                            # Clamp to BOSS_BOUNDARY (matches original ±45).
                            new_x = max(-BOSS_BOUNDARY, min(BOSS_BOUNDARY, new_x))
                            new_z = max(-BOSS_BOUNDARY, min(BOSS_BOUNDARY, new_z))
                            room.state.x = new_x
                            room.state.z = new_z

                    # 3. AIM + LINE OF SIGHT for shooting. Original uses
                    # `Math.abs(rotDiff) < 0.2` AND distance ≤ 25.
                    aim_accuracy = abs(rot_diff) < BOSS_AIM_THRESHOLD
                    has_line_of_sight = facing_player and dist <= BOSS_LINE_OF_SIGHT

                    # 4. SHELL fire (slow cadence)
                    if (
                        aim_accuracy
                        and has_line_of_sight
                        and now - room.last_boss_shell_at >= BOSS_SHELL_COOLDOWN_SEC
                    ):
                        room.last_boss_shell_at = now
                        self._queue_boss_shoot(room, "shell", dist)

                    # 5. MG fire (single bullet per tick, damage is 10×
                    # higher on the client side instead of spamming bullets)
                    if (
                        aim_accuracy
                        and has_line_of_sight
                        and now - room.last_boss_mg_at >= BOSS_MG_COOLDOWN_SEC
                    ):
                        room.last_boss_mg_at = now
                        self._queue_boss_shoot(room, "bullet", dist)
            else:
                # Idle orbit so the boss still visually moves when nobody
                # is in range. Slower than the chase rotation.
                elapsed = now - self._started_at
                room.state.rotation = (elapsed * 0.4) % (2 * math.pi)

        # Pickups
        if (
            room.player_count > 0
            and room.state.alive
            and len(room.pickups) < PICKUP_MAX_ACTIVE
            and now - room.last_pickup_spawn_at >= PICKUP_SPAWN_INTERVAL_SEC
        ):
            if self._spawn_pickup(room):
                room.last_pickup_spawn_at = now

    # -------- boss AI --------

    def _pick_boss_target(self, room: Room, now: float) -> Optional[Player]:
        best: Optional[Player] = None
        best_d2 = float("inf")
        for p in room.players.values():
            if not p.alive:
                continue
            if now - p.last_heartbeat_at > PLAYER_STALE_SEC:
                continue
            dx = p.last_x - room.state.x
            dz = p.last_z - room.state.z
            d2 = dx * dx + dz * dz
            if d2 > BOSS_AGGRO_RANGE * BOSS_AGGRO_RANGE:
                continue
            if d2 < best_d2:
                best_d2 = d2
                best = p
        return best

    # Diagnostic counter for /health
    _shoot_queue_total: int = 0

    def _queue_boss_shoot(self, room: Room, kind: str, dist: float) -> None:
        """Spawn a projectile from the boss's actual barrel tip.

        Both the muzzle position AND the velocity use the boss's CURRENT
        rotation (not the direction-to-target). This means the shell always
        exits from the front of the rotated hull, exactly the way the
        PlayerTank does — no shells coming out of the side or back.

        The aim-ready gate in _tick_room ensures we only fire when the
        rotation is within ~25° of the target, so the shell still hits
        in practice. Players can dodge by circling faster than the
        BOSS_TURN_RATE.
        """
        if dist < 0.001:
            return

        BossLoop._shoot_queue_total += 1
        # Boss forward direction (matches PlayerTank's "forward" convention:
        # rotation y=0 → +X axis, sin flips Z.)
        rot = room.state.rotation
        fx = math.cos(rot)
        fz = -math.sin(rot)

        # Muzzle exits the barrel tip, in the boss's facing direction.
        mx = room.state.x + fx * BOSS_MUZZLE_FORWARD
        mz = room.state.z + fz * BOSS_MUZZLE_FORWARD
        my = 1.1  # matches the rendered gun height in BossTank.tsx

        speed = BOSS_SHELL_SPEED if kind == "shell" else BOSS_MG_SPEED

        # Velocity is along the forward vector. MG bullets get a small
        # cone of inaccuracy so they aren't pixel-perfect at long range.
        vx = fx
        vz = fz
        if kind == "bullet":
            jitter = (random.random() - 0.5) * 0.08
            cj = math.cos(jitter)
            sj = math.sin(jitter)
            vx, vz = vx * cj - vz * sj, vx * sj + vz * cj

        vx *= speed
        vz *= speed

        room.pending_shoots.append({
            "topic": f"room:{room.id}:state",
            "event": "shoot",
            "payload": {
                "t": "shoot",
                "id": "boss",
                "kind": kind,
                "p": [round(mx, 2), round(my, 2), round(mz, 2)],
                "v": [round(vx, 3), 0.0, round(vz, 3)],
            },
            "private": False,
        })

    # -------- pickups --------

    def _spawn_pickup(self, room: Room) -> Optional[Pickup]:
        for _ in range(20):
            x = random.uniform(-PICKUP_SPAWN_RADIUS, PICKUP_SPAWN_RADIUS)
            z = random.uniform(-PICKUP_SPAWN_RADIUS, PICKUP_SPAWN_RADIUS)

            dx = x - room.state.x
            dz = z - room.state.z
            if (dx * dx + dz * dz) < PICKUP_MIN_DISTANCE * PICKUP_MIN_DISTANCE:
                continue

            too_close = False
            for p in room.pickups.values():
                ddx = x - p.x
                ddz = z - p.z
                if (ddx * ddx + ddz * ddz) < PICKUP_MIN_DISTANCE * PICKUP_MIN_DISTANCE:
                    too_close = True
                    break
            if too_close:
                continue

            pickup = Pickup(id=uuid.uuid4().hex[:8], x=x, z=z)
            room.pickups[pickup.id] = pickup
            return pickup
        return None

    def take_pickup(self, room_id: str, pickup_id: str, anon_id: str = "") -> dict:
        room = self._rooms.get(room_id)
        if not room:
            return {"ok": False, "heal": 0, "remaining": 0, "error": "unknown_room"}
        if pickup_id in room.pickups:
            del room.pickups[pickup_id]
            # Heal the taker server-authoritatively if we know them.
            p = room.players.get(anon_id)
            if p and p.alive:
                p.hp = min(p.max_hp, p.hp + PICKUP_HEAL_AMOUNT)
            return {
                "ok": True,
                "heal": PICKUP_HEAL_AMOUNT,
                "remaining": len(room.pickups),
            }
        return {"ok": False, "heal": 0, "remaining": len(room.pickups)}

    # -------- supabase REST --------

    async def _refresh_active_rooms(self) -> None:
        if not self.supabase_url or not self.supabase_key or self._http is None:
            return
        try:
            headers = {
                "apikey": self.supabase_key,
                "Authorization": f"Bearer {self.supabase_key}",
            }

            room_resp = await self._http.get(
                f"{self.supabase_url}/rest/v1/game_rooms",
                params={
                    "select": "id,mode,kill_target,rounds",
                    "status": f"in.({ROOM_STATUSES})",
                    "order": "created_at.asc",
                },
                headers=headers,
            )
            if room_resp.status_code != 200:
                return
            room_rows = room_resp.json() or []
            active_room_ids = {r["id"] for r in room_rows}
            settings_by_room = {r["id"]: r for r in room_rows}

            # Bulk player fetch
            rows_by_room: Dict[str, List[dict]] = {}
            if active_room_ids:
                in_filter = ",".join(active_room_ids)
                player_resp = await self._http.get(
                    f"{self.supabase_url}/rest/v1/game_players",
                    params={
                        "select": "anon_id,room_id,name,tank_model",
                        "room_id": f"in.({in_filter})",
                    },
                    headers=headers,
                )
                if player_resp.status_code == 200:
                    for row in player_resp.json() or []:
                        rid = row.get("room_id")
                        if rid:
                            rows_by_room.setdefault(rid, []).append(row)

            now = time.time()
            for rid in active_room_ids:
                rows = rows_by_room.get(rid, [])
                if not rows:
                    # Room exists in DB but has no players — keep existing
                    # server state if we had one (but drop players).
                    room = self._rooms.get(rid)
                    if room:
                        room.players.clear()
                    continue

                room = self._rooms.get(rid)
                if room is None:
                    room = Room(id=rid)
                    cfg = settings_by_room.get(rid) or {}
                    room.mode = "deathmatch" if cfg.get("mode") == "deathmatch" else "boss"
                    room.kill_target = max(1, min(50, int(cfg.get("kill_target") or 10)))
                    room.rounds = max(1, min(9, int(cfg.get("rounds") or 1)))
                    self._rooms[rid] = room
                    logger.info("New room tracked: %s (%s)", rid, room.mode)
                    # Subscribe to this room's state channel so we receive
                    # tank position broadcasts for boss AI targeting.
                    await self._subscribe_room_state(room)
                elif room.realtime_channel is None:
                    # Existing room missing a subscription (e.g., websocket
                    # was reconnecting). Try again now.
                    await self._subscribe_room_state(room)

                # Sync player roster. New DB rows → new Player entries.
                # Existing Players keep their live state (HP, kills, etc.).
                db_ids = {row["anon_id"] for row in rows if row.get("anon_id")}
                for anon_id in db_ids:
                    if anon_id not in room.players:
                        room.players[anon_id] = Player(anon_id=anon_id)
                # Remove players that vanished from the DB.
                for anon_id in list(room.players.keys()):
                    if anon_id not in db_ids:
                        del room.players[anon_id]

                room.last_seen_players_at = now

            await self._purge_ghost_players(headers, now)

            # Drop knowledge of rooms no longer in DB. Also tear down their
            # realtime subscriptions so the websocket isn't carrying dead
            # channels forever.
            for rid in list(self._rooms.keys()):
                if rid not in active_room_ids:
                    await self._unsubscribe_room_state(self._rooms[rid])
                    del self._rooms[rid]

        except Exception:
            logger.exception("Failed to refresh active rooms")

    async def _purge_ghost_players(self, headers: Dict[str, str], now: float) -> None:
        """Delete game_players rows for players silent > GHOST_AFTER_SEC."""
        if self._http is None:
            return
        for room in list(self._rooms.values()):
            ghosts = [
                anon_id
                for anon_id, p in room.players.items()
                if now - p.last_seen_at > GHOST_AFTER_SEC
            ]
            if not ghosts:
                continue
            try:
                resp = await self._http.delete(
                    f"{self.supabase_url}/rest/v1/game_players",
                    params={
                        "room_id": f"eq.{room.id}",
                        "anon_id": f"in.({','.join(ghosts)})",
                    },
                    headers=headers,
                )
                if resp.status_code >= 300:
                    logger.warning(
                        "Ghost purge failed for room %s: HTTP %s %s",
                        room.id, resp.status_code, resp.text[:200],
                    )
                    continue
            except Exception:
                logger.exception("Ghost purge request failed for room %s", room.id)
                continue
            for anon_id in ghosts:
                room.players.pop(anon_id, None)
            logger.info("Purged %d ghost player(s) from room %s", len(ghosts), room.id)

    def _build_boss_broadcast(self, room: Room) -> Optional[dict]:
        """Build the next boss broadcast for a room, or return None if it
        would be byte-identical to the last one we sent (and we've sent
        one recently enough that the client doesn't need a refresh).

        This optimization saves bandwidth on idle rooms — when no players
        are nearby and the boss isn't rotating, ~95% of consecutive 5Hz
        broadcasts are identical (same hp/p/r/pickups/players).

        We force a fresh send every 2 seconds even if nothing changed,
        so clients that just joined or briefly disconnected get a state
        snapshot without waiting for the next change.
        """
        payload = room.state.to_wire()
        payload["pickups"] = [p.to_wire() for p in room.pickups.values()]
        payload["players"] = [p.to_wire() for p in room.players.values()]
        if room.is_deathmatch:
            payload["mode"] = "deathmatch"
            left = 0
            if room.dm_phase != "playing":
                left = max(0, math.ceil(room.dm_phase_until - time.time()))
            payload["dm"] = {
                "target": room.kill_target,
                "rounds": room.rounds,
                "round": room.dm_round,
                "wins": dict(room.dm_round_wins),
                "phase": room.dm_phase,
                "left": left,
                "roundWinner": room.dm_round_winner,
                "matchWinner": room.dm_match_winner,
            }
        # Drain any pending kill events into this broadcast. Kill events
        # are transient AND change the hash, so they always force a send.
        has_kills = bool(room.pending_kills)
        if has_kills:
            payload["kills"] = room.pending_kills[:]
            room.pending_kills.clear()

        # Cheap content fingerprint. Same payload → same hash → skip.
        try:
            digest = hash(json.dumps(payload, sort_keys=True, separators=(",", ":")))
        except Exception:
            digest = 0  # serialization failure: send anyway

        now = time.time()
        unchanged = digest == room.last_broadcast_hash and not has_kills
        recent_send = now - room.last_broadcast_sent_at < 2.0
        if unchanged and recent_send:
            return None

        room.last_broadcast_hash = digest
        room.last_broadcast_sent_at = now
        # Send time (unix ms) so clients can place the boss on our timeline
        # instead of its jittery arrival time. Added after hashing so it
        # doesn't defeat the unchanged-payload skip above.
        payload["st"] = int(now * 1000)
        return {
            "topic": f"room:{room.id}:state",
            "event": "boss",
            "payload": payload,
            "private": False,
        }

    async def _broadcast_batch(self, messages: List[dict]) -> None:
        """Publish a batch of broadcasts.

        Optimized path: send each message over the existing realtime
        websocket via the per-room channel we already subscribed to. This
        costs ~0 backend egress (the socket is long-lived) compared to
        the REST API which spends ~1KB per message in HTTP headers + body.

        Falls back to the REST broadcast API for any message whose room
        channel isn't joined yet (e.g., the first ~1s after a new room is
        tracked, before the join handshake completes).
        """
        if not messages:
            return

        rest_pending: List[dict] = []

        for msg in messages:
            topic = msg.get("topic")
            event = msg.get("event")
            payload = msg.get("payload")
            if not isinstance(topic, str) or not isinstance(event, str) or not isinstance(payload, dict):
                continue

            # Try the websocket first. The room must already be tracked AND
            # have a joined realtime channel.
            sent_via_ws = False
            # topic is "room:{id}:state" — match it back to a known Room.
            # Each Room.realtime_channel.topic is "realtime:room:{id}:state".
            target_topic = f"realtime:{topic}"
            for room in self._rooms.values():
                ch = room.realtime_channel
                if ch is None or ch.topic != target_topic:
                    continue
                if await ch.send_broadcast(event, payload):
                    sent_via_ws = True
                break

            if not sent_via_ws:
                rest_pending.append(msg)

        # Anything we couldn't send via ws goes through REST as a fallback.
        if rest_pending and self._http is not None:
            try:
                resp = await self._http.post(
                    f"{self.supabase_url}/realtime/v1/api/broadcast",
                    headers={
                        "apikey": self.supabase_key,
                        "Authorization": f"Bearer {self.supabase_key}",
                        "Content-Type": "application/json",
                    },
                    json={"messages": rest_pending},
                )
                if resp.status_code >= 400:
                    logger.warning("Broadcast REST fallback failed: %s %s",
                                   resp.status_code, resp.text[:200])
            except Exception:
                logger.exception("Broadcast REST fallback failed")

    # -------- external API --------

    def apply_damage(self, room_id: str, amount: int, from_id: str = "") -> dict:
        room = self._rooms.get(room_id)
        if not room:
            return {"hp": 0, "max": 0, "alive": False, "error": "unknown_room"}
        if room.state.alive and amount > 0 and not room.is_deathmatch:
            room.state.hp = max(0, room.state.hp - amount)
            # Credit damage to shooter
            p = room.players.get(from_id)
            if p:
                p.damage_dealt += amount
            if room.state.hp == 0:
                room.state.alive = False
                room.state.died_at = time.time()
                logger.info("Boss in room %s killed by %s", room.id, from_id or "unknown")
        return {
            "hp": room.state.hp,
            "max": room.state.max_hp,
            "alive": room.state.alive,
        }

    def apply_player_damage(
        self,
        room_id: str,
        from_id: str,
        to_id: str,
        amount: int,
        weapon: str = "shell",
    ) -> dict:
        """Apply inter-player damage. Returns the victim's new state + whether
        this hit was the killing blow."""
        room = self._rooms.get(room_id)
        if not room:
            return {"ok": False, "error": "unknown_room"}
        victim = room.players.get(to_id)
        if not victim:
            return {"ok": False, "error": "unknown_victim"}
        # Deathmatch: no boss, no damage between rounds, attacker must be alive.
        if room.is_deathmatch:
            attacker = room.players.get(from_id)
            if (
                room.dm_phase != "playing"
                or from_id == "boss"
                or from_id == to_id
                or attacker is None
                or not attacker.alive
            ):
                return {"ok": True, "hp": victim.hp, "alive": victim.alive, "killed": False}
        if not victim.alive or amount <= 0:
            return {
                "ok": True,
                "hp": victim.hp,
                "alive": victim.alive,
                "killed": False,
            }

        victim.hp = max(0, victim.hp - amount)

        # Credit damage to attacker (except boss)
        if from_id and from_id != "boss":
            attacker = room.players.get(from_id)
            if attacker:
                attacker.damage_dealt += amount

        killed = False
        if victim.hp == 0:
            victim.alive = False
            victim.died_at = time.time()
            victim.deaths += 1
            killed = True
            if from_id and from_id != "boss":
                killer = room.players.get(from_id)
                if killer and from_id != to_id:
                    killer.kills += 1
                    if room.is_deathmatch and killer.kills >= room.kill_target:
                        self._end_deathmatch_round(room, from_id, time.time())
            room.pending_kills.append({
                "killer": from_id or "boss",
                "victim": to_id,
                "weapon": weapon,
                "ts": int(time.time() * 1000),
            })
            logger.info("Player %s killed by %s in room %s", to_id, from_id or "boss", room.id)

        return {
            "ok": True,
            "hp": victim.hp,
            "alive": victim.alive,
            "killed": killed,
        }

    def player_heartbeat(
        self, room_id: str, anon_id: str, x: float, z: float, idle: bool = False
    ) -> dict:
        """Cache the player's latest world position + timestamp so the boss
        AI can target them. Called 1Hz from each playing client, and every
        10s with idle=True from clients still sitting in the lobby (that
        only proves they're alive; it doesn't make them a target)."""
        room = self._rooms.get(room_id)
        if not room:
            return {"ok": False, "error": "unknown_room"}
        p = room.players.get(anon_id)
        if not p:
            p = Player(anon_id=anon_id)
            room.players[anon_id] = p
        now = time.time()
        p.last_seen_at = now
        if not idle:
            p.last_x = float(x)
            p.last_z = float(z)
            p.last_heartbeat_at = now
        return {"ok": True, "hp": p.hp, "alive": p.alive}

    def status(self) -> dict:
        uptime = time.time() - self._started_at if self._started_at else 0.0
        now = time.time()
        rt = self._realtime
        rt_connected = rt is not None and rt._ws is not None  # type: ignore[attr-defined]
        rt_frames = rt.frames_received_total if rt is not None else 0
        rt_broadcasts = rt.broadcasts_received_total if rt is not None else 0
        rt_last_topic = rt.last_broadcast_topic if rt is not None else ""
        rt_last_event = rt.last_broadcast_event if rt is not None else ""
        rt_by_event = dict(rt.broadcasts_by_event) if rt is not None else {}
        return {
            "running": bool(self._task and not self._task.done()),
            "uptime_sec": round(uptime, 2),
            "tick_count": self._tick_count,
            "broadcasts_enabled": bool(self.supabase_url and self.supabase_key),
            "realtime_connected": rt_connected,
            "realtime_frames_received": rt_frames,
            "realtime_broadcasts_received": rt_broadcasts,
            "realtime_last_topic": rt_last_topic,
            "realtime_last_event": rt_last_event,
            "realtime_by_event": rt_by_event,
            "shoot_queue_total": BossLoop._shoot_queue_total,
            "room_count": len(self._rooms),
            "rooms": [
                {
                    "id": r.id,
                    "mode": r.mode,
                    "players": r.player_count,
                    "alive_players": sum(1 for p in r.players.values() if p.alive),
                    "boss": r.state.to_dict(),
                    "pickups": len(r.pickups),
                    # Realtime channel state for debugging boss-targeting:
                    # is the channel object present? has it received a join
                    # confirmation? how many players have a fresh tank
                    # broadcast within the staleness window?
                    "channel_present": r.realtime_channel is not None,
                    "channel_joined": (
                        r.realtime_channel is not None
                        and r.realtime_channel._joined  # type: ignore[attr-defined]
                    ),
                    "fresh_players": sum(
                        1 for p in r.players.values()
                        if p.last_heartbeat_at > 0 and now - p.last_heartbeat_at < PLAYER_STALE_SEC
                    ),
                    "max_player_seen_age": round(
                        max(
                            (now - p.last_heartbeat_at for p in r.players.values() if p.last_heartbeat_at > 0),
                            default=-1,
                        ),
                        2,
                    ),
                }
                for r in self._rooms.values()
            ],
        }


boss_loop = BossLoop()
