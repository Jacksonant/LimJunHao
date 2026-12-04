'use client';

import { useEffect, useState } from 'react';
import * as THREE from 'three';

/**
 * Load a texture without suspending the scene.
 *
 * `useLoader(TextureLoader, url)` suspends the whole <Canvas> until the
 * image arrives, so the hero showed a blank grey screen until a 1.9 MB
 * flag JPEG had downloaded. This returns null first (callers draw a plain
 * colour) and the texture once it's ready. One shared download per URL.
 */
const cache = new Map<string, Promise<THREE.Texture>>();

function loadTexture(url: string): Promise<THREE.Texture> {
  let p = cache.get(url);
  if (!p) {
    p = new THREE.TextureLoader().loadAsync(url);
    cache.set(url, p);
  }
  return p;
}

export function useLazyTexture(url: string): THREE.Texture | null {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let alive = true;
    loadTexture(url)
      .then((t) => {
        if (alive) setTexture(t);
      })
      .catch(() => {
        /* keep the plain colour if the image fails */
      });
    return () => {
      alive = false;
    };
  }, [url]);
  return texture;
}
