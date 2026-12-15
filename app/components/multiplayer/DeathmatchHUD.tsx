'use client';

/**
 * Deathmatch screens: the score bar at the top while playing, and the
 * results card between rounds and at the end of a match. Everything comes
 * from the backend broadcast (NetBoss.dm + the player roster).
 */

import React from 'react';
import type { NetDeathmatch, NetPlayer, PresenceTank } from '../../lib/multiplayer/types';
import { getTank } from '../../lib/multiplayer/tankCatalog';

const roundsText = (dm: NetDeathmatch) =>
  dm.rounds === 1 ? 'ONE ROUND' : `ROUND ${dm.round} · BEST OF ${dm.rounds}`;

function nameOf(id: string | null, presence: PresenceTank[], selfAnonId: string) {
  if (!id) return 'Nobody';
  if (id === selfAnonId) return 'You';
  return presence.find((p) => p.anonId === id)?.name ?? 'A player';
}

interface ScoreBarProps {
  dm: NetDeathmatch;
  players: NetPlayer[];
  presence: PresenceTank[];
  selfAnonId: string;
  /** Results card only: leave the match and go back to the menu. */
  onLeave?: () => void;
}

/** Top-centre bar: round, target, your kills and the leader's. */
export const DeathmatchScoreBar: React.FC<ScoreBarProps> = ({ dm, players, presence, selfAnonId }) => {
  const self = players.find((p) => p.id === selfAnonId);
  const myKills = self?.kills ?? 0;
  const others = players.filter((p) => p.id !== selfAnonId);
  const leader = [...others].sort((a, b) => b.kills - a.kills)[0];
  const pct = Math.max(0, Math.min(100, (myKills / dm.target) * 100));
  return (
    <div
      className="tank-enemy-health"
      style={{
        position: 'absolute',
        top: '18px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 20,
        width: 'min(360px, 50vw)',
        pointerEvents: 'none',
        textShadow: '0 1px 2px rgba(0,0,0,0.8)',
        color: 'white',
        background: 'rgba(0,0,0,0.45)',
        padding: '6px 10px',
        borderRadius: '8px',
      }}
    >
      <div
        className="dm-wide"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '12px',
          fontWeight: 700,
          letterSpacing: '0.08em',
          marginBottom: '4px',
        }}
      >
        <span>{roundsText(dm)}</span>
        <span style={{ opacity: 0.8 }}>FIRST TO {dm.target}</span>
      </div>
      {/* Phones: one short line, so it fits above the health bar */}
      <div
        className="dm-narrow"
        style={{
          justifyContent: 'space-between',
          gap: '6px',
          fontSize: '12px',
          fontWeight: 700,
          marginBottom: '4px',
          whiteSpace: 'nowrap',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <span>
          You {myKills}/{dm.target}
        </span>
        <span style={{ opacity: 0.85, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {leader ? `${nameOf(leader.id, presence, selfAnonId)} ${leader.kills}` : 'No rivals'}
          {dm.rounds > 1 ? ` · R${dm.round}/${dm.rounds}` : ''}
        </span>
      </div>
      <div style={{ height: '5px', background: 'rgba(0,0,0,0.45)', borderRadius: '3px', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: '#5ab0ff', transition: 'width 0.3s ease' }} />
      </div>
      <div
        className="dm-wide"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '12px',
          marginTop: '4px',
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
          gap: '8px',
        }}
      >
        <span>
          You <b>{myKills}</b>
        </span>
        <span style={{ opacity: 0.8, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {leader ? (
            <>
              Best rival: {nameOf(leader.id, presence, selfAnonId)} <b>{leader.kills}</b>
            </>
          ) : (
            'Waiting for opponents…'
          )}
        </span>
      </div>
    </div>
  );
};

/** Card shown between rounds (round_end) and after the match (match_end). */
export const DeathmatchResults: React.FC<ScoreBarProps> = ({ dm, players, presence, selfAnonId, onLeave }) => {
  const matchOver = dm.phase === 'match_end';
  const winnerId = matchOver ? dm.matchWinner : dm.roundWinner;
  const winnerName = nameOf(winnerId, presence, selfAnonId);
  const youWon = winnerId === selfAnonId;
  const presenceById = new Map(presence.map((p) => [p.anonId, p]));
  const sorted = [...players].sort(
    (a, b) =>
      (dm.wins[b.id] ?? 0) - (dm.wins[a.id] ?? 0) || b.kills - a.kills || a.deaths - b.deaths,
  );
  const cols = dm.rounds > 1 ? '1.6fr 0.6fr 0.6fr 0.8fr' : '1.6fr 0.6fr 0.6fr';

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 55,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0,0,0,0.72)',
        backdropFilter: 'blur(8px)',
      }}
    >
      <div
        style={{
          width: 'min(520px, 92vw)',
          maxHeight: '90%',
          overflowY: 'auto',
          padding: 'clamp(1.2rem, 4vw, 2rem)',
          borderRadius: '14px',
          background: 'rgba(15,15,15,0.95)',
          border: '1px solid rgba(255,255,255,0.18)',
          color: 'white',
          boxShadow: '0 30px 80px rgba(0,0,0,0.6)',
        }}
      >
        <div
          style={{
            fontSize: '0.8rem',
            letterSpacing: '0.14em',
            opacity: 0.7,
            textTransform: 'uppercase',
            textAlign: 'center',
          }}
        >
          {matchOver ? 'Match over' : `Round ${dm.round} of ${dm.rounds} over`}
        </div>
        <h2
          style={{
            margin: '0.3rem 0 1.2rem',
            fontSize: 'clamp(1.6rem, 6vw, 2.3rem)',
            fontWeight: 900,
            color: youWon ? '#ffcc33' : 'white',
            textAlign: 'center',
          }}
        >
          {youWon
            ? matchOver
              ? 'You win the match'
              : 'You win the round'
            : `${winnerName} ${matchOver ? 'wins the match' : 'wins the round'}`}
        </h2>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: cols,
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
          {dm.rounds > 1 && <div style={{ textAlign: 'right' }}>Rounds</div>}
        </div>

        {sorted.map((p) => {
          const isSelf = p.id === selfAnonId;
          const isWinner = p.id === winnerId;
          const pres = presenceById.get(p.id);
          const tank = pres ? getTank(pres.tankId) : null;
          return (
            <div
              key={p.id}
              style={{
                display: 'grid',
                gridTemplateColumns: cols,
                gap: '0.5rem',
                padding: '0.55rem 0.7rem',
                fontSize: '0.85rem',
                alignItems: 'center',
                borderLeft: isWinner
                  ? '3px solid #ffcc33'
                  : `3px solid ${tank?.tint ?? 'rgba(255,255,255,0.15)'}`,
                background: isSelf ? 'rgba(90,176,255,0.08)' : 'transparent',
                marginTop: '0.2rem',
                borderRadius: '4px',
              }}
            >
              <div style={{ display: 'flex', gap: '0.5rem', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                {tank?.flag && <span>{tank.flag}</span>}
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontWeight: isWinner || isSelf ? 700 : 500,
                    color: isWinner ? '#ffcc33' : 'white',
                  }}
                >
                  {pres?.name ?? 'Player'}
                  {isSelf && <span style={{ opacity: 0.6, fontWeight: 400 }}> (you)</span>}
                </span>
              </div>
              <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{p.kills}</div>
              <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', opacity: 0.7 }}>{p.deaths}</div>
              {dm.rounds > 1 && (
                <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#ffcc66', fontWeight: 700 }}>
                  {dm.wins[p.id] ?? 0}
                </div>
              )}
            </div>
          );
        })}

        <div style={{ marginTop: '1.3rem', fontSize: '0.78rem', opacity: 0.65, textAlign: 'center' }}>
          {matchOver ? 'New match' : `Round ${dm.round + 1}`} starts in{' '}
          <b style={{ color: '#ffcc66', fontVariantNumeric: 'tabular-nums' }}>{dm.left}</b> s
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
