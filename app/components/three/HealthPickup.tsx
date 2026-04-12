'use client';

/**
 * HealthPickup — rotating glowing green cross. Self-animates rotation
 * + bobbing via useFrame on a ref so it never causes React re-renders.
 *
 * Position is fixed at mount; the parent re-mounts the pickup if the id
 * changes (NorthKoreaModel keys by pickup id). Disposed when the backend
 * removes it from the broadcast list.
 */

import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

interface HealthPickupProps {
  position: [number, number, number];
}

const HealthPickup: React.FC<HealthPickupProps> = ({ position }) => {
  const groupRef = useRef<THREE.Group>(null);
  // Random phase so multiple pickups don't bob in unison
  const phaseRef = useRef<number>(Math.random() * Math.PI * 2);
  const baseY = position[1];

  useFrame((state) => {
    const g = groupRef.current;
    if (!g) return;
    const t = state.clock.getElapsedTime();
    g.rotation.y = t * 1.4;
    // baseY is the broadcast ground y (~-0.05). We float the cross 1.2 above
    // ground and bob ±0.25, matching the JSX initial position.
    g.position.y = baseY + 1.2 + Math.sin(t * 2 + phaseRef.current) * 0.25;
  });

  return (
    <>
      {/* Tall vertical beacon — fixed in world space (NOT inside groupRef
          so it doesn't bob/rotate with the cross). Visible from anywhere
          on the map so players can spot pickups even at long distance. */}
      <mesh position={[position[0], 6, position[2]]}>
        <cylinderGeometry args={[0.18, 0.18, 12, 6]} />
        <meshBasicMaterial color="#3aff7a" transparent opacity={0.55} />
      </mesh>

      {/* Rotating + bobbing cross (animated via groupRef in useFrame) */}
      <group ref={groupRef} position={[position[0], baseY + 1.2, position[2]]}>
        {/* Vertical bar — chunky */}
        <mesh>
          <boxGeometry args={[0.55, 2.4, 0.55]} />
          <meshStandardMaterial
            color="#3aff7a"
            emissive="#2dff66"
            emissiveIntensity={2.2}
            roughness={0.25}
            metalness={0.25}
          />
        </mesh>
        {/* Horizontal bar — chunky */}
        <mesh>
          <boxGeometry args={[2.4, 0.55, 0.55]} />
          <meshStandardMaterial
            color="#3aff7a"
            emissive="#2dff66"
            emissiveIntensity={2.2}
            roughness={0.25}
            metalness={0.25}
          />
        </mesh>
        {/* Bright halo sphere */}
        <mesh>
          <sphereGeometry args={[1.6, 14, 10]} />
          <meshBasicMaterial color="#3aff7a" transparent opacity={0.18} />
        </mesh>
        {/* Outer dim halo */}
        <mesh>
          <sphereGeometry args={[2.6, 14, 10]} />
          <meshBasicMaterial color="#3aff7a" transparent opacity={0.07} />
        </mesh>
      </group>
    </>
  );
};

// Memo so the parent's 60Hz useFrame state churn doesn't re-render pickups.
// Position is the only prop and only changes when a new pickup spawns.
export default React.memo(HealthPickup);
