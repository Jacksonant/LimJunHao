'use client';

/**
 * Wreckage — smoke column + flickering embers for a destroyed tank.
 *
 * Drop it inside a tank's group while the tank is dead. Everything is
 * animated by mutating refs in one useFrame (no React re-renders), uses
 * unlit materials and no lights, so a few wrecks on screen stay cheap.
 */

import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

const PUFFS = 7;
const PUFF_LIFE = 2.6; // seconds for one puff to rise and fade
const EMBERS = 3;

interface WreckageProps {
  /** Where the smoke starts, in the tank's local space. */
  origin?: [number, number, number];
}

const Wreckage: React.FC<WreckageProps> = ({ origin = [0, 1.2, 0] }) => {
  const puffRefs = useRef<Array<THREE.Mesh | null>>([]);
  const emberRefs = useRef<Array<THREE.Mesh | null>>([]);

  // Stable per-puff randomness (drift direction, phase).
  const puffs = useMemo(
    () =>
      Array.from({ length: PUFFS }, (_, i) => ({
        phase: (i / PUFFS) * PUFF_LIFE,
        driftX: (Math.random() - 0.5) * 0.8,
        driftZ: (Math.random() - 0.5) * 0.8,
      })),
    [],
  );
  const embers = useMemo(
    () =>
      Array.from({ length: EMBERS }, (_, i) => ({
        x: (i - 1) * 0.55,
        z: (Math.random() - 0.5) * 0.6,
        speed: 9 + Math.random() * 6,
      })),
    [],
  );

  useFrame((state) => {
    const t = state.clock.getElapsedTime();
    puffs.forEach((p, i) => {
      const mesh = puffRefs.current[i];
      if (!mesh) return;
      const life = ((t + p.phase) % PUFF_LIFE) / PUFF_LIFE; // 0 → 1
      mesh.position.set(
        origin[0] + p.driftX * life,
        origin[1] + life * 4.5,
        origin[2] + p.driftZ * life,
      );
      const s = 0.5 + life * 1.6;
      mesh.scale.set(s, s, s);
      (mesh.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - life);
    });
    embers.forEach((e, i) => {
      const mesh = emberRefs.current[i];
      if (!mesh) return;
      const flicker = 0.75 + 0.35 * Math.sin(t * e.speed + i * 2.1);
      mesh.scale.set(flicker, flicker * 1.4, flicker);
    });
  });

  return (
    <group>
      {puffs.map((_, i) => (
        <mesh
          key={`puff-${i}`}
          ref={(m) => {
            puffRefs.current[i] = m;
          }}
        >
          <sphereGeometry args={[0.5, 8, 8]} />
          <meshBasicMaterial color="#2b2b2b" transparent opacity={0.5} depthWrite={false} />
        </mesh>
      ))}
      {embers.map((e, i) => (
        <mesh
          key={`ember-${i}`}
          position={[origin[0] + e.x, origin[1] - 0.2, origin[2] + e.z]}
          ref={(m) => {
            emberRefs.current[i] = m;
          }}
        >
          <coneGeometry args={[0.22, 0.6, 6]} />
          <meshBasicMaterial color={i % 2 ? '#ff7a1a' : '#ffb347'} transparent opacity={0.9} />
        </mesh>
      ))}
    </group>
  );
};

export default Wreckage;
