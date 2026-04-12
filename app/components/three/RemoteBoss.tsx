'use client';

/**
 * RemoteBoss — placeholder component that renders the boss from a NetBoss
 * payload received over the wire (Phase 2). For Phase 1 it just renders a
 * static stand-in tank shape at the provided coordinates, proving the render
 * pipeline accepts remote state.
 *
 * This component is **only** mounted when NorthKoreaModel is in multiplayer
 * mode — the single-player EnemyTank path is unchanged.
 */

import React from 'react';
import * as THREE from 'three';
import type { NetBoss } from '../../lib/multiplayer/types';

interface RemoteBossProps {
  boss: NetBoss | null;
}

const DEFAULT_POSITION: [number, number, number] = [25, -0.05, 0];

const RemoteBoss: React.FC<RemoteBossProps> = ({ boss }) => {
  const [x, y, z] = boss?.p ?? DEFAULT_POSITION;
  const rotation = boss?.r ?? 0;
  const alive = boss ? boss.hp > 0 : true;

  return (
    <group position={[x, y, z]} rotation={[0, rotation, 0]}>
      {/* Hull */}
      <mesh position={[0, 0.4, 0]} castShadow receiveShadow>
        <boxGeometry args={[5, 0.8, 2.6]} />
        <meshStandardMaterial
          color={alive ? '#8a0000' : '#1a1a1a'}
          roughness={0.7}
          metalness={0.2}
        />
      </mesh>

      {/* Turret */}
      <mesh position={[0, 1.0, 0]} castShadow>
        <cylinderGeometry args={[1.0, 1.2, 0.6, 10]} />
        <meshStandardMaterial
          color={alive ? '#5a0000' : '#0d0d0d'}
          roughness={0.6}
          metalness={0.3}
        />
      </mesh>

      {/* Barrel */}
      <mesh position={[1.4, 1.0, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.12, 0.12, 2.4, 8]} />
        <meshStandardMaterial color="#222" metalness={0.5} roughness={0.4} />
      </mesh>

      {/* Tracks */}
      <mesh position={[0, 0.1, -1.2]}>
        <boxGeometry args={[5.2, 0.3, 0.4]} />
        <meshStandardMaterial color="#111" />
      </mesh>
      <mesh position={[0, 0.1, 1.2]}>
        <boxGeometry args={[5.2, 0.3, 0.4]} />
        <meshStandardMaterial color="#111" />
      </mesh>
    </group>
  );
};

export default RemoteBoss;

// Helper for consumers that want to build a NetBoss payload locally.
export const makeBossPlaceholder = (
  x = 25,
  z = 0,
  hp = 2500,
  max = 2500,
): NetBoss => ({
  t: 'boss',
  hp,
  max,
  p: [x, -0.05, z],
  r: 0,
});

// Keep THREE imported (silences unused warning in strict builds).
void THREE;
