'use client';

/**
 * BossTank — replaces the placeholder RemoteBoss with the original
 * EnemyTank's detailed visuals, scaled 2× so it visibly dwarfs player tanks.
 *
 * Driven by NetBoss props (no AI, no audio, no projectile spawning).
 * The backend boss loop is the source of truth for position/rotation/HP.
 *
 * Smooth interpolation: backend broadcasts boss state at 5Hz (every 200ms)
 * but the local renderer runs at 60Hz, so naively snapping to the latest
 * broadcast each frame produces a chunky 5Hz visual. Instead we keep a
 * `prev → curr` snapshot pair on a ref and lerp between them with a
 * fixed 200ms render delay — same pattern RemoteTank uses for other
 * players. The result feels as smooth as the local PlayerTank.
 */

import React, { forwardRef, useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { NetBoss } from '../../lib/multiplayer/types';

interface BossTankProps {
  boss: NetBoss | null;
}

const BOSS_SCALE = 2.0;
const DEFAULT_POSITION: [number, number, number] = [25, -0.05, 0];
// Render this many ms behind the latest broadcast so we always have a
// `prev → curr` segment to interpolate within. Matches the boss broadcast
// interval (200ms = 5Hz), so the boss visual lags reality by one tick but
// is always smooth between ticks.
const BOSS_RENDER_DELAY_MS = 200;

interface BossSnapshot {
  p: [number, number, number];
  r: number;
  ts: number; // unix ms when this snapshot was received
}

/** Wrap-aware angular lerp — picks the shortest arc between two angles. */
function lerpAngle(a: number, b: number, t: number): number {
  const TWO_PI = Math.PI * 2;
  let diff = ((b - a) % TWO_PI + TWO_PI) % TWO_PI;
  if (diff > Math.PI) diff -= TWO_PI;
  return a + diff * t;
}

const BossTank = forwardRef<THREE.Group, BossTankProps>(({ boss }, ref) => {
  const internalRef = useRef<THREE.Group>(null);
  React.useImperativeHandle(ref, () => internalRef.current as THREE.Group);

  // Snapshot buffer: prev = old broadcast, curr = newest. The render
  // function lerps between them based on the elapsed render time so the
  // boss visual is always smooth even though broadcasts arrive at 5Hz.
  const bufferRef = useRef<{ prev: BossSnapshot; curr: BossSnapshot } | null>(null);

  // Slide the buffer window every time the boss prop changes (5Hz). This
  // is the only React work BossTank does for motion — render uses refs.
  useEffect(() => {
    if (!boss) return;
    const now = Date.now();
    const incoming: BossSnapshot = {
      p: [boss.p[0], boss.p[1], boss.p[2]],
      r: boss.r,
      ts: now,
    };
    const buf = bufferRef.current;
    if (!buf) {
      bufferRef.current = { prev: incoming, curr: incoming };
    } else {
      bufferRef.current = { prev: buf.curr, curr: incoming };
    }
  }, [boss]);

  useFrame(() => {
    const g = internalRef.current;
    if (!g) return;
    const buf = bufferRef.current;
    if (!buf) {
      // No broadcast yet — sit at the default spawn so we don't render at
      // world origin during the first ~200ms of joining.
      g.position.set(DEFAULT_POSITION[0], DEFAULT_POSITION[1], DEFAULT_POSITION[2]);
      g.rotation.y = 0;
      return;
    }
    const renderTime = Date.now() - BOSS_RENDER_DELAY_MS;
    const span = Math.max(1, buf.curr.ts - buf.prev.ts);
    const t = Math.max(0, Math.min(1, (renderTime - buf.prev.ts) / span));
    const px = buf.prev.p[0] + (buf.curr.p[0] - buf.prev.p[0]) * t;
    const py = buf.prev.p[1] + (buf.curr.p[1] - buf.prev.p[1]) * t;
    const pz = buf.prev.p[2] + (buf.curr.p[2] - buf.prev.p[2]) * t;
    g.position.set(px, py, pz);
    g.rotation.y = lerpAngle(buf.prev.r, buf.curr.r, t);
  });

  const alive = boss ? boss.hp > 0 : true;
  const hullColor = alive ? '#2a0a0a' : '#0a0a0a';
  const accentColor = alive ? '#1a0505' : '#050505';
  const trackColor = '#050505';

  return (
    <group ref={internalRef} scale={[BOSS_SCALE, BOSS_SCALE, BOSS_SCALE]}>
      {/* Hull */}
      <mesh position={[0, 0.3, 0]} castShadow receiveShadow>
        <boxGeometry args={[6.5, 1.0, 3.2]} />
        <meshStandardMaterial
          color={hullColor}
          roughness={0.7}
          metalness={0.4}
          emissive={alive ? '#4a0000' : '#000000'}
          emissiveIntensity={alive ? 0.4 : 0}
        />
      </mesh>

      {/* Sloped front armor */}
      <mesh position={[3.0, 0.5, 0]} rotation={[0, 0, -0.4]}>
        <boxGeometry args={[1.0, 0.8, 3.2]} />
        <meshStandardMaterial color={hullColor} roughness={0.7} metalness={0.4} />
      </mesh>

      {/* Turret */}
      <mesh position={[0.3, 1.0, 0]}>
        <cylinderGeometry args={[1.3, 1.5, 1.0, 8]} />
        <meshStandardMaterial color={hullColor} roughness={0.7} metalness={0.4} />
      </mesh>

      {/* Main gun */}
      <mesh position={[3.5, 1.1, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.08, 0.08, 5.5, 12]} />
        <meshStandardMaterial color="#0a0a0a" roughness={0.2} metalness={0.9} />
      </mesh>

      {/* Muzzle brake */}
      <mesh position={[6.2, 1.1, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.12, 0.08, 0.3, 8]} />
        <meshStandardMaterial color="#0a0a0a" roughness={0.3} metalness={0.8} />
      </mesh>

      {/* Secondary MG barrels */}
      <mesh position={[1.5, 1.3, 0.4]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.04, 0.04, 1.2, 8]} />
        <meshStandardMaterial color="#0a0a0a" roughness={0.2} metalness={0.9} />
      </mesh>
      <mesh position={[1.5, 1.3, -0.4]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.04, 0.04, 1.2, 8]} />
        <meshStandardMaterial color="#0a0a0a" roughness={0.2} metalness={0.9} />
      </mesh>

      {/* Commander's cupola */}
      <mesh position={[-0.5, 1.6, 0]}>
        <cylinderGeometry args={[0.4, 0.4, 0.3, 8]} />
        <meshStandardMaterial color={accentColor} roughness={0.8} metalness={0.2} />
      </mesh>

      {/* Tracks */}
      <mesh position={[0, -0.25, 1.6]}>
        <boxGeometry args={[5.5, 0.35, 0.5]} />
        <meshStandardMaterial color={trackColor} roughness={1} />
      </mesh>
      <mesh position={[0, -0.25, -1.6]}>
        <boxGeometry args={[5.5, 0.35, 0.5]} />
        <meshStandardMaterial color={trackColor} roughness={1} />
      </mesh>

      {/* Reactive armor strip */}
      {Array.from({ length: 8 }, (_, i) => (
        <mesh
          key={i}
          position={[i * 0.7 - 2.45, 0.6, 1.65]}
          rotation={[0.2, 0, 0]}
        >
          <boxGeometry args={[0.5, 0.15, 0.1]} />
          <meshStandardMaterial color="#3a0a0a" roughness={0.6} metalness={0.5} />
        </mesh>
      ))}
      {Array.from({ length: 8 }, (_, i) => (
        <mesh
          key={`b${i}`}
          position={[i * 0.7 - 2.45, 0.6, -1.65]}
          rotation={[-0.2, 0, 0]}
        >
          <boxGeometry args={[0.5, 0.15, 0.1]} />
          <meshStandardMaterial color="#3a0a0a" roughness={0.6} metalness={0.5} />
        </mesh>
      ))}
    </group>
  );
});

BossTank.displayName = 'BossTank';

// Memo so re-renders are limited to boss prop changes (5Hz from broadcasts).
export default React.memo(BossTank);

// Boss hull visual is `boxGeometry args={[6.5, 1.0, 3.2]}` inside a group
// with `scale={[2, 2, 2]}`. That means the hull occupies
// world-space half-extents of 6.5 (length) × 3.2 (width), oriented along
// the boss's local X axis (its forward direction).
//
// The rectangle below is slightly padded to cover the sloped front armor
// and track overhang so the player collides with the visual silhouette.
export const BOSS_HALF_X = 7.0; // world units along boss forward (length/2)
export const BOSS_HALF_Z = 3.6; // world units across boss width (width/2)

// Three.js Y rotation matrix (from Matrix4.makeRotationY):
//   | cos  0  sin |
//   |  0   1   0  |
//   |-sin  0  cos |
//
// Applied to a point (x, y, z) — this is the LOCAL → WORLD transform:
//   wx =  x*cos + z*sin
//   wz = -x*sin + z*cos
//
// The inverse (transpose, since rotation matrices are orthogonal) is
// WORLD → LOCAL:
//   lx =  wx*cos - wz*sin
//   lz =  wx*sin + wz*cos

/** World offset from the boss center → boss-local offset. */
export function worldToBossLocal(
  worldDx: number,
  worldDz: number,
  bossRotation: number,
): { lx: number; lz: number } {
  const cos = Math.cos(bossRotation);
  const sin = Math.sin(bossRotation);
  return {
    lx: worldDx * cos - worldDz * sin,
    lz: worldDx * sin + worldDz * cos,
  };
}

/** Boss-local offset → world offset from the boss center. */
export function bossLocalToWorld(
  lx: number,
  lz: number,
  bossRotation: number,
): { wx: number; wz: number } {
  const cos = Math.cos(bossRotation);
  const sin = Math.sin(bossRotation);
  return {
    wx: lx * cos + lz * sin,
    wz: -lx * sin + lz * cos,
  };
}
