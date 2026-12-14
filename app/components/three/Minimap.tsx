'use client';

/**
 * Minimap — player-centred, north-up.
 *
 * You are always the grey dot in the middle; the grid, the arena border
 * and everyone else move around you (like the minimap in most shooters),
 * so you can tell where you are and how close the walls are. Anyone
 * outside the view is pinned to the minimap edge in their direction,
 * slightly faded. Click to expand (shows more of the arena).
 */

import React, { useEffect, useState } from 'react';
import * as THREE from 'three';
import {
  sampleRemoteTank,
  type RemoteTankBuffer,
} from '../../lib/multiplayer/useStateChannel';

interface MinimapProps {
  playerPosition: THREE.Vector3;
  /** Enemy dot: the AI tank offline, the boss online. */
  enemyPosition: THREE.Vector3 | null;
  boundaryLimit: number;
  /** Other players (online mode). Live map, sampled ~10Hz. */
  alliesRef?: { current: Map<string, RemoteTankBuffer> };
  /** Lay out in normal flow (inside a HUD column) instead of fixed. */
  inline?: boolean;
}

const SELF_COLOR = '#9a9a9a';
const ALLY_COLOR = '#3fa9ff';
const ENEMY_COLOR = '#ff3b30';
/** World units from the centre to the minimap edge. */
const VIEW_HALF = 32;
const VIEW_HALF_EXPANDED = 56;
/** World units between grid lines. */
const GRID_STEP = 10;
/** Keep pinned dots this many px inside the edge. */
const EDGE_PAD = 7;
/** Positions arrive at ~10Hz; glide between them so the map scrolls smoothly. */
const GLIDE = '100ms linear';

const Minimap: React.FC<MinimapProps> = ({
  playerPosition,
  enemyPosition,
  boundaryLimit,
  alliesRef,
  inline = false,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  // Allies live in a ref that changes without re-rendering us, so poll it.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!alliesRef) return;
    const id = setInterval(() => setTick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, [alliesRef]);
  const now = Date.now();
  const allies = alliesRef
    ? Array.from(alliesRef.current.entries()).map(([id, buf]) => {
        const pose = sampleRemoteTank(buf, now);
        return { id, x: pose.p[0], z: pose.p[2] };
      })
    : [];

  const mapSize = isExpanded ? 200 : 120;
  const half = mapSize / 2;
  const viewHalf = isExpanded ? VIEW_HALF_EXPANDED : VIEW_HALF;
  const px = half / viewHalf; // pixels per world unit
  const cx = playerPosition.x;
  const cz = playerPosition.z;

  /** World → minimap px, relative to the player at the centre. */
  const project = (x: number, z: number) => ({
    left: half + (x - cx) * px,
    top: half + (z - cz) * px,
  });

  /** Like project(), but pins off-view points to the edge (same bearing). */
  const projectPinned = (x: number, z: number) => {
    const dx = (x - cx) * px;
    const dz = (z - cz) * px;
    const limit = half - EDGE_PAD;
    const m = Math.max(Math.abs(dx), Math.abs(dz));
    if (m <= limit) return { left: half + dx, top: half + dz, pinned: false };
    const k = limit / m;
    return { left: half + dx * k, top: half + dz * k, pinned: true };
  };

  const arena = project(-boundaryLimit, -boundaryLimit);
  const arenaSize = boundaryLimit * 2 * px;
  const gridPx = GRID_STEP * px;
  // Shift the grid opposite to our movement so it scrolls under us.
  const gridOffsetX = half - cx * px;
  const gridOffsetZ = half - cz * px;
  const enemy = enemyPosition ? projectPinned(enemyPosition.x, enemyPosition.z) : null;

  const dot = (
    color: string,
    size: number,
    pos: { left: number; top: number; pinned?: boolean },
    z: number,
    glow: string,
  ): React.CSSProperties => ({
    position: 'absolute',
    left: `${pos.left}px`,
    top: `${pos.top}px`,
    width: `${size}px`,
    height: `${size}px`,
    backgroundColor: color,
    border: '2px solid #ffffff',
    borderRadius: '50%',
    transform: 'translate(-50%, -50%)',
    boxShadow: glow,
    opacity: pos.pinned ? 0.6 : 1,
    zIndex: z,
    transition: `left ${GLIDE}, top ${GLIDE}, opacity 0.2s ease`,
  });

  return (
    <div
      className="minimap-container"
      style={{
        position: inline ? 'relative' : 'fixed',
        top: inline ? undefined : '20px',
        left: inline ? undefined : '20px',
        flexShrink: 0,
        width: `${mapSize}px`,
        height: `${mapSize}px`,
        backgroundColor: '#141414',
        border: '2px solid rgba(255, 255, 255, 0.2)',
        borderRadius: '8px',
        zIndex: inline ? undefined : 1000,
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)',
        transition: 'width 0.3s ease, height 0.3s ease',
        cursor: 'pointer',
        overflow: 'hidden',
        // The parent fullscreen wrapper has pointerEvents:"none" so the
        // 3D canvas below can receive mouse input. Opt the minimap itself
        // back in so the click-to-expand works.
        pointerEvents: 'auto',
      }}
      onClick={() => setIsExpanded(!isExpanded)}
    >
      {/* Arena floor + border, moving with the player */}
      <div
        style={{
          position: 'absolute',
          left: `${arena.left}px`,
          top: `${arena.top}px`,
          width: `${arenaSize}px`,
          height: `${arenaSize}px`,
          backgroundColor: 'rgba(74, 93, 58, 0.35)',
          border: '2px solid rgba(255, 255, 255, 0.45)',
          boxSizing: 'border-box',
          transition: `left ${GLIDE}, top ${GLIDE}, width 0.3s ease, height 0.3s ease`,
        }}
      />

      {/* Grid, scrolling under the player */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: `
            linear-gradient(rgba(255,255,255,0.09) 1px, transparent 1px),
            linear-gradient(90deg, rgba(255,255,255,0.09) 1px, transparent 1px)
          `,
          backgroundSize: `${gridPx}px ${gridPx}px`,
          backgroundPosition: `${gridOffsetX}px ${gridOffsetZ}px`,
          transition: `background-position ${GLIDE}`,
        }}
      />

      {/* Allies (other players) */}
      {allies.map((a) => (
        <div
          key={a.id}
          style={dot(ALLY_COLOR, 8, projectPinned(a.x, a.z), 2, '0 0 6px rgba(63, 169, 255, 0.6)')}
        />
      ))}

      {/* Enemy / boss */}
      {enemy && <div style={dot(ENEMY_COLOR, 10, enemy, 2, '0 0 8px rgba(255, 59, 48, 0.6)')} />}

      {/* You — always in the centre */}
      <div style={dot(SELF_COLOR, 10, { left: half, top: half }, 3, '0 0 4px rgba(0, 0, 0, 0.5)')} />

      {/* Expand/Collapse Button */}
      <div
        style={{
          position: 'absolute',
          top: '4px',
          right: '4px',
          width: '16px',
          height: '16px',
          backgroundColor: 'rgba(255, 255, 255, 0.2)',
          borderRadius: '2px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '10px',
          color: '#ffffff',
          fontWeight: 'bold',
          zIndex: 4,
        }}
      >
        {isExpanded ? '−' : '+'}
      </div>

      {/* Legend */}
      {isExpanded && (
        <div
          style={{
            position: 'absolute',
            bottom: '8px',
            left: '8px',
            fontSize: '8px',
            color: '#ffffff',
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            padding: '4px',
            borderRadius: '2px',
            zIndex: 4,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2px' }}>
            <div style={{ width: '6px', height: '6px', backgroundColor: SELF_COLOR, borderRadius: '50%', marginRight: '4px' }} />
            You
          </div>
          {alliesRef && (
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2px' }}>
              <div style={{ width: '6px', height: '6px', backgroundColor: ALLY_COLOR, borderRadius: '50%', marginRight: '4px' }} />
              Ally
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <div style={{ width: '6px', height: '6px', backgroundColor: ENEMY_COLOR, borderRadius: '50%', marginRight: '4px' }} />
            Enemy
          </div>
        </div>
      )}
    </div>
  );
};

export default Minimap;
