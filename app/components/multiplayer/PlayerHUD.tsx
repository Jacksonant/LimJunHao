'use client';

/**
 * PlayerHUD — the full squad scoreboard, shown while Tab is held (like the
 * scoreboard in most team shooters). Every player with HP, kills/deaths and
 * direct-link ping. The always-on HUD uses the compact SquadList instead.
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
  /** Direct-link round-trip ms per remote player; missing = via relay. */
  peerRtt?: Record<string, number>;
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
  peerRtt = {},
}) => {
  if (players.length === 0) return null;

  // O(1) lookup for the server roster.
  const serverById = new Map(serverRoster.map((p) => [p.id, p]));

  return (
    <div
      style={{
        position: 'absolute',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        zIndex: 40,
        background: 'rgba(12,12,12,0.82)',
        border: '1px solid rgba(255,255,255,0.12)',
        borderRadius: '12px',
        padding: '0.9rem 1.1rem',
        color: 'white',
        fontSize: '0.85rem',
        width: 'min(360px, 90vw)',
        backdropFilter: 'blur(8px)',
        pointerEvents: 'none',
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
              {!isSelf && (
                <span
                  style={{
                    fontSize: '0.62rem',
                    fontVariantNumeric: 'tabular-nums',
                    color:
                      peerRtt[p.anonId] === undefined
                        ? 'rgba(255,255,255,0.45)'
                        : peerRtt[p.anonId] < 50
                          ? '#5fff5f'
                          : '#ffe24a',
                  }}
                  title={
                    peerRtt[p.anonId] === undefined
                      ? 'No direct link yet — going through the server'
                      : 'Round trip over the direct link'
                  }
                >
                  {peerRtt[p.anonId] === undefined
                    ? 'relay'
                    : `${Math.max(1, Math.round(peerRtt[p.anonId]))}ms`}
                </span>
              )}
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
