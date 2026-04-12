'use client';

/**
 * GLBTankMesh — loads a CC0 Quaternius tank from /assets/models/tanks/*.glb
 * via drei's useGLTF and applies a per-country tint by overriding any
 * MeshStandardMaterial color found in the loaded scene.
 *
 * Used by RemoteTank when buffer.curr.tankId !== 'dprk'. The original DPRK
 * uses the in-code box mesh as the canonical fallback.
 */

import React, { useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';

interface GLBTankMeshProps {
  url: string;
  tint: string;
  scale?: number;
}

const GLBTankMesh: React.FC<GLBTankMeshProps> = ({ url, tint, scale = 1.4 }) => {
  const gltf = useGLTF(url);

  // Clone the scene + tinted materials so each instance is independent.
  // useGLTF caches the parsed scene, so multiple players using the same
  // model share GPU geometry/textures but get their own material instances.
  const tinted = useMemo(() => {
    const root = gltf.scene.clone(true);
    const tintColor = new THREE.Color(tint);
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      const cloneOne = (m: THREE.Material) => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        if ((c as { color?: THREE.Color }).color) {
          c.color.lerp(tintColor, 0.55);
        }
        return c;
      };
      if (Array.isArray(mat)) {
        mesh.material = mat.map(cloneOne);
      } else if (mat) {
        mesh.material = cloneOne(mat);
      }
    });
    return root;
  }, [gltf.scene, tint]);

  return <primitive object={tinted} scale={scale} />;
};

// Preload all GLBs in the catalog the first time any RemoteTank mounts so
// the first render of an unfamiliar tank doesn't hitch.
useGLTF.preload('/assets/models/tanks/tank_01.glb');
useGLTF.preload('/assets/models/tanks/tank_02.glb');
useGLTF.preload('/assets/models/tanks/tank_03.glb');
useGLTF.preload('/assets/models/tanks/tank_04.glb');

export default React.memo(GLBTankMesh);
