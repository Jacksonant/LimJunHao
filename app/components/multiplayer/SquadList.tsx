'use client';

/**
 * SquadList — compact ally list under the minimap (the always-on HUD).
 *
 * Shows only what you need at a glance: each teammate's name and a thin
 * health bar, plus a tiny link dot (green = direct link, grey = relay).
 * You are not listed — your own health is the bar at the bottom.
 * Full details (K/D, HP numbers, ping) live in the Tab scoreboard.
 */

import React from 'react';
import type { NetPlayer, PresenceTank } from '../../lib/multiplayer/types';

interface SquadListProps {
  players: PresenceTank[];
  selfAnonId: string | null;
  serverRoster: NetPlayer[];
  peerRtt?: Record<string, number>;
}

const PLAYER_MAX_HP = 100;

function hpColor(pct: number): string {
  if (pct > 50) return '#34c759';
  if (pct > 25) return '#ffcc00';
  if (pct > 10) return '#ff9500';
  return '#ff3b30';
}

const SquadList: React.FC<SquadListProps> = ({
  players,
  selfAnonId,
  serverRoster,
  peerRtt = {},
}) => {
  const allies = players.filter((p) => p.anonId !== selfAnonId);
  if (allies.length === 0) return null;
  const serverById = new Map(serverRoster.map((p) => [p.id, p]));

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        width: '120px',
        pointerEvents: 'none',
        color: 'white',
        textShadow: '0 1px 2px rgba(0,0,0,0.8)',
      }}
    >
      {allies.map((p) => {
        const srv = serverById.get(p.anonId);
        const hp = srv ? Math.max(0, Math.round(srv.hp)) : PLAYER_MAX_HP;
        const alive = srv ? srv.alive : true;
        const pct = alive ? Math.max(0, Math.min(100, (hp / PLAYER_MAX_HP) * 100)) : 0;
        const direct = peerRtt[p.anonId] !== undefined;
        return (
          <div key={p.anonId} style={{ opacity: alive ? 1 : 0.45 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                fontSize: '12px',
                fontWeight: 600,
                marginBottom: '3px',
              }}
            >
              <span
                title={direct ? 'Direct link' : 'Via relay server'}
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: '50%',
                  flexShrink: 0,
                  background: direct ? '#7ee08a' : 'rgba(255,255,255,0.35)',
                }}
              />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  textDecoration: alive ? 'none' : 'line-through',
                }}
              >
                {p.name}
              </span>
            </div>
            <div
              style={{
                height: '3px',
                borderRadius: '2px',
                background: 'rgba(255,255,255,0.18)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  background: hpColor(pct),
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

export default SquadList;
