'use client';

/**
 * TouchControls — on-screen joystick and buttons for the tank game.
 *
 * Every control sends the same keyboard events the desktop game listens for
 * (PlayerTank, ChatPanel, VoicePanel, NorthKorea), so there is no second
 * input path to keep in sync. Shown only on touch screens (see App.css).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';

const DEADZONE = 0.28;

/**
 * Joystick size from the screen: ~156px on a portrait phone, ~170px
 * sideways (was a fixed 128px, too small to hit reliably).
 */
function joystickSize() {
  if (typeof window === 'undefined') return 156;
  const short = Math.min(window.innerWidth, window.innerHeight * 1.1);
  return Math.round(Math.max(144, Math.min(176, short * 0.4)));
}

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

/**
 * Floating joystick: a touch anywhere in the lower-left zone puts the stick
 * under your thumb (like most mobile games); it returns to its resting
 * place on release.
 */
const Joystick: React.FC<{ setHeld: (keys: string[], among: string[]) => void }> = ({ setHeld }) => {
  const [size, setSize] = useState(156);
  useEffect(() => {
    const update = () => setSize(joystickSize());
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const knobSize = Math.round(size * 0.42);
  const reach = (size - knobSize) / 2;

  const [knob, setKnob] = useState({ x: 0, y: 0 });
  // Where the stick is centred while held (zone coords); null = resting.
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const pointer = useRef<number | null>(null);
  const zoneRef = useRef<HTMLDivElement>(null);

  const steer = (clientX: number, clientY: number, o: { x: number; y: number }) => {
    const r = zoneRef.current!.getBoundingClientRect();
    let x = (clientX - r.left - o.x) / reach;
    let y = (clientY - r.top - o.y) / reach;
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
    setOrigin(null);
    setKnob({ x: 0, y: 0 });
    setHeld([], MOVE_KEYS);
  };

  // Resting place: bottom-left corner of the zone, same spot as before.
  const restStyle: React.CSSProperties = {
    left: 0,
    bottom: 0,
  };
  const baseStyle: React.CSSProperties = origin
    ? { left: origin.x - size / 2, top: origin.y - size / 2 }
    : restStyle;

  return (
    <div
      ref={zoneRef}
      className="touch-joystick-zone"
      aria-label="Drive"
      onPointerDown={(e) => {
        if (pointer.current !== null) return;
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        // Keep the whole stick on screen even for a touch at the edge.
        const o = {
          x: Math.min(Math.max(e.clientX - r.left, size / 2), r.width - size / 2),
          y: Math.min(Math.max(e.clientY - r.top, size / 2), r.height - size / 2),
        };
        setOrigin(o);
        steer(e.clientX, e.clientY, o);
      }}
      onPointerMove={(e) => pointer.current === e.pointerId && origin && steer(e.clientX, e.clientY, origin)}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <div className="touch-joystick" style={{ width: size, height: size, position: 'absolute', ...baseStyle }}>
        <div
          className="touch-knob"
          style={{
            width: knobSize,
            height: knobSize,
            transform: `translate(calc(-50% + ${knob.x * reach}px), calc(-50% + ${knob.y * reach}px))`,
          }}
        />
      </div>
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
        <div className="touch-row touch-small-grid">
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
