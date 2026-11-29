'use client';

import React, { useEffect, useState } from 'react';
import * as THREE from 'three';
import {
  sampleRemoteTank,
  type RemoteTankBuffer,
} from '../../lib/multiplayer/useStateChannel';

interface MinimapProps {
  playerPosition: THREE.Vector3;
  /** Enemy dot: the AI tank offline, the boss online. */
  enemyPosition: THREE.Vector3;
  boundaryLimit: number;
  /** Other players (online mode). Live map, sampled ~10Hz. */
  alliesRef?: { current: Map<string, RemoteTankBuffer> };
  /** Lay out in normal flow (inside a HUD column) instead of fixed. */
  inline?: boolean;
}

const SELF_COLOR = '#9a9a9a';
const ALLY_COLOR = '#3fa9ff';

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
  // Map world coords onto the inner battlefield square (10px inset) so a
  // tank in a corner stays fully on the map instead of half off the edge.
  const INSET = 10;
  const scale = (mapSize - INSET * 2) / (boundaryLimit * 2);
  const toMap = (v: number) =>
    INSET + (Math.max(-boundaryLimit, Math.min(boundaryLimit, v)) + boundaryLimit) * scale;

  const playerX = toMap(playerPosition.x);
  const playerZ = toMap(playerPosition.z);
  const enemyX = toMap(enemyPosition.x);
  const enemyZ = toMap(enemyPosition.z);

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
        backgroundColor: '#1a1a1a',
        border: '2px solid rgba(255, 255, 255, 0.2)',
        borderRadius: '8px',
        zIndex: inline ? undefined : 1000,
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)',
        transition: 'all 0.3s ease',
        cursor: 'pointer',
        overflow: 'hidden',
        // The parent fullscreen wrapper has pointerEvents:"none" so the
        // 3D canvas below can receive mouse input. Opt the minimap itself
        // back in so the click-to-expand works.
        pointerEvents: 'auto',
      }}
      onClick={() => setIsExpanded(!isExpanded)}
    >
      {/* Grid Background */}
      <div
        style={{
          position: 'absolute',
          top: '0',
          left: '0',
          width: '100%',
          height: '100%',
          backgroundImage: `
            linear-gradient(rgba(255,255,255,0.1) 1px, transparent 1px),
            linear-gradient(90deg, rgba(255,255,255,0.1) 1px, transparent 1px)
          `,
          backgroundSize: '20px 20px'
        }}
      />
      
      {/* Battlefield Area */}
      <div
        style={{
          position: 'absolute',
          top: '10px',
          left: '10px',
          width: `${mapSize - 20}px`,
          height: `${mapSize - 20}px`,
          backgroundColor: 'rgba(74, 93, 58, 0.3)',
          border: '1px solid rgba(74, 93, 58, 0.6)',
          borderRadius: '4px'
        }}
      />
      
      {/* Player Tank */}
      <div
        style={{
          position: 'absolute',
          left: `${playerX}px`,
          top: `${playerZ}px`,
          width: '10px',
          height: '10px',
          backgroundColor: SELF_COLOR,
          border: '2px solid #ffffff',
          borderRadius: '50%',
          transform: 'translate(-50%, -50%)',
          boxShadow: '0 0 4px rgba(0, 0, 0, 0.5)',
          zIndex: 3
        }}
      />
      
      {/* Allies (other players) */}
      {allies.map((a) => (
        <div
          key={a.id}
          style={{
            position: 'absolute',
            left: `${toMap(a.x)}px`,
            top: `${toMap(a.z)}px`,
            zIndex: 2,
            width: '8px',
            height: '8px',
            backgroundColor: ALLY_COLOR,
            border: '2px solid #ffffff',
            borderRadius: '50%',
            transform: 'translate(-50%, -50%)',
            boxShadow: '0 0 6px rgba(63, 169, 255, 0.6)',
          }}
        />
      ))}

      {/* Enemy Tank */}
      <div
        style={{
          position: 'absolute',
          left: `${enemyX}px`,
          top: `${enemyZ}px`,
          zIndex: 2,
          width: '10px',
          height: '10px',
          backgroundColor: '#ff0000',
          border: '2px solid #ffffff',
          borderRadius: '50%',
          transform: 'translate(-50%, -50%)',
          boxShadow: '0 0 8px rgba(255, 0, 0, 0.6)',
          animation: 'minimap-pulse 2s infinite 1s'
        }}
      />
      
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
          fontWeight: 'bold'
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
            borderRadius: '2px'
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
            <div style={{ width: '6px', height: '6px', backgroundColor: '#ff0000', borderRadius: '50%', marginRight: '4px' }} />
            Enemy
          </div>
        </div>
      )}
      

    </div>
  );
};

export default Minimap;