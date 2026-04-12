'use client';

/**
 * PlayerHUD — squad list (top-right) showing every player in the room with
 * a slim HP bar + kills/deaths.
 *
 * Authoritative HP/kills/deaths come from the server roster (NetPlayer[])
 * broadcast at 5Hz. We fall back to full HP if a presence player isn't yet
 * in the server roster (one frame of the broadcast cycle).
 */

import React from 'react';
import type { NetPlayer, PresenceTank } from '../../lib/multiplayer/types';
import { getTank } from '../../lib/multiplayer/tankCatalog';

interface PlayerHUDProps {
  /** Presence list (names, countries, tank ids) */
  players: PresenceTank[];
  selfAnonId: string | null;
  /** Server-authoritative roster (hp, alive, kills, deaths) */
  serverRoster: NetPlayer[];
}

const PLAYER_MAX_HP = 100;

function hpColor(pct: number): string {
  if (pct > 75) return '#5fff5f';
  if (pct > 50) return '#ffe24a';
  if (pct > 25) return '#ff9a3c';
  if (pct > 10) return '#ff4a4a';
  return '#8a0000';
}

const PlayerHUD: React.FC<PlayerHUDProps> = ({
  players,
  selfAnonId,
  serverRoster,
}) => {
  if (players.length === 0) return null;

  // O(1) lookup for the server roster.
  const serverById = new Map(serverRoster.map((p) => [p.id, p]));

  return (
    <div
      style={{
        // Top-right, just below the Exit Game button. Top-left is the minimap.
        position: 'absolute',
        top: '70px',
        right: '20px',
        zIndex: 22,
        background: 'rgba(0,0,0,0.55)',
        border: '1px solid rgba(255,255,255,0.12)',
        borderRadius: '8px',
        padding: '0.55rem 0.75rem',
        color: 'white',
        fontSize: '0.78rem',
        minWidth: '200px',
        maxWidth: '240px',
        backdropFilter: 'blur(4px)',
      }}
    >
      <div
        style={{
          fontSize: '0.68rem',
          fontWeight: 700,
          letterSpacing: '0.08em',
          opacity: 0.65,
          textTransform: 'uppercase',
          marginBottom: '0.45rem',
        }}
      >
        Squad ({players.length})
      </div>
      {players.map((p) => {
        const isSelf = p.anonId === selfAnonId;
        const tank = getTank(p.tankId);

        // Server-authoritative HP / kills / deaths. Falls back to full HP
        // if the presence player hasn't landed in the roster yet.
        const srv = serverById.get(p.anonId);
        const hp = srv ? Math.max(0, Math.round(srv.hp)) : PLAYER_MAX_HP;
        const alive = srv ? srv.alive : true;
        const kills = srv ? srv.kills : 0;
        const deaths = srv ? srv.deaths : 0;
        const pct = Math.max(0, Math.min(100, (hp / PLAYER_MAX_HP) * 100));
        const barColor = hpColor(pct);

        return (
          <div
            key={p.anonId}
            style={{
              padding: '0.3rem 0 0.35rem',
              borderLeft: `3px solid ${tank.tint}`,
              paddingLeft: '0.55rem',
              opacity: !alive ? 0.45 : isSelf ? 1 : 0.92,
            }}
          >
            {/* Row 1: flag + name + K/D + numeric HP */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                marginBottom: '0.25rem',
              }}
            >
              <span style={{ fontSize: '0.95rem' }}>{tank.flag}</span>
              <span
                style={{
                  fontWeight: isSelf ? 700 : 500,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  flex: 1,
                  minWidth: 0,
                  textDecoration: !alive ? 'line-through' : 'none',
                }}
              >
                {p.name}
                {isSelf && (
                  <span style={{ opacity: 0.55, fontWeight: 400, marginLeft: '0.3rem' }}>
                    (you)
                  </span>
                )}
              </span>
              <span
                style={{
                  fontSize: '0.66rem',
                  fontVariantNumeric: 'tabular-nums',
                  color: '#ffcc66',
                  opacity: 0.85,
                }}
                title="kills / deaths"
              >
                {kills}/{deaths}
              </span>
              <span
                style={{
                  fontSize: '0.68rem',
                  fontVariantNumeric: 'tabular-nums',
                  color: barColor,
                  fontWeight: 700,
                  minWidth: '2ch',
                  textAlign: 'right',
                }}
              >
                {alive ? hp : '💀'}
              </span>
            </div>

            {/* Row 2: HP bar */}
            <div
              style={{
                width: '100%',
                height: '5px',
                background: 'rgba(255,255,255,0.08)',
                borderRadius: '3px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${alive ? pct : 0}%`,
                  height: '100%',
                  background: barColor,
                  transition: 'width 0.2s ease',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default PlayerHUD;
