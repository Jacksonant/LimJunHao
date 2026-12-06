'use client';

/**
 * LobbyOverlay — Phase 1.
 *
 * Replaces (well, wraps) the existing "Click to play" CTA on the NorthKorea
 * section. Flow:
 *   1. Player fills in name / country / tank / control scheme.
 *   2. DEPLOY calls onReady(opts) right away; the parent joins the room and
 *      starts the game. Waking the game server happens in the background
 *      (see NorthKorea.tsx), so nobody waits on a spinner here.
 */

import React, { useState } from 'react';
import {
  TANK_CATALOG,
  DEFAULT_TANK_ID,
} from '../../lib/multiplayer/tankCatalog';
import type {
  ControlScheme,
  TankId,
} from '../../lib/multiplayer/types';
import type { RoomJoinOptions } from '../../lib/multiplayer/useRoom';

interface BossStatus {
  running?: boolean;
  boss?: { hp: number; max: number };
}

interface LobbyOverlayProps {
  onReady: (opts: RoomJoinOptions, boss: BossStatus | null) => void;
  onCancel?: () => void;
}


const LobbyOverlay: React.FC<LobbyOverlayProps> = ({ onReady, onCancel }) => {
  const [name, setName] = useState('');
  const [tankId, setTankId] = useState<TankId>(DEFAULT_TANK_ID);
  const [controlScheme, setControlScheme] = useState<ControlScheme>('cs');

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
        background: 'rgba(0,0,0,0.82)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div
        style={{
          width: 'min(520px, 92vw)',
          maxHeight: '100%',
          overflowY: 'auto',
          padding: 'clamp(1rem, 4vw, 2rem)',
          borderRadius: '12px',
          background: 'rgba(20,20,20,0.92)',
          border: '1px solid rgba(255,255,255,0.12)',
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
          Fight the boss with other players. Pick your tank, country, and
          controls.
        </p>

        {/* Name */}
        <label
          style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.3rem', opacity: 0.75 }}
        >
          Callsign
        </label>
        <input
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
            outline: 'none',
          }}
        />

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
                    fontSize: '0.7rem',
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
          <div style={{ marginTop: '0.4rem', fontSize: '0.72rem', opacity: 0.55 }}>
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
                  label: 'CS-style',
                  desc: 'WASD + mouse aim, click to fire',
                },
                {
                  id: 'dota' as ControlScheme,
                  label: 'DOTA-style',
                  desc: 'Right-click to move, Q/W/E/R abilities',
                },
              ]
            ).map((scheme) => {
              const active = scheme.id === controlScheme;
              return (
                <button
                  key={scheme.id}
                  type="button"
                  onClick={() => setControlScheme(scheme.id)}
                  style={{
                    flex: 1,
                    padding: '0.7rem',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    border: active
                      ? '2px solid #5ab0ff'
                      : '1px solid rgba(255,255,255,0.18)',
                    background: active
                      ? 'rgba(90,176,255,0.15)'
                      : 'rgba(255,255,255,0.04)',
                    color: 'white',
                    textAlign: 'left',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{scheme.label}</div>
                  <div style={{ fontSize: '0.72rem', opacity: 0.7, marginTop: '0.2rem' }}>
                    {scheme.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div style={{ marginTop: '1.4rem', display: 'flex', gap: '0.6rem' }}>
          <button
            type="button"
            onClick={handleJoin}
            disabled={!canSubmit}
            style={{
              flex: 1,
              padding: '0.9rem',
              borderRadius: '8px',
              border: 'none',
              background:
                canSubmit
                  ? 'linear-gradient(135deg, #e60012 0%, #8a000a 100%)'
                  : 'rgba(255,255,255,0.08)',
              color: 'white',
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
                padding: '0.9rem 1.2rem',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.2)',
                background: 'transparent',
                color: 'white',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
          )}
        </div>

      </div>
    </div>
  );
};

export default LobbyOverlay;
