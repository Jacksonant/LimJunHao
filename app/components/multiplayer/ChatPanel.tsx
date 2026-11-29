'use client';

/**
 * ChatPanel — bottom-left game chat, styled like most multiplayer games:
 * closed, it shows only the newest few messages for a few seconds and then
 * fades them out (no box, no badge). T opens it with history + input;
 * Enter sends and closes, Esc closes.
 *
 * Auto-scrolls to bottom on new messages. Capped at 80 messages by useChat.
 */

import React, { useEffect, useRef, useState } from 'react';
import type { NetChatMessage } from '../../lib/multiplayer/types';

interface ChatPanelProps {
  messages: NetChatMessage[];
  selfAnonId: string;
  onSend: (text: string) => void;
}

const ChatPanel: React.FC<ChatPanelProps> = ({ messages, selfAnonId, onSend }) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Re-render once a second while closed so recent messages fade out.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (open) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [open]);

  // Toggle with T when not already typing in another field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        setOpen(false);
        inputRef.current?.blur();
        return;
      }
      if (e.key === 't' || e.key === 'T') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
          return; // user is typing somewhere else
        }
        e.preventDefault();
        setOpen((v) => !v);
        // Focus on next tick after the input mounts
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (text) onSend(text);
    setDraft('');
    setOpen(false);
    inputRef.current?.blur();
  };

  // Stop key events from bubbling to PlayerTank's keyboard handler so the
  // tank doesn't try to drive while typing.
  const stopBubble = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    // Esc closes the chat (and must not reach the game's Esc-to-exit).
    if (e.type === 'keydown' && e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  const line = (m: NetChatMessage, i: number, fade = 1) => (
    <div
      key={`${m.anonId}-${m.ts}-${i}`}
      style={{ marginBottom: '3px', opacity: fade, transition: 'opacity 0.8s ease' }}
    >
      <span style={{ fontWeight: 700, color: m.anonId === selfAnonId ? '#bfe0ff' : '#ffd479' }}>
        {m.name}:
      </span>{' '}
      <span style={{ wordBreak: 'break-word' }}>{m.text}</span>
    </div>
  );

  const VISIBLE_MS = 8000;
  const recent = messages.filter((m) => now - m.ts < VISIBLE_MS).slice(-4);

  return (
    <div
      style={{
        position: 'absolute',
        bottom: '64px',
        left: '16px',
        zIndex: 22,
        width: '300px',
        color: 'white',
        fontSize: '12px',
        textShadow: '0 1px 2px rgba(0,0,0,0.9)',
        pointerEvents: open ? 'auto' : 'none',
      }}
    >
      {!open &&
        recent.map((m, i) => line(m, i, now - m.ts > VISIBLE_MS - 1500 ? 0.25 : 1))}

      {open && (
        <div
          style={{
            background: 'rgba(0,0,0,0.55)',
            borderRadius: '8px',
            padding: '8px',
            backdropFilter: 'blur(4px)',
          }}
        >
          <div
            ref={scrollRef}
            style={{ maxHeight: '160px', overflowY: 'auto', marginBottom: '6px' }}
          >
            {messages.length === 0 ? (
              <div style={{ opacity: 0.5 }}>No messages yet.</div>
            ) : (
              messages.map((m, i) => line(m, i))
            )}
          </div>
          <form onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              // The input mounts when chat opens; autoFocus is reliable where
              // a setTimeout(focus) can run before React has mounted it.
              autoFocus
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={stopBubble}
              onKeyUp={stopBubble}
              maxLength={200}
              placeholder="Say something… (Enter to send, Esc to close)"
              style={{
                width: '100%',
                padding: '6px 8px',
                borderRadius: '6px',
                background: 'rgba(255,255,255,0.1)',
                border: '1px solid rgba(255,255,255,0.18)',
                color: 'white',
                fontSize: '12px',
                outline: 'none',
              }}
            />
          </form>
        </div>
      )}
    </div>
  );
};

export default ChatPanel;
