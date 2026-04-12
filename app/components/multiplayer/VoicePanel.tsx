'use client';

/**
 * VoicePanel — bottom-right voice chat overlay.
 *
 * Push-to-talk on V (default). Hold V to transmit, release to mute.
 * Shows mic state, granted/denied, error, and the count of connected peers.
 */

import React, { useEffect } from 'react';
import type { VoiceState } from '../../lib/multiplayer/useVoice';

interface VoicePanelProps {
  voice: VoiceState;
  /** Height offset from the bottom — should match the control guide's
   *  total height so the voice panel sits directly above it. */
  bottomOffset?: number;
}

const VoicePanel: React.FC<VoicePanelProps> = ({ voice, bottomOffset = 50 }) => {
  // Push-to-talk on V
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        voice.setMicOn(true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        voice.setMicOn(false);
      }
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [voice]);

  const status = voice.micError
    ? 'denied'
    : voice.micOn
      ? 'transmitting'
      : voice.micGranted
        ? 'ready'
        : 'idle';

  const statusColor =
    status === 'transmitting' ? '#5fff5f'
      : status === 'denied' ? '#ff6666'
        : status === 'ready' ? '#bfe0ff'
          : '#888';

  return (
    <div
      style={{
        position: 'absolute',
        bottom: `${bottomOffset}px`,
        right: '16px',
        zIndex: 20,
        background: 'rgba(0,0,0,0.65)',
        border: `1px solid ${voice.micOn ? 'rgba(95,255,95,0.55)' : 'rgba(255,255,255,0.15)'}`,
        borderRadius: '8px',
        padding: '0.55rem 0.75rem',
        color: 'white',
        fontSize: '0.78rem',
        backdropFilter: 'blur(4px)',
        minWidth: '170px',
      }}
    >
      <div
        style={{
          fontSize: '0.68rem',
          fontWeight: 700,
          letterSpacing: '0.08em',
          opacity: 0.75,
          textTransform: 'uppercase',
          marginBottom: '0.3rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.4rem',
        }}
      >
        🎤 Voice
        <span style={{ opacity: 0.55, fontWeight: 400 }}>(hold V)</span>
        <span
          style={{
            marginLeft: 'auto',
            display: 'inline-block',
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: statusColor,
            boxShadow: voice.micOn ? '0 0 8px #5fff5f' : 'none',
          }}
        />
      </div>

      <div style={{ fontSize: '0.7rem', opacity: 0.85 }}>
        {voice.micError ? (
          <span style={{ color: '#ffb4b4' }}>Mic blocked</span>
        ) : (
          <>
            {voice.connectedPeers.length} peer{voice.connectedPeers.length === 1 ? '' : 's'}
            {voice.micOn && (
              <span style={{ color: '#5fff5f', fontWeight: 700, marginLeft: '0.5rem' }}>
                LIVE
              </span>
            )}
          </>
        )}
      </div>

      <button
        type="button"
        onMouseDown={() => voice.setMicOn(true)}
        onMouseUp={() => voice.setMicOn(false)}
        onMouseLeave={() => voice.setMicOn(false)}
        onTouchStart={(e) => { e.preventDefault(); voice.setMicOn(true); }}
        onTouchEnd={(e) => { e.preventDefault(); voice.setMicOn(false); }}
        style={{
          marginTop: '0.45rem',
          width: '100%',
          padding: '0.4rem',
          borderRadius: '6px',
          border: 'none',
          background: voice.micOn ? '#3aff7a' : 'rgba(255,255,255,0.1)',
          color: voice.micOn ? '#0a3a18' : 'white',
          fontWeight: 700,
          fontSize: '0.72rem',
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        {voice.micOn ? 'TRANSMITTING' : 'PUSH TO TALK'}
      </button>
    </div>
  );
};

export default VoicePanel;
