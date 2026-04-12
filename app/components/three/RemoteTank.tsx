'use client';

/**
 * RemoteTank — renders a tank for another player.
 *
 * Uses the same detailed T-34 geometry as PlayerTank so every player looks
 * the same across all clients. Hull/turret/armor tint is swapped per-country.
 * Position/rotation are interpolated from the last two snapshots with a fixed
 * 100ms render delay.
 *
 * Render strategy:
 * - Outer <group> matches PlayerTank's `scale={[0.8,0.8,0.8]}` exactly.
 * - All meshes are direct children of the <group> (NO mesh-in-mesh, NO
 *   placeholder geometry — that broke rendering in the previous version).
 * - Position/rotation are mutated on the group ref inside useFrame; React
 *   never re-renders just because of motion.
 * - Muzzle flashes are toggled via mesh.visible mutation (also via refs)
 *   so firing never causes a React re-render either. The component only
 *   re-renders when the *parent* passes a new buffer (a new joiner or a
 *   tankId change).
 */

import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  interpolateBuffer,
  isMuzzleFlashing,
  type RemoteTankBuffer,
} from '../../lib/multiplayer/useStateChannel';
import { getTank } from '../../lib/multiplayer/tankCatalog';

const RENDER_DELAY_MS = 100;

interface RemoteTankProps {
  buffer: RemoteTankBuffer;
}

function darken(hex: string, factor: number): string {
  const col = new THREE.Color(hex);
  col.multiplyScalar(factor);
  return '#' + col.getHexString();
}

const RemoteTank: React.FC<RemoteTankProps> = ({ buffer }) => {
  const groupRef = useRef<THREE.Group>(null);
  const shellFlashRef = useRef<THREE.Group>(null);
  const bulletFlashRef = useRef<THREE.Group>(null);

  const tankEntry = useMemo(() => getTank(buffer.curr.tankId), [buffer.curr.tankId]);

  // ALL countries use the in-code DPRK T-34 mesh, tinted by the catalog
  // color. The GLB branch was removed because Quaternius models have
  // inconsistent native scale/pivot/forward-axis and came out huge and
  // misaligned. Country variety = hull tint only for now.
  const { hullColor, darkAccent, darkerAccent, emissive } = useMemo(() => {
    return {
      hullColor: tankEntry.tint,
      darkAccent: darken(tankEntry.tint, 0.65),
      darkerAccent: darken(tankEntry.tint, 0.45),
      emissive: darken(tankEntry.tint, 0.35),
    };
  }, [tankEntry.tint]);

  useFrame(() => {
    const group = groupRef.current;
    if (!group) return;
    const now = Date.now();
    const renderTime = now - RENDER_DELAY_MS;
    const snap = interpolateBuffer(buffer, renderTime);
    group.position.set(snap.p[0], snap.p[1], snap.p[2]);
    group.rotation.y = snap.r;

    // Muzzle flashes via .visible mutation (no React re-render).
    if (shellFlashRef.current) {
      shellFlashRef.current.visible = isMuzzleFlashing(buffer.lastShellFireTs, now);
    }
    if (bulletFlashRef.current) {
      bulletFlashRef.current.visible = isMuzzleFlashing(buffer.lastBulletFireTs, now);
    }
  });

  // Lean T-34 silhouette, tinted by country. ~12 meshes per remote tank.
  return (
    <group ref={groupRef} scale={[0.8, 0.8, 0.8]}>
      {/* T-34 Hull */}
      <mesh position={[0, 0.2, 0]}>
        <boxGeometry args={[5.5, 0.8, 2.8]} />
        <meshStandardMaterial
          color={hullColor}
          roughness={0.8}
          metalness={0.2}
          emissive={emissive}
          emissiveIntensity={0.4}
        />
      </mesh>

      {/* Sloped front armor */}
      <mesh position={[2.5, 0.4, 0]} rotation={[0, 0, -0.3]}>
        <boxGeometry args={[0.8, 0.6, 2.8]} />
        <meshStandardMaterial color={hullColor} roughness={0.8} metalness={0.2} />
      </mesh>

      {/* Side armor plates */}
      <mesh position={[0, 0.1, 1.5]}>
        <boxGeometry args={[5.0, 0.3, 0.1]} />
        <meshStandardMaterial color={darkAccent} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.1, -1.5]}>
        <boxGeometry args={[5.0, 0.3, 0.1]} />
        <meshStandardMaterial color={darkAccent} roughness={0.9} />
      </mesh>

      {/* Turret group */}
      <group position={[0, 0.2, 0]}>
        <mesh position={[0.2, 0.8, 0]}>
          <cylinderGeometry args={[1.0, 1.2, 0.8, 6]} />
          <meshStandardMaterial color={hullColor} roughness={0.8} metalness={0.2} />
        </mesh>

        {/* Mantlet */}
        <mesh position={[1.0, 0.9, 0]}>
          <cylinderGeometry args={[0.4, 0.4, 0.3, 8]} />
          <meshStandardMaterial color={darkAccent} roughness={0.9} metalness={0.1} />
        </mesh>

        {/* 76mm Gun */}
        <mesh position={[2.8, 0.9, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.06, 0.06, 4.5, 8]} />
          <meshStandardMaterial color="#2a2a2a" roughness={0.3} metalness={0.8} />
        </mesh>

        {/* Shell muzzle flash (.visible toggled in useFrame) */}
        <group ref={shellFlashRef} visible={false}>
          <mesh position={[5, 0.9, 0]}>
            <sphereGeometry args={[0.4, 6, 6]} />
            <meshStandardMaterial color="#ffff00" emissive="#ff4400" emissiveIntensity={3} />
          </mesh>
          <mesh position={[5.2, 0.9, 0]}>
            <coneGeometry args={[0.2, 0.8, 6]} />
            <meshStandardMaterial color="#ffaa00" emissive="#ff6600" emissiveIntensity={2} />
          </mesh>
        </group>

        {/* Machine gun muzzle flash (.visible toggled in useFrame) */}
        <group ref={bulletFlashRef} visible={false}>
          <mesh position={[1.7, 1.15, 0]}>
            <sphereGeometry args={[0.08, 6, 6]} />
            <meshStandardMaterial color="#ffff00" emissive="#ff8800" emissiveIntensity={3} />
          </mesh>
        </group>

        {/* Machine gun barrel */}
        <mesh position={[1.0, 1.15, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.035, 0.035, 1.4, 6]} />
          <meshStandardMaterial color="#0a0a0a" roughness={0.2} metalness={0.9} />
        </mesh>

        {/* Helmet — single sphere as a simple commander silhouette */}
        <mesh position={[0.3, 1.35, 0]}>
          <sphereGeometry args={[0.18, 8, 6]} />
          <meshStandardMaterial color={darkerAccent} roughness={0.9} />
        </mesh>
      </group>

      {/* Tracks (single boxes — no individual road wheels) */}
      <mesh position={[0, -0.3, 1.4]}>
        <boxGeometry args={[4.5, 0.5, 0.5]} />
        <meshStandardMaterial color="#0a0a0a" roughness={1} />
      </mesh>
      <mesh position={[0, -0.3, -1.4]}>
        <boxGeometry args={[4.5, 0.5, 0.5]} />
        <meshStandardMaterial color="#0a0a0a" roughness={1} />
      </mesh>
    </group>
  );
};

// Memoize so the 60Hz parent useFrame state churn (animationTime, projectile
// movement) doesn't re-render every remote tank every frame. The buffer
// reference is replaced by useStateChannel only when a new tank update lands
// (~10Hz per remote player), so React.memo's shallow check is what we want.
export default React.memo(RemoteTank);
