'use client';

/**
 * MatchEndStats — boss-killed scoreboard with per-player kills/deaths/damage.
 *
 * Shown when remoteBoss.hp <= 0. The backend resets the boss (and per-match
 * counters) after MATCH_END_LINGER_SEC (8s) so the scoreboard naturally
 * vanishes when the next round starts.
 *
 * The MVP (most damage dealt) gets a gold highlight. Players are sorted by
 * damage desc, then kills desc.
 */

import React, { useEffect, useState } from 'react';
import type { NetPlayer, PresenceTank } from '../../lib/multiplayer/types';
import { getTank } from '../../lib/multiplayer/tankCatalog';

interface MatchEndStatsProps {
  players: NetPlayer[];
  presence: PresenceTank[];
  selfAnonId: string;
  /** Leave the match and go back to the menu. */
  onLeave?: () => void;
}

const COUNTDOWN_SEC = 8;

const MatchEndStats: React.FC<MatchEndStatsProps> = ({ players, presence, selfAnonId, onLeave }) => {
  const [countdown, setCountdown] = useState(COUNTDOWN_SEC);
  useEffect(() => {
    const interval = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const presenceById = new Map(presence.map((p) => [p.anonId, p]));

  const sorted = [...players].sort((a, b) => {
    if (b.damageDealt !== a.damageDealt) return b.damageDealt - a.damageDealt;
    return b.kills - a.kills;
  });

  const topDamage = sorted.length > 0 ? sorted[0].damageDealt : 0;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 55,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0,0,0,0.78)',
        backdropFilter: 'blur(8px)',
      }}
    >
      <div
        style={{
          padding: 'clamp(1.2rem, 4vw, 2rem) clamp(1rem, 4vw, 2.4rem)',
          borderRadius: '14px',
          background: 'rgba(15,15,15,0.95)',
          border: '1px solid rgba(255,255,255,0.18)',
          color: 'white',
          width: 'min(520px, 92vw)',
          maxHeight: '92%',
          overflowY: 'auto',
          boxShadow: '0 30px 80px rgba(0,0,0,0.6)',
        }}
      >
        <div
          style={{
            fontSize: '0.85rem',
            letterSpacing: '0.14em',
            opacity: 0.7,
            textTransform: 'uppercase',
            textAlign: 'center',
          }}
        >
          Boss Down
        </div>
        <h2
          style={{
            margin: '0.3rem 0 1.4rem',
            fontSize: '2.6rem',
            fontWeight: 900,
            color: '#ffcc33',
            textShadow: '0 0 20px rgba(255,200,60,0.3)',
            textAlign: 'center',
          }}
        >
          VICTORY
        </h2>

        {/* Header row */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1.6fr 0.7fr 0.7fr 1fr',
            gap: '0.5rem',
            padding: '0.4rem 0.7rem',
            fontSize: '0.75rem',
            letterSpacing: '0.1em',
            textTransform: 'uppercase',
            opacity: 0.55,
            borderBottom: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          <div>Player</div>
          <div style={{ textAlign: 'right' }}>Kills</div>
          <div style={{ textAlign: 'right' }}>Deaths</div>
          <div style={{ textAlign: 'right' }}>Damage</div>
        </div>

        {sorted.map((p) => {
          const isSelf = p.id === selfAnonId;
          const isMvp = p.damageDealt === topDamage && topDamage > 0;
          const pres = presenceById.get(p.id);
          const tank = pres ? getTank(pres.tankId) : null;
          const flag = tank?.flag ?? "";
          const name = pres?.name ?? p.id.slice(0, 6);
          return (
            <div
              key={p.id}
              style={{
                display: 'grid',
                gridTemplateColumns: '1.6fr 0.7fr 0.7fr 1fr',
                gap: '0.5rem',
                padding: '0.55rem 0.7rem',
                fontSize: '0.85rem',
                alignItems: 'center',
                borderLeft: isMvp
                  ? '3px solid #ffcc33'
                  : tank
                    ? `3px solid ${tank.tint}`
                    : '3px solid rgba(255,255,255,0.15)',
                background: isSelf
                  ? 'rgba(90,176,255,0.08)'
                  : isMvp
                    ? 'rgba(255,204,51,0.08)'
                    : 'transparent',
                marginTop: '0.2rem',
                borderRadius: '4px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {flag && <span style={{ fontSize: '1.05rem' }}>{flag}</span>}
                <span
                  style={{
                    fontWeight: isMvp ? 800 : isSelf ? 700 : 500,
                    color: isMvp ? '#ffcc33' : 'white',
                  }}
                >
                  {name}
                  {isSelf && (
                    <span style={{ opacity: 0.6, fontWeight: 400, marginLeft: '0.4rem' }}>
                      (you)
                    </span>
                  )}
                  {isMvp && (
                    <span
                      style={{
                        marginLeft: '0.4rem',
                        fontSize: '0.75rem',
                        padding: '0 0.35rem',
                        borderRadius: '3px',
                        background: '#ffcc33',
                        color: '#1a1400',
                        fontWeight: 800,
                      }}
                    >
                      MVP
                    </span>
                  )}
                </span>
              </div>
              <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {p.kills}
              </div>
              <div
                style={{
                  textAlign: 'right',
                  fontVariantNumeric: 'tabular-nums',
                  opacity: 0.7,
                }}
              >
                {p.deaths}
              </div>
              <div
                style={{
                  textAlign: 'right',
                  fontVariantNumeric: 'tabular-nums',
                  fontWeight: 700,
                  color: isMvp ? '#ffcc33' : '#5fff7f',
                }}
              >
                {p.damageDealt}
              </div>
            </div>
          );
        })}

        <div
          style={{
            marginTop: '1.4rem',
            fontSize: '0.78rem',
            opacity: 0.65,
            textAlign: 'center',
          }}
        >
          Next match in{' '}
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
        {onLeave && (
          <div style={{ marginTop: '1rem', textAlign: 'center' }}>
            <button
              type="button"
              onClick={onLeave}
              style={{
                minHeight: '44px',
                padding: '0.6rem 1.4rem',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.35)',
                background: 'transparent',
                color: 'white',
                fontSize: '0.95rem',
                cursor: 'pointer',
              }}
            >
              Leave match
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default MatchEndStats;
