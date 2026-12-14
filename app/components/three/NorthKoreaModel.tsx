'use client';

import { useFrame } from "@react-three/fiber";
import React, { useCallback, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/Addons.js";
import EnemyTank from "./EnemyTank";
import PlayerTank from "./PlayerTank";
import BossTank, {
  BOSS_HALF_X,
  BOSS_HALF_Z,
  worldToBossLocal,
  bossLocalToWorld,
} from "./BossTank";
import { FLAG_FALLBACK_COLOR, FLAG_TEXTURE_URL } from "./flagTexture";
import { useLazyTexture } from "./useLazyTexture";
import RemoteTank from "./RemoteTank";
import { traceLocal } from "../../lib/multiplayer/netDebug";
import HealthPickup from "./HealthPickup";
import type { NetBoss, NetPickup, NetPlayer, NetProjectile, NetTankUpdate, TankId } from "../../lib/multiplayer/types";
import {
  sampleRemoteTank,
  type RemoteTankBuffer,
} from "../../lib/multiplayer/useStateChannel";

/** Mirrors the projectile kinds used by PlayerTank/EnemyTank. */
type ProjectileOwner = "player" | "enemy" | "remote";

interface NorthKoreaModelProps {
  isActive?: boolean;
  onPositionsUpdate?: (
    playerPos: THREE.Vector3,
    enemyPos: THREE.Vector3
  ) => void;
  onHealthUpdate?: (playerHealth: number, enemyHealth: number) => void;
  onGameOver?: (winner: "player" | "enemy") => void;
  onCountdown?: (show: boolean, value: number) => void;
  onCrash?: () => void;
  onExplosion?: () => void;
  onSkid?: () => void;
  /**
   * When true, the local AI EnemyTank is hidden and replaced with RemoteBoss
   * driven by the `remoteBoss` prop (filled by backend broadcasts).
   * Default: false → existing single-player path is unchanged.
   */
  multiplayerMode?: boolean;
  remoteBoss?: NetBoss | null;
  /**
   * Live snapshot map of other players' tanks for interpolated rendering.
   * The ref pattern keeps us off the React render path at 60Hz.
   */
  remoteTanksRef?: { current: Map<string, RemoteTankBuffer> };
  /** Server roster by anonId (alive/hp) — used to draw dead players as wrecks. */
  remotePlayersRef?: { current: Map<string, NetPlayer> };
  /**
   * Local player identity, used to (a) tag outgoing tank broadcasts and
   * (b) annotate damage events with the attacker.
   */
  selfAnonId?: string;
  selfTankId?: TankId;
  /** Throttled tank state broadcaster from useStateChannel. */
  sendTank?: (update: Omit<NetTankUpdate, "t">) => void;
  /** Un-throttled projectile broadcaster (every shell/bullet is announced). */
  sendProjectile?: (projectile: Omit<NetProjectile, "t">) => void;
  /**
   * Queue of projectiles received from other players. NorthKoreaModel
   * drains it each frame and spawns them into the local scene as
   * owner="remote" (render-only, no damage reporting).
   */
  incomingProjectilesRef?: { current: NetProjectile[] };
  /**
   * Called when a player projectile hits the boss in multiplayer mode.
   * Parent should POST to /api/boss/damage. Boss HP is server-authoritative.
   */
  onBossHit?: (amount: number) => void;
  /** Active health pickups on the map (broadcast from backend). */
  pickups?: NetPickup[];
  /**
   * Called when the local player's tank enters the pickup radius. Parent
   * POSTs to /api/boss/pickup/take and applies +heal HP if the backend
   * returns ok=true (first wins). NorthKoreaModel guards against double-
   * firing for the same pickup id locally.
   */
  onPickupTake?: (pickupId: string) => void;
  /**
   * Ref-based heal queue. Parent mutates `current` (e.g., += 25) when the
   * backend confirms a pickup. NorthKoreaModel drains it inside useFrame
   * and applies the heal to playerHealth, capped at 100. Ref instead of
   * prop because we don't want re-renders for heal events.
   */
  pendingHealRef?: { current: number };
  /**
   * Called when a local projectile hits a remote player. Parent POSTs to
   * /api/player/damage; the backend arbitrates and the broadcast updates
   * everyone's view of the victim's HP.
   */
  onPlayerDamage?: (toAnonId: string, amount: number, weapon: "shell" | "bullet") => void;
  /**
   * Called when an incoming projectile (from a remote player OR the boss)
   * hits the local player. Parent POSTs /api/player/damage with
   * from_id=<shooter or "boss"> and to_id=<self>.
   */
  onIncomingHit?: (fromId: string, amount: number, weapon: "shell" | "bullet") => void;
  /**
   * Live server-authoritative snapshot of the local player's state (HP,
   * alive, kills, deaths). NorthKoreaModel reconciles its local HP state
   * to this on every change — lets us show optimistic hits locally then
   * correct to the server truth on the next broadcast (5Hz).
   */
  serverSelfState?: {
    hp: number;
    alive: boolean;
  } | null;
  /**
   * Deathmatch: respawn at a random spot each time instead of the fixed
   * spot next to the boss, so nobody can camp a player's respawn point.
   */
  randomRespawn?: boolean;
}

const NorthKoreaModel: React.FC<NorthKoreaModelProps> = ({
  isActive = false,
  onPositionsUpdate,
  onHealthUpdate,
  onGameOver,
  onCountdown,
  onCrash,
  onExplosion,
  onSkid,
  multiplayerMode = false,
  remoteBoss = null,
  remoteTanksRef,
  remotePlayersRef,
  selfAnonId = "",
  selfTankId = "dprk",
  sendTank,
  sendProjectile,
  incomingProjectilesRef,
  onBossHit,
  pickups = [],
  onPickupTake,
  pendingHealRef,
  onPlayerDamage,
  onIncomingHit,
  serverSelfState = null,
  randomRespawn = false,
}) => {
  // Track which pickup ids we've already requested to avoid hammering the
  // backend during the ~200ms it takes the broadcast to remove a taken pickup.
  const claimedPickupsRef = useRef<Set<string>>(new Set());
  // Latest boss broadcast, mirrored to a ref so handlePlayerPositionChange
  // can read it without re-creating its closure on every broadcast.
  const remoteBossRef = useRef<NetBoss | null>(remoteBoss);
  React.useEffect(() => {
    remoteBossRef.current = remoteBoss;
  }, [remoteBoss]);
  // Accumulator for sub-integer boss damage. Machine-gun hits are worth
  // 0.01 each; we only POST /boss/damage when the accumulator hits an
  // integer, so the backend (which stores HP as int) doesn't round to 0.
  const bossDamageAccumulatorRef = useRef<number>(0);
  // Iterate the live remote-tank map directly in the JSX (see render below).
  // The parent re-renders ~60Hz from setAnimationTime anyway, so the list
  // picks up joiners within one frame. RemoteTank is wrapped in React.memo
  // and only re-renders when ITS specific buffer reference changes (~10Hz
  // per remote player, when a new tank update lands).
  // Ground texture loads in the background; the scene draws right away
  // with a plain flag-red ground instead of waiting for it.
  const flagTexture = useLazyTexture(FLAG_TEXTURE_URL);
  const playerTankRef = useRef<THREE.Group>(null);
  const enemyTankRef = useRef<THREE.Group>(null);
  const [projectiles, setProjectiles] = useState<
    Array<{
      id: number;
      position: THREE.Vector3;
      velocity: THREE.Vector3;
      type: "shell" | "bullet";
      life: number;
      rotation: number;
      owner: ProjectileOwner;
      /**
       * Wire-level source id for multiplayer projectiles. Either the
       * shooter's anonId (for player-fired remote shells) or the literal
       * string "boss" (for backend boss-fired shells). Used to route
       * damage reports to the correct from_id on hit.
       */
      sourceId?: string;
    }>
  >([]);
  const projectileId = useRef(0);

  // Spawn staggering: place each player on a ring of radius 14 around the
  // origin, picked deterministically from their anonId. Prevents multiple
  // players from spawning on top of each other and starting each other's
  // camera views inside overlapping geometry.
  const spawnInfo = useMemo(() => {
    const bossX = 25;
    if (!selfAnonId) {
      return { position: new THREE.Vector3(0, -0.05, 0), rotation: 0 };
    }
    // Deterministic hash → angle around origin
    let hash = 0;
    for (let i = 0; i < selfAnonId.length; i++) {
      hash = ((hash << 5) - hash + selfAnonId.charCodeAt(i)) | 0;
    }
    const angle = ((hash >>> 0) % 3600) / 3600 * Math.PI * 2;
    const radius = 14;
    const sx = Math.cos(angle) * radius;
    const sz = Math.sin(angle) * radius;
    // Face the boss (located at x=25, z=0). Forward = (cos r, 0, -sin r).
    const dirX = bossX - sx;
    const dirZ = 0 - sz;
    const rotation = Math.atan2(-dirZ, dirX);
    return {
      position: new THREE.Vector3(sx, -0.05, sz),
      rotation,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selfAnonId]);

  const [playerPosition, setPlayerPosition] = useState(() => spawnInfo.position.clone());
  const [playerRotation, setPlayerRotation] = useState(() => spawnInfo.rotation);
  // One-shot flag so we snap the camera to the spawn on first active frame.
  const cameraInitializedRef = useRef(false);
  const [enemyPosition, setEnemyPosition] = useState(
    new THREE.Vector3(25, -0.05, 0)
  );
  const [enemyRotation, setEnemyRotation] = useState(0);
  const [isPlayerMoving, setIsPlayerMoving] = useState(false);
  const [isRearView, setIsRearView] = useState(false);
  const [playerHealth, setPlayerHealth] = useState(100);
  const [enemyHealth, setEnemyHealth] = useState(1000);
  const [playerDestroyed, setPlayerDestroyed] = useState(false);
  const [enemyDestroyed, setEnemyDestroyed] = useState(false);
  const [animationTime, setAnimationTime] = useState(0);
  const [gameStartTime, setGameStartTime] = useState<number | null>(null);
  // Throttle parent callbacks: 60Hz state updates in NorthKorea.tsx caused
  // a re-render storm (lobby/HUD/scoreboard JSX) — 10Hz is plenty for the
  // minimap and HUD bars.
  const lastParentCallbackAtRef = useRef<number>(0);
  const [showCountdown, setShowCountdown] = useState(false);
  const [countdownValue, setCountdownValue] = useState(4);

  // Initialize game start time when active
  React.useEffect(() => {
    if (isActive && !gameStartTime && !playerDestroyed && !enemyDestroyed) {
      setGameStartTime(Date.now());
      // The "battle starts in" countdown is for the offline AI match only.
      // Online, the backend runs the boss continuously: a local countdown
      // there popped up on join and again on top of the victory screen
      // (isActive toggles off/on around it), while the boss kept shooting.
      setShowCountdown(!multiplayerMode);
      setCountdownValue(4);
    } else if (!isActive) {
      setGameStartTime(null);
      setShowCountdown(false);
    }
  }, [isActive, gameStartTime, playerDestroyed, enemyDestroyed]);

  // Server-authoritative HP reconciliation. In multiplayer mode the backend
  // owns the player's HP; our local state is a mirror + optimistic UI.
  // On every broadcast (5Hz) we snap back to the server truth. Also
  // handles death → respawn: if serverSelfState.alive flips from false → true,
  // we revive the local tank and restore it to the spawn position.
  React.useEffect(() => {
    if (!multiplayerMode || !serverSelfState) return;
    // HP sync
    setPlayerHealth(serverSelfState.hp);
    // Respawn: server flipped us back to alive
    if (playerDestroyed && serverSelfState.alive) {
      setPlayerDestroyed(false);
      if (randomRespawn) {
        // Anywhere in the arena, facing the middle.
        const angle = Math.random() * Math.PI * 2;
        const radius = 10 + Math.random() * 28;
        const sx = Math.cos(angle) * radius;
        const sz = Math.sin(angle) * radius;
        setPlayerPosition(new THREE.Vector3(sx, -0.05, sz));
        setPlayerRotation(Math.atan2(sz, -sx));
      } else {
        setPlayerPosition(spawnInfo.position.clone());
        setPlayerRotation(spawnInfo.rotation);
      }
    }
    // Death: server says we're dead but the local view hasn't flipped yet
    if (!playerDestroyed && !serverSelfState.alive) {
      setPlayerDestroyed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayerMode, serverSelfState?.hp, serverSelfState?.alive]);

  // Boundary limits for 100x100 flag ground
  const BOUNDARY_LIMIT = 48; // Slightly less than 50 to keep tanks fully on ground

  const clampPosition = (position: THREE.Vector3, checkBoundary = false) => {
    const originalX = position.x;
    const originalZ = position.z;
    const clampedX = Math.max(-BOUNDARY_LIMIT, Math.min(BOUNDARY_LIMIT, position.x));
    const clampedZ = Math.max(-BOUNDARY_LIMIT, Math.min(BOUNDARY_LIMIT, position.z));
    
    // Check if position was clamped (hit boundary) and play crash sound
    if (checkBoundary && (originalX !== clampedX || originalZ !== clampedZ)) {
      if (onCrash) onCrash();
    }
    
    return new THREE.Vector3(
      clampedX,
      Math.max(-0.05, position.y), // Ensure tanks stay above ground plane
      clampedZ
    );
  };

  // Player-tank collision half-extents (world units).
  // PlayerTank hull is boxGeometry [5.5, 0.8, 2.8] inside group scale 0.8 →
  // world footprint 4.4 × 2.24. Half-extents 2.2 × 1.12.
  // We use the circumscribed radius = sqrt(2.2² + 1.12²) ≈ 2.47 to build
  // a conservative inflated-AABB test against the candidate tank's local
  // frame. Worst-case corner coverage at any remote tank rotation.
  const PLAYER_HALF_X = 2.2;
  const PLAYER_HALF_Z = 1.12;
  const PLAYER_CIRC_R = Math.sqrt(
    PLAYER_HALF_X * PLAYER_HALF_X + PLAYER_HALF_Z * PLAYER_HALF_Z,
  );

  /**
   * Project a candidate player position so it doesn't overlap any live
   * remote tank. Uses a conservative inflated-AABB test in the candidate
   * tank's local frame (it's rotated around playerRotation), with the
   * remote tank approximated as its bounding circle (circumscribed
   * radius). Cheap, constant-time per remote, and robust against the
   * remote's rotation.
   *
   * Remote positions come from sampleRemoteTank, the same function
   * RemoteTank draws with, so collision matches the visual.
   */
  const projectAwayFromRemoteTanks = (
    candidate: THREE.Vector3,
    selfRotationY: number,
  ): { position: THREE.Vector3; collided: boolean } => {
    if (!remoteTanksRef) return { position: candidate, collided: false };
    const tanks = remoteTanksRef.current;
    if (tanks.size === 0) return { position: candidate, collided: false };

    let x = candidate.x;
    let z = candidate.z;
    let anyCollision = false;
    const nowMs = Date.now();

    const cos = Math.cos(selfRotationY);
    const sin = Math.sin(selfRotationY);
    // Inflated half-extents: self AABB in local frame + remote bounding
    // circle, so the remote's full rotated box is always covered.
    const limitX = PLAYER_HALF_X + PLAYER_CIRC_R;
    const limitZ = PLAYER_HALF_Z + PLAYER_CIRC_R;

    for (const buffer of tanks.values()) {
      // Interpolated remote position at the same render time as RemoteTank.
      const snap = sampleRemoteTank(buffer, nowMs);
      const rx = snap.p[0];
      const rz = snap.p[2];

      // Transform remote offset into candidate tank's local frame.
      const dx = rx - x;
      const dz = rz - z;
      // Inverse of makeRotationY applied to the world offset.
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;

      if (Math.abs(lx) >= limitX || Math.abs(lz) >= limitZ) continue;

      // Penetrating. Push along shallowest axis in local frame.
      const penX = limitX - Math.abs(lx);
      const penZ = limitZ - Math.abs(lz);

      let pushLx = 0;
      let pushLz = 0;
      if (penX < penZ) {
        pushLx = lx >= 0 ? -penX : penX;
      } else {
        pushLz = lz >= 0 ? -penZ : penZ;
      }

      // Transform push back to world space.
      const pushWx = pushLx * cos + pushLz * sin;
      const pushWz = -pushLx * sin + pushLz * cos;
      x += pushWx;
      z += pushWz;
      anyCollision = true;
    }

    if (!anyCollision) return { position: candidate, collided: false };
    return {
      position: new THREE.Vector3(x, candidate.y, z),
      collided: true,
    };
  };

  /**
   * Given a candidate player position and the current boss broadcast,
   * return a position that is NOT inside the boss's oriented rectangle.
   * Returns the input unchanged if no collision. Pure function, no state.
   */
  const projectAwayFromBoss = (
    candidate: THREE.Vector3,
    boss: NetBoss,
  ): { position: THREE.Vector3; collided: boolean } => {
    const playerHalf = 2.5;
    const dx = candidate.x - boss.p[0];
    const dz = candidate.z - boss.p[2];
    const { lx, lz } = worldToBossLocal(dx, dz, boss.r);

    const limitX = BOSS_HALF_X + playerHalf;
    const limitZ = BOSS_HALF_Z + playerHalf;

    if (Math.abs(lx) >= limitX || Math.abs(lz) >= limitZ) {
      return { position: candidate, collided: false };
    }

    // Push along the shallowest penetration axis so the player slides
    // along the boss's long side or short side.
    const penX = limitX - Math.abs(lx);
    const penZ = limitZ - Math.abs(lz);

    let correctedLx = lx;
    let correctedLz = lz;
    if (penX < penZ) {
      correctedLx = lx >= 0 ? limitX : -limitX;
    } else {
      correctedLz = lz >= 0 ? limitZ : -limitZ;
    }

    const { wx, wz } = bossLocalToWorld(correctedLx, correctedLz, boss.r);
    return {
      position: new THREE.Vector3(
        boss.p[0] + wx,
        candidate.y,
        boss.p[2] + wz,
      ),
      collided: true,
    };
  };

  const handlePlayerPositionChange = (newPosition: THREE.Vector3) => {
    let candidate = newPosition;

    // Boss collision at the input funnel: project the candidate out of
    // the boss's oriented rectangle before committing to state.
    const boss = remoteBossRef.current;
    if (multiplayerMode && boss) {
      const result = projectAwayFromBoss(candidate, boss);
      candidate = result.position;
      if (result.collided && onCrash) onCrash();
    }

    // Tank-vs-tank collision: same funnel, same pattern. Runs after boss
    // collision so a tank pushed out of the boss can't end up inside a
    // different tank.
    if (multiplayerMode) {
      const tankResult = projectAwayFromRemoteTanks(candidate, playerRotation);
      candidate = tankResult.position;
      if (tankResult.collided && onCrash) onCrash();
    }

    setPlayerPosition(clampPosition(candidate, true));
  };

  const handleEnemyPositionChange = (newPosition: THREE.Vector3) => {
    setEnemyPosition(clampPosition(newPosition, true));
  };

  // Stable identity (useCallback) — PlayerTank's keydown useEffect lists
  // onProjectile in its deps. Without this, every NorthKoreaModel re-render
  // (10Hz from throttled parent state callbacks) tore down and rebuilt the
  // window keydown/keyup listeners, which was the main source of the lag.
  const handlePlayerProjectile = useCallback((projectile: {
    id: number;
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    type: "shell" | "bullet";
    life: number;
    rotation: number;
    owner: ProjectileOwner;
  }) => {
    setProjectiles((prev) => [
      ...prev,
      { ...projectile, id: projectileId.current++ },
    ]);

    // Multiplayer: announce the projectile so other clients render it and
    // play fire SFX. No throttling — shell cadence is already gated by the
    // local PlayerTank cooldown, and MG ticks are ~40Hz which is fine.
    if (multiplayerMode && sendProjectile && selfAnonId) {
      sendProjectile({
        id: selfAnonId,
        kind: projectile.type,
        p: [projectile.position.x, projectile.position.y, projectile.position.z],
        v: [projectile.velocity.x, projectile.velocity.y, projectile.velocity.z],
      });
    }
  }, [multiplayerMode, sendProjectile, selfAnonId]);

  const handleEnemyProjectile = (projectile: {
    id: number;
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    type: "shell" | "bullet";
    life: number;
    rotation: number;
    owner: ProjectileOwner;
  }) => {
    setProjectiles((prev) => [
      ...prev,
      { ...projectile, id: projectileId.current++ },
    ]);
  };

  useFrame((state) => {
    // Pause all game logic when not active
    if (!isActive) return;

    // animationTime is only consumed by destruction smoke/fire effects.
    // Skip the 60Hz state update unless someone is actually destroyed —
    // it was the single biggest re-render driver in normal play.
    if (playerDestroyed || enemyDestroyed) {
      const time = state.clock.getElapsedTime();
      setAnimationTime(time);
    }

    // Drain any projectiles received from other players this frame and
    // spawn them into the local scene as render-only (owner=remote).
    // Drop incoming machine-gun bullets if local projectile count is high —
    // they're high-frequency and mostly cosmetic, and the projectile React
    // state is the biggest perf cost in the loop. Always keep shells.
    if (multiplayerMode && incomingProjectilesRef?.current?.length) {
      const batch = incomingProjectilesRef.current.splice(0);
      if (batch.length > 0) {
        setProjectiles((prev) => {
          const next = [...prev];
          for (const p of batch) {
            if (p.kind === "bullet" && next.length > 60) continue;
            next.push({
              id: projectileId.current++,
              position: new THREE.Vector3(p.p[0], p.p[1], p.p[2]),
              velocity: new THREE.Vector3(p.v[0], p.v[1], p.v[2]),
              type: p.kind === "bullet" ? "bullet" : "shell",
              sourceId: p.id,
              life: p.kind === "bullet" ? 200 : 300,
              rotation: Math.atan2(-p.v[2], p.v[0]),
              owner: "remote",
            });
          }
          // Hard cap so a runaway MG cadence can't grow the array unbounded.
          if (next.length > 120) next.splice(0, next.length - 120);
          return next;
        });
      }
    }

    // Handle countdown
    if (gameStartTime && showCountdown) {
      const elapsed = (Date.now() - gameStartTime) / 1000;
      const remaining = Math.max(0, 4 - elapsed);
      const newCountdown = Math.ceil(remaining);

      if (newCountdown !== countdownValue) {
        setCountdownValue(newCountdown);
      }

      if (remaining <= 0) {
        setShowCountdown(false);
      }

      if (onCountdown) {
        onCountdown(showCountdown, newCountdown);
      }
    }
    if (playerTankRef.current) {
      const worldPos = new THREE.Vector3();
      playerTankRef.current.getWorldPosition(worldPos);

      // One-shot camera snap on the first frame of active gameplay so the
      // canvas doesn't start at world (0,0,5) when the tank spawns away
      // from origin. No boundary clamping — same offset as the follow-cam.
      if (!cameraInitializedRef.current) {
        cameraInitializedRef.current = true;
        const tankRot = playerTankRef.current.rotation.y;
        const cameraDistance = 12;
        const cameraHeight = 6;
        state.camera.position.set(
          worldPos.x - Math.cos(tankRot) * cameraDistance,
          worldPos.y + cameraHeight,
          worldPos.z + Math.sin(tankRot) * cameraDistance,
        );
        state.camera.lookAt(worldPos.x, worldPos.y + 3, worldPos.z);
        if (state.controls && "enabled" in state.controls) {
          (state.controls as OrbitControls).target.copy(worldPos);
        }
      }

      // Always keep tank as orbit center
      if (state.controls && "enabled" in state.controls) {
        const controls = state.controls as OrbitControls;
        controls.target.copy(worldPos);
      }

      if (isPlayerMoving || isRearView) {
        // Force camera to south-top position when moving
        const tankRotation = playerTankRef.current.rotation.y;
        const cameraDistance = 12;
        const cameraHeight = 6;

        let cameraX, cameraZ;
        if (isRearView) {
          cameraX = worldPos.x + Math.cos(tankRotation) * cameraDistance;
          cameraZ = worldPos.z - Math.sin(tankRotation) * cameraDistance;
        } else {
          cameraX = worldPos.x - Math.cos(tankRotation) * cameraDistance;
          cameraZ = worldPos.z + Math.sin(tankRotation) * cameraDistance;
        }

        state.camera.position.set(cameraX, worldPos.y + cameraHeight, cameraZ);
        state.camera.lookAt(worldPos.x, worldPos.y + 3, worldPos.z);

        if (state.controls && "enabled" in state.controls) {
          (state.controls as OrbitControls).enabled = false;
        }
      } else {
        // Enable orbit controls when not moving and not in rear view
        state.camera.lookAt(worldPos.x, worldPos.y + 3, worldPos.z);

        if (state.controls && "enabled" in state.controls) {
          (state.controls as OrbitControls).enabled = true;
        }
      }
    }

    // Tank-to-tank collision detection
    if (playerTankRef.current && enemyTankRef.current) {
      const playerPos = new THREE.Vector3();
      const enemyPos = new THREE.Vector3();
      playerTankRef.current.getWorldPosition(playerPos);
      enemyTankRef.current.getWorldPosition(enemyPos);

      const distance = playerPos.distanceTo(enemyPos);
      const minDistance = 4; // Minimum distance between tanks

      if (distance < minDistance) {
        // Play crash sound
        if (onCrash) onCrash();

        // Deal collision damage to both tanks
        // setPlayerHealth((prev) => {
        //   const newHealth = Math.max(0, prev - 0.5);
        //   if (newHealth <= 0) {
        //     setPlayerDestroyed(true);
        //     if (onGameOver) onGameOver("enemy");
        //   }
        //   return newHealth;
        // });
        
        // setEnemyHealth((prev) => {
        //   const newHealth = Math.max(0, prev - 0.5);
        //   if (newHealth <= 0) {
        //     setEnemyDestroyed(true);
        //     if (onGameOver) onGameOver("player");
        //   }
        //   return newHealth;
        // });

        // Calculate separation vector
        const separation = playerPos.clone().sub(enemyPos).normalize();
        const overlap = minDistance - distance;

        // Push tanks apart
        const pushDistance = overlap * 0.5;
        const newPlayerPos = playerPos
          .clone()
          .add(separation.clone().multiplyScalar(pushDistance));
        const newEnemyPos = enemyPos
          .clone()
          .sub(separation.clone().multiplyScalar(pushDistance));

        // Apply clamping and update positions
        handlePlayerPositionChange(newPlayerPos);
        handleEnemyPositionChange(newEnemyPos);
      }
    }

    // Update projectiles with cleanup. Bail out when there are none — the
    // existing single-player code unconditionally created a fresh array via
    // .map().filter(), which forced a 60Hz NorthKoreaModel re-render even
    // with zero projectiles in flight.
    setProjectiles((prev) => {
      if (prev.length === 0) return prev;

      const updated = prev.map((projectile) => ({
        ...projectile,
        position: projectile.position.clone().add(projectile.velocity),
        life: projectile.life - 1,
      }));

      // Check collisions and cleanup
      const remaining = updated.filter((projectile) => {
        // Remove projectiles that are too far or too old
        const distanceFromCenter = projectile.position.length();
        if (distanceFromCenter > 60 || projectile.life <= 0) {
          return false;
        }

        // Tank-projectile collisions with damage.
        // Three sources can damage the local player:
        //   - enemy: single-player AI tank shells (local-only)
        //   - remote: other players' shells (friendly fire)
        //   - boss  : server-AI boss shells broadcast from backend boss loop
        // In multiplayer mode we do NOT decrement HP locally — the server is
        // the source of truth, and the broadcast reconciles us via
        // serverSelfState. We still play the visual + pushback for feel.
        if (
          playerTankRef.current &&
          (projectile.owner === "enemy" || projectile.owner === "remote") &&
          !playerDestroyed
        ) {
          const playerPos = new THREE.Vector3();
          playerTankRef.current.getWorldPosition(playerPos);
          if (projectile.position.distanceTo(playerPos) < 2) {
            // Shell momentum pushback for all sources
            if (projectile.type === "shell") {
              const pushDirection = projectile.velocity.clone().normalize();
              const pushDistance = 0.8;
              const newPos = playerPos
                .clone()
                .add(pushDirection.multiplyScalar(pushDistance));
              handlePlayerPositionChange(newPos);
            }

            if (multiplayerMode) {
              // Server-authoritative: report the hit upward so the parent
              // POSTs /api/player/damage with from_id=<shooter or "boss">
              // and to_id=<self>. The broadcast reconciles local HP.
              if (onIncomingHit && projectile.sourceId) {
                // Boss MG bullets do 10× the damage of player MG bullets
                // so the boss feels threatening even with its slower fire
                // rate. Shell damage is the same for everyone.
                const isBoss = projectile.sourceId === "boss";
                const amount = projectile.type === "shell" ? 16 : (isBoss ? 0.067 : 0.0067);
                onIncomingHit(projectile.sourceId, amount, projectile.type);
              }
            } else {
              // Single-player path: local HP decrement as before
              const damage = projectile.type === "shell" ? 16 : 0.0067;
              setPlayerHealth((prev) => {
                const newHealth = Math.max(0, prev - damage);
                if (newHealth <= 0) {
                  setPlayerDestroyed(true);
                  if (onGameOver) onGameOver("enemy");
                }
                return newHealth;
              });
            }
            return false;
          }
        }

        // Multiplayer: local shell hits a remote player tank. The shooter
        // reports the hit to the backend; the server arbitrates damage,
        // kill credit, and broadcasts the new HP to everyone.
        if (
          multiplayerMode &&
          projectile.owner === "player" &&
          onPlayerDamage &&
          remoteTanksRef
        ) {
          const hitRadiusSq = 2 * 2;
          let victimId: string | null = null;
          for (const [remoteId, buffer] of remoteTanksRef.current) {
            const snap = sampleRemoteTank(buffer, Date.now());
            const rdx = projectile.position.x - snap.p[0];
            const rdz = projectile.position.z - snap.p[2];
            if (rdx * rdx + rdz * rdz <= hitRadiusSq) {
              victimId = remoteId;
              break;
            }
          }
          if (victimId) {
            // Shell = 16 damage (one-hit-kill on full HP is intended threat),
            // MG bullet = 0.0067 (essentially cosmetic). Matches
            // single-player enemy values for symmetry.
            const amount = projectile.type === "shell" ? 16 : 0.0067;
            onPlayerDamage(victimId, amount, projectile.type);
            return false;
          }
        }

        // Multiplayer: player projectile hitting the authoritative boss.
        // Use the same oriented rectangle as player movement collision so
        // hits register against the visual silhouette, not a sphere.
        //
        // Damage: shells = 8 (unchanged), machine-gun bullets = 0.01
        // (99% nerf from prior 1/hit). MG bullets are accumulated on the
        // client because the backend stores HP as int — we only POST when
        // the accumulator crosses an integer boundary.
        if (
          multiplayerMode &&
          remoteBoss &&
          projectile.owner === "player"
        ) {
          const pdx = projectile.position.x - remoteBoss.p[0];
          const pdz = projectile.position.z - remoteBoss.p[2];
          const { lx: plx, lz: plz } = worldToBossLocal(pdx, pdz, remoteBoss.r);
          if (Math.abs(plx) < BOSS_HALF_X && Math.abs(plz) < BOSS_HALF_Z) {
            if (projectile.type === "shell") {
              if (onBossHit) onBossHit(8);
            } else {
              bossDamageAccumulatorRef.current += 0.01;
              const whole = Math.floor(bossDamageAccumulatorRef.current);
              if (whole >= 1) {
                bossDamageAccumulatorRef.current -= whole;
                if (onBossHit) onBossHit(whole);
              }
            }
            return false; // consume projectile
          }
        }

        if (
          enemyTankRef.current &&
          projectile.owner === "player" &&
          !enemyDestroyed
        ) {
          const enemyPos = new THREE.Vector3();
          enemyTankRef.current.getWorldPosition(enemyPos);
          if (projectile.position.distanceTo(enemyPos) < 2) {
            const damage = projectile.type === "shell" ? 8 : 0.005;

            // Shell momentum pushback
            if (projectile.type === "shell") {
              const pushDirection = projectile.velocity.clone().normalize();
              const pushDistance = 0.8;
              const newPos = enemyPos
                .clone()
                .add(pushDirection.multiplyScalar(pushDistance));
              handleEnemyPositionChange(newPos);
            }

            setEnemyHealth((prev) => {
              const newHealth = Math.max(0, prev - damage);
              if (newHealth <= 0) {
                setEnemyDestroyed(true);
                if (onGameOver) onGameOver("player");
              }
              return newHealth;
            });
            return false;
          }
        }

        return true;
      });

      return remaining;
    });

    // Throttled parent callbacks (10Hz). At 60Hz they were causing the
    // entire NorthKorea section to re-render every frame.
    const nowMs = Date.now();
    if (nowMs - lastParentCallbackAtRef.current >= 100) {
      lastParentCallbackAtRef.current = nowMs;
      if (onPositionsUpdate) {
        onPositionsUpdate(playerPosition, enemyPosition);
      }
      if (onHealthUpdate) {
        onHealthUpdate(playerHealth, enemyHealth);
      }
    }

    // Pickup collision: if our tank is within radius of any active pickup,
    // claim it (POST to backend). Backend arbitrates first-wins. The local
    // claimedPickupsRef prevents re-firing for ~200ms while waiting for the
    // boss broadcast to remove the taken pickup from the list.
    if (
      multiplayerMode &&
      onPickupTake &&
      pickups.length > 0 &&
      playerTankRef.current
    ) {
      const wp = new THREE.Vector3();
      playerTankRef.current.getWorldPosition(wp);
      // Slightly generous radius — the cross has a 1.6-unit halo and tanks
      // are ~5 units long, so 3.5 feels right when driving past.
      const PICKUP_RADIUS_SQ = 3.5 * 3.5;
      for (const pickup of pickups) {
        if (claimedPickupsRef.current.has(pickup.id)) continue;
        const dx = wp.x - pickup.p[0];
        const dz = wp.z - pickup.p[2];
        if (dx * dx + dz * dz <= PICKUP_RADIUS_SQ) {
          claimedPickupsRef.current.add(pickup.id);
          onPickupTake(pickup.id);
        }
      }
      // Sweep stale claims: any id no longer in the broadcast list can be
      // forgotten (server confirmed remove or it expired).
      if (claimedPickupsRef.current.size > 0) {
        const live = new Set(pickups.map((p) => p.id));
        for (const id of Array.from(claimedPickupsRef.current)) {
          if (!live.has(id)) claimedPickupsRef.current.delete(id);
        }
      }
    }

    // Drain pending heals from the parent (set after backend confirms pickup).
    if (pendingHealRef && pendingHealRef.current > 0) {
      const heal = pendingHealRef.current;
      pendingHealRef.current = 0;
      setPlayerHealth((prev) => Math.min(100, prev + heal));
    }

    // Continuous boss-collision push: runs every frame regardless of whether
    // the player is moving. Catches "boss rotates into stationary player".
    //
    // Functional setState is critical here — PlayerTank may have just
    // queued its own setPlayerPosition(forwardPos) direct-value update in
    // this same useFrame tick. React processes the queue in order: direct
    // value first, then this reducer, so `prev` here sees the post-movement
    // position. Returning `prev` unchanged bails React out of the re-render.
    if (multiplayerMode && remoteBossRef.current) {
      const bossSnapshot = remoteBossRef.current;
      setPlayerPosition((prev) => {
        const result = projectAwayFromBoss(prev, bossSnapshot);
        if (!result.collided) return prev;
        return clampPosition(result.position, false);
      });
    }

    // Continuous tank-vs-tank push: catches "remote player drives into
    // stationary local player". Same functional-setState approach so we
    // cooperate with PlayerTank's movement instead of racing.
    if (multiplayerMode && remoteTanksRef && remoteTanksRef.current.size > 0) {
      setPlayerPosition((prev) => {
        const result = projectAwayFromRemoteTanks(prev, playerRotation);
        if (!result.collided) return prev;
        return clampPosition(result.position, false);
      });
    }

    // Broadcast our own tank state in multiplayer mode. sendTank() is
    // throttled to 10Hz internally, so calling it every frame is fine.
    if (multiplayerMode && sendTank && selfAnonId && playerTankRef.current) {
      const wp = new THREE.Vector3();
      playerTankRef.current.getWorldPosition(wp);
      traceLocal(wp.x, wp.z);
      sendTank({
        id: selfAnonId,
        tankId: selfTankId,
        p: [wp.x, wp.y, wp.z],
        r: playerTankRef.current.rotation.y,
        // Phase 2: turret pivot isn't exposed yet — re-use hull rotation.
        // Phase 3 (CS-style mouse aim) will refine this.
        tr: playerTankRef.current.rotation.y,
        hp: playerHealth,
        moving: isPlayerMoving,
      });
    }
  });

  return (
    <>
      <PlayerTank
        ref={playerTankRef}
        isActive={isActive}
        position={playerPosition}
        rotation={playerRotation}
        onPositionChange={handlePlayerPositionChange}
        onRotationChange={setPlayerRotation}
        onMovingChange={setIsPlayerMoving}
        onRearViewChange={setIsRearView}
        isDestroyed={playerDestroyed}
        gameOver={playerDestroyed || enemyDestroyed}
        onProjectile={handlePlayerProjectile}
        onSkid={onSkid}
      />

      {/* Remote tanks (other players) — only when in multiplayer mode.
          Iterating the live map every render is fine because RemoteTank
          is memo'd and skips re-renders when its buffer reference is
          unchanged. New joiners appear within one frame (~16ms). */}
      {multiplayerMode && remoteTanksRef &&
        Array.from(remoteTanksRef.current.entries()).map(([id, buffer]) => (
          <RemoteTank
            key={id}
            buffer={buffer}
            tankId={buffer.curr.tankId}
            dead={remotePlayersRef?.current.get(id)?.alive === false}
          />
        ))}

      {/* Health pickups — broadcast from backend, memoized so they don't
          re-render on every parent tick. */}
      {multiplayerMode && pickups.map((p) => (
        <HealthPickup key={p.id} position={p.p} />
      ))}

      {multiplayerMode ? (
        <BossTank boss={remoteBoss} />
      ) : (
        <EnemyTank
          ref={enemyTankRef}
          position={enemyPosition}
          rotation={enemyRotation}
          onPositionChange={handleEnemyPositionChange}
          onRotationChange={setEnemyRotation}
          onProjectile={handleEnemyProjectile}
          playerPosition={playerPosition}
          isDestroyed={enemyDestroyed}
          gameOver={playerDestroyed || enemyDestroyed}
          isActive={isActive}
          canShoot={!showCountdown}
          allowMovement={!showCountdown}
          onExplosion={onExplosion}
          onSkid={onSkid}
        />
      )}

      {/* Projectiles */}
      {projectiles.map((projectile) => (
        <mesh
          key={projectile.id}
          position={[
            projectile.position.x,
            projectile.position.y,
            projectile.position.z,
          ]}
          rotation={[0, projectile.rotation, Math.PI / 2]}
        >
          {projectile.type === "shell" ? (
            <cylinderGeometry args={[0.05, 0.05, 0.3, 8]} />
          ) : (
            <cylinderGeometry args={[0.015, 0.015, 0.08, 6]} />
          )}
          <meshStandardMaterial
            color={
              projectile.owner === "enemy"
                ? projectile.type === "shell"
                  ? "#ff0000"
                  : "#ff4444"
                : projectile.type === "shell"
                ? "#ffaa00"
                : "#ffff00"
            }
            emissive={
              projectile.owner === "enemy"
                ? projectile.type === "shell"
                  ? "#aa0000"
                  : "#ff0000"
                : projectile.type === "shell"
                ? "#ff4400"
                : "#ffaa00"
            }
            emissiveIntensity={2}
          />
        </mesh>
      ))}

      {/* Destruction Effects */}
      {playerDestroyed && (
        <group
          position={[playerPosition.x, playerPosition.y, playerPosition.z]}
        >
          {/* Fire Effect */}
          <mesh position={[0, 1.2, 0]}>
            <coneGeometry args={[0.8, 2, 5]} />
            <meshStandardMaterial
              color="#ff4400"
              emissive="#ff2200"
              emissiveIntensity={5}
              transparent
              opacity={0.8}
            />
          </mesh>
          <mesh position={[0.4, 1.5, 0.2]} rotation={[0, 0, 0.3]}>
            <coneGeometry args={[0.5, 1.5, 4]} />
            <meshStandardMaterial
              color="#ff8800"
              emissive="#ff4400"
              emissiveIntensity={6}
              transparent
              opacity={0.7}
            />
          </mesh>
          <mesh position={[-0.3, 1.3, -0.1]} rotation={[0, 0, -0.2]}>
            <coneGeometry args={[0.4, 1.2, 4]} />
            <meshStandardMaterial
              color="#ffaa00"
              emissive="#ff6600"
              emissiveIntensity={7}
              transparent
              opacity={0.6}
            />
          </mesh>
          {/* Smoke */}
          <group>
            <mesh position={[0, 3.5, 0]} scale={[1.5, 0.8, 1.2]}>
              <sphereGeometry args={[1.2, 6, 4]} />
              <meshStandardMaterial
                color="#444444"
                transparent
                opacity={Math.sin(animationTime * 3) > 0 ? 0.5 : 0.1}
              />
            </mesh>
            <mesh position={[0.8, 3.8, 0.3]} scale={[1.2, 0.6, 1]}>
              <sphereGeometry args={[1, 5, 4]} />
              <meshStandardMaterial
                color="#555555"
                transparent
                opacity={Math.sin(animationTime * 2.8) > 0 ? 0.4 : 0.1}
              />
            </mesh>
            <mesh position={[-0.6, 4.2, -0.2]} scale={[1, 0.7, 0.9]}>
              <sphereGeometry args={[0.8, 4, 3]} />
              <meshStandardMaterial
                color="#666666"
                transparent
                opacity={Math.sin(animationTime * 3.2) > 0 ? 0.3 : 0.1}
              />
            </mesh>
          </group>
          {/* Burnt Tank Hull */}
          <mesh position={[0, 0.2, 0]}>
            <boxGeometry args={[4.4, 0.6, 2.2]} />
            <meshStandardMaterial
              color="#1a1a1a"
              roughness={1}
              metalness={0}
              emissive="#330000"
              emissiveIntensity={0.2}
            />
          </mesh>
          {/* Burnt Turret */}
          <mesh position={[0, 0.8, 0]}>
            <cylinderGeometry args={[0.8, 1, 0.6, 6]} />
            <meshStandardMaterial color="#0d0d0d" roughness={1} metalness={0} />
          </mesh>
        </group>
      )}

      {enemyDestroyed && (
        <group position={[enemyPosition.x, enemyPosition.y, enemyPosition.z]}>
          {/* Fire Effect */}
          <mesh position={[0, 1.5, 0]}>
            <coneGeometry args={[1, 2.5, 5]} />
            <meshStandardMaterial
              color="#ff4400"
              emissive="#ff2200"
              emissiveIntensity={5}
              transparent
              opacity={0.8}
            />
          </mesh>
          <mesh position={[0.5, 1.8, 0.3]} rotation={[0, 0, 0.4]}>
            <coneGeometry args={[0.6, 2, 4]} />
            <meshStandardMaterial
              color="#ff8800"
              emissive="#ff4400"
              emissiveIntensity={6}
              transparent
              opacity={0.7}
            />
          </mesh>
          <mesh position={[-0.4, 1.6, -0.2]} rotation={[0, 0, -0.3]}>
            <coneGeometry args={[0.5, 1.8, 4]} />
            <meshStandardMaterial
              color="#ffaa00"
              emissive="#ff6600"
              emissiveIntensity={7}
              transparent
              opacity={0.6}
            />
          </mesh>
          <mesh position={[0.2, 2.2, 0.1]} rotation={[0, 0, 0.2]}>
            <coneGeometry args={[0.3, 1.2, 3]} />
            <meshStandardMaterial
              color="#ffdd00"
              emissive="#ffaa00"
              emissiveIntensity={8}
              transparent
              opacity={0.5}
            />
          </mesh>
          {/* Smoke */}
          <group>
            <mesh position={[0, 4.5, 0]} scale={[2, 1, 1.5]}>
              <sphereGeometry args={[1.5, 6, 4]} />
              <meshStandardMaterial
                color="#444444"
                transparent
                opacity={Math.sin(animationTime * 2.5) > 0 ? 0.6 : 0.1}
              />
            </mesh>
            <mesh position={[1, 5, 0.4]} scale={[1.5, 0.8, 1.2]}>
              <sphereGeometry args={[1.2, 5, 4]} />
              <meshStandardMaterial
                color="#555555"
                transparent
                opacity={Math.sin(animationTime * 2.3) > 0 ? 0.5 : 0.1}
              />
            </mesh>
            <mesh position={[-0.8, 5.2, -0.3]} scale={[1.3, 0.9, 1.1]}>
              <sphereGeometry args={[1, 4, 3]} />
              <meshStandardMaterial
                color="#666666"
                transparent
                opacity={Math.sin(animationTime * 2.7) > 0 ? 0.4 : 0.1}
              />
            </mesh>
            <mesh position={[0.3, 5.8, 0.1]} scale={[1, 0.6, 0.8]}>
              <sphereGeometry args={[0.8, 4, 3]} />
              <meshStandardMaterial
                color="#777777"
                transparent
                opacity={Math.sin(animationTime * 2.1) > 0 ? 0.3 : 0.1}
              />
            </mesh>
          </group>
          {/* Burnt Tank Hull */}
          <mesh position={[0, 0.3, 0]}>
            <boxGeometry args={[5.2, 0.8, 2.6]} />
            <meshStandardMaterial
              color="#1a1a1a"
              roughness={1}
              metalness={0}
              emissive="#330000"
              emissiveIntensity={0.2}
            />
          </mesh>
          {/* Burnt Turret */}
          <mesh position={[0, 1, 0]}>
            <cylinderGeometry args={[1, 1.2, 0.8, 8]} />
            <meshStandardMaterial color="#0d0d0d" roughness={1} metalness={0} />
          </mesh>
          {/* Destroyed Gun Barrel */}
          <mesh position={[1.5, 1.1, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.06, 0.06, 2, 8]} />
            <meshStandardMaterial color="#0d0d0d" roughness={1} />
          </mesh>
        </group>
      )}

      {/* Environment - static */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.5, 0]}
        receiveShadow
      >
        <planeGeometry args={[100, 100]} />
        <meshStandardMaterial
          key={flagTexture ? "flag" : "plain"}
          map={flagTexture ?? undefined}
          color={flagTexture ? "#ffffff" : FLAG_FALLBACK_COLOR}
          metalness={0.2}
          roughness={0.8}
        />
      </mesh>
    </>
  );
};

export default NorthKoreaModel;
