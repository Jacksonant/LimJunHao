'use client';

/**
 * ChatPanel — bottom-left chat overlay. Toggled with T (or click the
 * collapsed badge). Compact when collapsed; full input when open.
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
    if (!text) return;
    onSend(text);
    setDraft('');
  };

  // Stop key events from bubbling to PlayerTank's keyboard handler so the
  // tank doesn't try to drive while typing.
  const stopBubble = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      style={{
        position: 'absolute',
        bottom: '140px',
        left: '20px',
        zIndex: 22,
        width: open ? '320px' : 'auto',
        background: 'rgba(0,0,0,0.65)',
        border: '1px solid rgba(255,255,255,0.15)',
        borderRadius: '8px',
        padding: open ? '0.6rem 0.7rem' : '0.4rem 0.7rem',
        color: 'white',
        fontSize: '0.78rem',
        backdropFilter: 'blur(4px)',
        transition: 'all 0.2s ease',
      }}
    >
      <div
        onClick={() => {
          setOpen((v) => !v);
          setTimeout(() => inputRef.current?.focus(), 0);
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.4rem',
          cursor: 'pointer',
          fontSize: '0.68rem',
          fontWeight: 700,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          opacity: 0.75,
          marginBottom: open ? '0.4rem' : 0,
        }}
      >
        <span>💬 Chat</span>
        <span style={{ opacity: 0.6, fontWeight: 400 }}>(T)</span>
        {!open && messages.length > 0 && (
          <span
            style={{
              marginLeft: 'auto',
              background: 'rgba(255,255,255,0.15)',
              borderRadius: '999px',
              padding: '0 0.45rem',
              fontSize: '0.65rem',
              fontWeight: 700,
            }}
          >
            {messages.length}
          </span>
        )}
      </div>

      {open && (
        <>
          <div
            ref={scrollRef}
            style={{
              maxHeight: '180px',
              overflowY: 'auto',
              marginBottom: '0.5rem',
              paddingRight: '0.25rem',
            }}
          >
            {messages.length === 0 ? (
              <div style={{ opacity: 0.5, fontStyle: 'italic' }}>No messages yet.</div>
            ) : (
              messages.map((m, i) => {
                const isSelf = m.anonId === selfAnonId;
                return (
                  <div key={`${m.anonId}-${m.ts}-${i}`} style={{ marginBottom: '0.3rem' }}>
                    <span
                      style={{
                        fontWeight: 700,
                        color: isSelf ? '#bfe0ff' : '#ffcc66',
                      }}
                    >
                      {m.name}
                    </span>
                    <span style={{ opacity: 0.55, fontSize: '0.7rem', marginLeft: '0.3rem' }}>
                      {new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <div style={{ marginLeft: '0.1rem', wordBreak: 'break-word' }}>{m.text}</div>
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', gap: '0.4rem' }}>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={stopBubble}
              onKeyUp={stopBubble}
              maxLength={200}
              placeholder="Press Enter to send…"
              style={{
                flex: 1,
                padding: '0.4rem 0.6rem',
                borderRadius: '6px',
                background: 'rgba(255,255,255,0.08)',
                border: '1px solid rgba(255,255,255,0.18)',
                color: 'white',
                fontSize: '0.78rem',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              style={{
                padding: '0.4rem 0.7rem',
                borderRadius: '6px',
                border: 'none',
                background: draft.trim() ? '#3a5fcd' : 'rgba(255,255,255,0.1)',
                color: 'white',
                fontWeight: 700,
                fontSize: '0.72rem',
                cursor: draft.trim() ? 'pointer' : 'not-allowed',
              }}
            >
              Send
            </button>
          </form>
        </>
      )}
    </div>
  );
};

export default ChatPanel;
