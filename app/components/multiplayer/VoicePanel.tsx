'use client';

/**
 * VoicePanel — push-to-talk on V (hold to transmit, release to mute).
 *
 * Draws only a small "Mic on" / "Mic blocked" pill, and only while that's
 * true, so voice never clutters the screen.
 */

import React, { useEffect } from 'react';
import type { VoiceState } from '../../lib/multiplayer/useVoice';

interface VoicePanelProps {
  voice: VoiceState;
  /** Distance from the bottom edge (sits just above the key hints). */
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

  // Push-to-talk stays on V. Nothing is drawn unless the mic is live or
  // blocked — an always-on voice panel just covers the battlefield.
  if (!voice.micOn && !voice.micError) return null;

  return (
    <div
      className="tank-voice"
      style={{
        position: 'absolute',
        bottom: `${bottomOffset}px`,
        left: '16px',
        zIndex: 22,
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 10px',
        borderRadius: '999px',
        background: 'rgba(0,0,0,0.55)',
        color: voice.micError ? '#ffb4b4' : '#7ee08a',
        fontSize: '12px',
        fontWeight: 600,
        pointerEvents: 'none',
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: voice.micError ? '#ff6b6b' : '#7ee08a',
          boxShadow: voice.micError ? 'none' : '0 0 6px #7ee08a',
        }}
      />
      {voice.micError ? 'Mic blocked' : 'Mic on'}
    </div>
  );
};

export default VoicePanel;
