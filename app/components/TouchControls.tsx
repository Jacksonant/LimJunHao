'use client';

/**
 * TouchControls — on-screen joystick and buttons for the tank game.
 *
 * Every control sends the same keyboard events the desktop game listens for
 * (PlayerTank, ChatPanel, VoicePanel, NorthKorea), so there is no second
 * input path to keep in sync. Shown only on touch screens (see App.css).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';

const JOYSTICK = 128;
const KNOB = 56;
const DEADZONE = 0.28;
const REACH = (JOYSTICK - KNOB) / 2;

const sendKey = (type: 'keydown' | 'keyup', key: string, repeat = false) =>
  window.dispatchEvent(new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true }));

/** Tracks held keys; repeats keydown like a real keyboard, releases on unmount. */
function useHeldKeys() {
  const held = useRef<Set<string>>(new Set());

  const setHeld = useCallback((keys: string[], among: string[]) => {
    for (const k of among) {
      const want = keys.includes(k);
      if (want && !held.current.has(k)) {
        held.current.add(k);
        sendKey('keydown', k);
      } else if (!want && held.current.has(k)) {
        held.current.delete(k);
        sendKey('keyup', k);
      }
    }
  }, []);

  useEffect(() => {
    const keys = held.current;
    const releaseAll = () => {
      for (const k of keys) sendKey('keyup', k);
      keys.clear();
    };
    // A key held through the countdown must register once the match starts.
    const repeat = setInterval(() => {
      for (const k of keys) sendKey('keydown', k, true);
    }, 150);
    window.addEventListener('blur', releaseAll);
    return () => {
      clearInterval(repeat);
      window.removeEventListener('blur', releaseAll);
      releaseAll();
    };
  }, []);

  return setHeld;
}

const MOVE_KEYS = ['w', 'a', 's', 'd'];

const Joystick: React.FC<{ setHeld: (keys: string[], among: string[]) => void }> = ({ setHeld }) => {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const pointer = useRef<number | null>(null);

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / REACH;
    let y = (e.clientY - (r.top + r.height / 2)) / REACH;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    setKnob({ x, y });

    const keys: string[] = [];
    if (y < -DEADZONE) keys.push('w');
    if (y > DEADZONE) keys.push('s');
    if (x < -DEADZONE) keys.push('a');
    if (x > DEADZONE) keys.push('d');
    setHeld(keys, MOVE_KEYS);
  };

  const release = (e: React.PointerEvent) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    setKnob({ x: 0, y: 0 });
    setHeld([], MOVE_KEYS);
  };

  return (
    <div
      className="touch-joystick"
      aria-label="Drive"
      style={{ width: JOYSTICK, height: JOYSTICK }}
      onPointerDown={(e) => {
        if (pointer.current !== null) return;
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => pointer.current === e.pointerId && move(e)}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <div
        className="touch-knob"
        style={{
          width: KNOB,
          height: KNOB,
          transform: `translate(calc(-50% + ${knob.x * REACH}px), calc(-50% + ${knob.y * REACH}px))`,
        }}
      />
    </div>
  );
};

interface HoldButtonProps {
  keyName: string;
  label: string;
  className?: string;
  setHeld: (keys: string[], among: string[]) => void;
}

const HoldButton: React.FC<HoldButtonProps> = ({ keyName, label, className = '', setHeld }) => {
  const up = () => setHeld([], [keyName]);
  return (
    <button
      type="button"
      className={`touch-button ${className}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setHeld([keyName], [keyName]);
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
    >
      {label}
    </button>
  );
};

const TouchControls: React.FC<{ online: boolean }> = ({ online }) => {
  const setHeld = useHeldKeys();
  // A tap also produces mouse events, and the game fires the cannon on any
  // left mousedown. Stop them here so only the Cannon button fires.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div className="touch-controls" onMouseDown={stop} onMouseUp={stop}>
      <Joystick setHeld={setHeld} />
      <div className="touch-actions">
        <div className="touch-row">
          {online && (
            <>
              <button type="button" className="touch-button touch-small" onClick={() => sendKey('keydown', 't')}>
                Chat
              </button>
              <HoldButton keyName="v" label="Talk" className="touch-small" setHeld={setHeld} />
              <HoldButton keyName="Tab" label="Squad" className="touch-small" setHeld={setHeld} />
            </>
          )}
          <HoldButton keyName="b" label="Rear" className="touch-small" setHeld={setHeld} />
        </div>
        <div className="touch-row">
          <HoldButton keyName=" " label="MG" setHeld={setHeld} />
          <HoldButton keyName="Enter" label="Cannon" className="touch-primary" setHeld={setHeld} />
        </div>
      </div>
    </div>
  );
};

export default TouchControls;
