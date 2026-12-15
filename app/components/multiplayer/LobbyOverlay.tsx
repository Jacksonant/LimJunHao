'use client';

/**
 * LobbyOverlay — Phase 1.
 *
 * Replaces (well, wraps) the existing "Click to play" CTA on the NorthKorea
 * section. Flow:
 *   1. Player fills in name / mode (boss raid or deathmatch, with its kill
 *      target and rounds) / tank / control scheme.
 *   2. DEPLOY calls onReady(opts) right away; the parent joins the room and
 *      starts the game. Waking the game server happens in the background
 *      (see NorthKorea.tsx), so nobody waits on a spinner here.
 */

import React, { useEffect, useState } from 'react';
import {
  TANK_CATALOG,
  DEFAULT_TANK_ID,
} from '../../lib/multiplayer/tankCatalog';
import type {
  ControlScheme,
  GameMode,
  TankId,
} from '../../lib/multiplayer/types';
import {
  DEFAULT_MATCH,
  listOpenDeathmatches,
  type OpenMatch,
  type RoomJoinOptions,
} from '../../lib/multiplayer/useRoom';

const KILL_TARGETS = [5, 10, 15, 20];
const ROUND_OPTIONS = [1, 3, 5];

export const roundsLabel = (rounds: number) => (rounds === 1 ? '1 round' : `Best of ${rounds}`);

interface BossStatus {
  running?: boolean;
  boss?: { hp: number; max: number };
}

interface LobbyOverlayProps {
  onReady: (opts: RoomJoinOptions, boss: BossStatus | null) => void;
  onCancel?: () => void;
}


// Same look as the control-scheme buttons below.
const optionStyle = (active: boolean, extra: React.CSSProperties): React.CSSProperties => ({
  borderRadius: '8px',
  cursor: 'pointer',
  border: active ? '2px solid #5ab0ff' : '1px solid rgba(255,255,255,0.18)',
  background: active ? 'rgba(90,176,255,0.15)' : 'rgba(255,255,255,0.04)',
  color: 'white',
  ...extra,
});

const LobbyOverlay: React.FC<LobbyOverlayProps> = ({ onReady, onCancel }) => {
  const [name, setName] = useState('');
  const [tankId, setTankId] = useState<TankId>(DEFAULT_TANK_ID);
  const [controlScheme, setControlScheme] = useState<ControlScheme>('cs');
  const [mode, setMode] = useState<GameMode>(DEFAULT_MATCH.mode);
  const [killTarget, setKillTarget] = useState(DEFAULT_MATCH.killTarget);
  const [rounds, setRounds] = useState(DEFAULT_MATCH.rounds);
  // Deathmatches with players in them right now. null = not known yet
  // (first check still running, or every check so far failed), so the
  // lobby never claims "nobody is playing" without having asked.
  const [openMatches, setOpenMatches] = useState<OpenMatch[] | null>(null);
  useEffect(() => {
    if (mode !== 'deathmatch') return;
    let cancelled = false;
    // Checks overlap on a slow connection (one can take longer than the
    // gap between them). Use any answer newer than the one on screen, so
    // an older answer can't overwrite a newer one, yet a slow network
    // still gets answers.
    let issued = 0;
    let shown = 0;
    const load = () => {
      const seq = ++issued;
      listOpenDeathmatches()
        .then((m) => {
          if (cancelled || seq <= shown) return;
          shown = seq;
          setOpenMatches(m);
        })
        .catch(() => undefined); // keep the last answer
    };
    load();
    const interval = setInterval(load, 4_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [mode]);

  const selectedTank = TANK_CATALOG.find((t) => t.id === tankId) ?? TANK_CATALOG[0];

  const canSubmit = name.trim().length >= 1 && name.trim().length <= 20;

  // Join right away. Tanks see each other through Supabase / the direct
  // link, which don't need the game server; only the boss does. The
  // server (Render free plan) can take a minute to wake, so NorthKorea
  // wakes it in the background and shows a small in-game note until the
  // boss arrives. Waiting here made players sit on a spinner and look
  // "stuck", and a player who gave up never joined the room at all.
  const handleJoin = () => {
    if (!canSubmit) return;
    onReady(
      {
        name: name.trim(),
        country: selectedTank.country,
        tankId,
        controlScheme,
        match: { mode, killTarget, rounds },
      },
      null,
    );
  };

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 40,
        boxSizing: 'border-box',
        padding: '12px 0',
        background: 'rgba(0,0,0,0.82)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div
        className="lobby-card"
        style={{
          width: 'min(520px, 92vw)',
          maxHeight: '100%',
          overflowY: 'auto',
          padding: 'clamp(1rem, 4vw, 2rem)',
          borderRadius: '14px',
          background: 'rgba(15,15,15,0.95)',
          border: '1px solid rgba(255,255,255,0.18)',
          color: 'white',
          boxShadow: '0 24px 72px rgba(0,0,0,0.6)',
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: '1.6rem',
            fontWeight: 800,
            letterSpacing: '0.02em',
          }}
        >
          Join the Tank Battle
        </h2>
        <p
          style={{
            margin: '0.4rem 0 1.4rem',
            opacity: 0.75,
            fontSize: '0.9rem',
          }}
        >
          {mode === 'boss'
            ? 'Team up with other players against the boss.'
            : 'Every tank for itself. First to the kill target wins the round.'}
        </p>

        {/* Name */}
        <label
          htmlFor="lobby-callsign"
          style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.3rem', opacity: 0.85 }}
        >
          Callsign
        </label>
        <input
          id="lobby-callsign"
          className="lobby-input"
          type="text"
          value={name}
          maxLength={20}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Iron Tiger"
          style={{
            width: '100%',
            padding: '0.7rem 0.9rem',
            borderRadius: '8px',
            background: 'rgba(255,255,255,0.08)',
            border: '1px solid rgba(255,255,255,0.18)',
            color: 'white',
            fontSize: '1rem',
          }}
        />

        {/* Mode */}
        <div style={{ marginTop: '1.1rem' }}>
          <div style={{ fontSize: '0.8rem', marginBottom: '0.4rem', opacity: 0.75 }}>
            Mode
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            {(
              [
                { id: 'boss' as GameMode, label: 'Boss Raid', desc: 'Everyone vs the boss' },
                { id: 'deathmatch' as GameMode, label: 'Deathmatch', desc: 'Players vs players' },
              ]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={m.id === mode}
                onClick={() => setMode(m.id)}
                style={optionStyle(m.id === mode, { flex: 1, padding: '0.7rem', textAlign: 'left' })}
              >
                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{m.label}</div>
                <div style={{ fontSize: '0.75rem', opacity: 0.7, marginTop: '0.2rem' }}>{m.desc}</div>
              </button>
            ))}
          </div>

          {mode === 'deathmatch' && (
            <div style={{ marginTop: '0.8rem', display: 'grid', gap: '0.7rem' }}>
              <div>
                <div style={{ fontSize: '0.75rem', marginBottom: '0.35rem', opacity: 0.65 }}>
                  Kills to win a round
                </div>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  {KILL_TARGETS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={k === killTarget}
                      onClick={() => setKillTarget(k)}
                      style={optionStyle(k === killTarget, { flex: 1, padding: '0.5rem 0', fontWeight: 700 })}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', marginBottom: '0.35rem', opacity: 0.65 }}>
                  Rounds
                </div>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  {ROUND_OPTIONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={r === rounds}
                      onClick={() => setRounds(r)}
                      style={optionStyle(r === rounds, { flex: 1, padding: '0.5rem 0', fontWeight: 600 })}
                    >
                      {roundsLabel(r)}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ fontSize: '0.75rem', opacity: 0.6, lineHeight: 1.5 }}>
                {openMatches === null
                  ? 'Checking for a match being played…'
                  : openMatches.length === 0
                    ? 'No deathmatch running right now. You\'ll start one with these settings, and anyone who picks Deathmatch joins you.'
                    : 'A match is being played. You\'ll join it and play by its settings:'}
              </div>
              {openMatches && openMatches.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                  {openMatches.map((m) => {
                    const active = m.killTarget === killTarget && m.rounds === rounds;
                    return (
                      <button
                        key={`${m.killTarget}:${m.rounds}`}
                        type="button"
                        onClick={() => {
                          setKillTarget(m.killTarget);
                          setRounds(m.rounds);
                        }}
                        style={optionStyle(active, { padding: '0.4rem 0.6rem', fontSize: '0.75rem' })}
                      >
                        First to {m.killTarget} · {roundsLabel(m.rounds)} · {m.players}{' '}
                        {m.players === 1 ? 'player' : 'players'}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Tank picker */}
        <div style={{ marginTop: '1.1rem' }}>
          <div style={{ fontSize: '0.8rem', marginBottom: '0.4rem', opacity: 0.75 }}>
            Tank
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5, 1fr)',
              gap: '0.4rem',
            }}
          >
            {TANK_CATALOG.map((t) => {
              const active = t.id === tankId;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTankId(t.id)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '0.25rem',
                    padding: '0.6rem 0.2rem',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    border: active
                      ? `2px solid ${t.tint}`
                      : '1px solid rgba(255,255,255,0.18)',
                    background: active
                      ? 'rgba(255,255,255,0.12)'
                      : 'rgba(255,255,255,0.04)',
                    color: 'white',
                    fontSize: '0.75rem',
                    lineHeight: 1.15,
                    transition: 'all 0.15s',
                  }}
                >
                  <span style={{ fontSize: '1.4rem' }}>{t.flag}</span>
                  <span style={{ fontWeight: active ? 700 : 500 }}>{t.label}</span>
                </button>
              );
            })}
          </div>
          <div style={{ marginTop: '0.4rem', fontSize: '0.75rem', opacity: 0.55 }}>
            {tankId === 'dprk'
              ? 'Original North Korea tank (default).'
              : 'CC0 model from Quaternius via Poly Pizza.'}
          </div>
        </div>

        {/* Control scheme (hidden on touch screens, which always use the
            on-screen joystick; see .lobby-controls in App.css) */}
        <div className="lobby-controls" style={{ marginTop: '1.1rem' }}>
          <div style={{ fontSize: '0.8rem', marginBottom: '0.4rem', opacity: 0.75 }}>
            Controls
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            {(
              [
                {
                  id: 'cs' as ControlScheme,
                  label: 'WASD + mouse',
                  desc: 'WASD to move, mouse to aim, click to fire',
                },
                {
                  id: 'dota' as ControlScheme,
                  label: 'Click to move',
                  desc: 'Right-click to move, Q/W/E/R abilities',
                },
              ]
            ).map((scheme) => {
              const active = scheme.id === controlScheme;
              return (
                <button
                  key={scheme.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setControlScheme(scheme.id)}
                  style={optionStyle(active, { flex: 1, padding: '0.7rem', textAlign: 'left' })}
                >
                  <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{scheme.label}</div>
                  <div style={{ fontSize: '0.75rem', opacity: 0.7, marginTop: '0.2rem' }}>
                    {scheme.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div
          style={{
            marginTop: '0.6rem',
            position: 'sticky',
            bottom: 0,
            background: 'rgb(15,15,15)',
            paddingTop: '1rem',
          }}
        >
          <div style={{ display: 'flex', gap: '0.6rem' }}>
            <button
              type="button"
              onClick={handleJoin}
              disabled={!canSubmit}
              style={{
                flex: 1,
                minHeight: '48px',
                padding: '0.9rem',
                borderRadius: '8px',
                border: 'none',
                background:
                  canSubmit
                    ? 'linear-gradient(135deg, #e60012 0%, #8a000a 100%)'
                    : 'rgba(255,255,255,0.08)',
                color: canSubmit ? 'white' : 'rgba(255,255,255,0.5)',
                fontWeight: 800,
                fontSize: '1rem',
                cursor: canSubmit ? 'pointer' : 'not-allowed',
                letterSpacing: '0.04em',
              }}
            >
              DEPLOY
            </button>
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                style={{
                  minHeight: '48px',
                  padding: '0.9rem 1.4rem',
                  borderRadius: '8px',
                  border: '1px solid rgba(255,255,255,0.35)',
                  background: 'transparent',
                  color: 'white',
                  fontSize: '1rem',
                  cursor: 'pointer',
                }}
              >
                Back
              </button>
            )}
          </div>
          {!canSubmit && (
            <div style={{ marginTop: '0.5rem', fontSize: '0.8rem', opacity: 0.8 }}>
              Enter a callsign to deploy
            </div>
          )}
        </div>

        <style>{`
          .lobby-input:focus-visible {
            outline: 2px solid #5ab0ff;
            outline-offset: 2px;
          }
          .lobby-card button:focus-visible {
            outline: 2px solid #5ab0ff;
            outline-offset: 2px;
          }
        `}</style>
      </div>
    </div>
  );
};

export default LobbyOverlay;
