'use client';

/**
 * DeathOverlay — shown to the local player while they're dead.
 *
 * Shows the killer name, a red tint on screen, and a 5-second respawn
 * countdown that syncs with the backend's PLAYER_RESPAWN_SEC (5.0). The
 * backend flips `alive` back to true after 5s and the server-auth
 * reconciliation effect in NorthKoreaModel handles the actual respawn.
 */

import React, { useEffect, useState } from 'react';
import type { NetKill, NetPlayer } from '../../lib/multiplayer/types';

interface DeathOverlayProps {
  lastKill: NetKill | null;
  players: NetPlayer[];
  /** Callsigns by anonId (from room presence). */
  names?: Record<string, string>;
}

const RESPAWN_SEC = 5;

const DeathOverlay: React.FC<DeathOverlayProps> = ({ lastKill, players, names = {} }) => {
  // Local countdown, reset whenever a new death event arrives (by ts).
  const [countdown, setCountdown] = useState(RESPAWN_SEC);

  useEffect(() => {
    setCountdown(RESPAWN_SEC);
    const interval = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [lastKill?.ts]);

  const killerLabel = (() => {
    if (!lastKill) return "Destroyed";
    if (lastKill.killer === "boss") return "Destroyed by BOSS";
    const name = names[lastKill.killer];
    if (name) return `Destroyed by ${name}`;
    const p = players.find((x) => x.id === lastKill.killer);
    if (p) return `Destroyed by ${p.id.slice(0, 6)}`;
    return `Destroyed by ${lastKill.killer.slice(0, 6)}`;
  })();

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 45,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background:
          'radial-gradient(ellipse at center, rgba(120,0,0,0.3) 0%, rgba(40,0,0,0.85) 100%)',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          padding: '1.8rem 2.2rem',
          borderRadius: '12px',
          background: 'rgba(20,0,0,0.88)',
          border: '1px solid rgba(255,80,80,0.5)',
          color: 'white',
          textAlign: 'center',
          boxShadow: '0 0 40px rgba(255,0,0,0.25)',
          minWidth: '300px',
        }}
      >
        <div
          style={{
            fontSize: '0.8rem',
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            opacity: 0.8,
            marginBottom: '0.4rem',
          }}
        >
          {killerLabel}
        </div>
        <div
          style={{
            fontSize: '2.6rem',
            fontWeight: 900,
            color: '#ff5555',
            textShadow: '0 0 20px rgba(255,60,60,0.6)',
          }}
        >
          💀 KIA
        </div>
        <div
          style={{
            marginTop: '1rem',
            fontSize: '0.9rem',
            opacity: 0.85,
          }}
        >
          Respawn in{' '}
          <span
            style={{
              display: 'inline-block',
              minWidth: '1.2ch',
              fontWeight: 800,
              color: '#ffcc66',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {countdown}
          </span>{' '}
          s
        </div>
      </div>
    </div>
  );
};

export default DeathOverlay;
