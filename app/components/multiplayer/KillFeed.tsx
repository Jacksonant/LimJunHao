'use client';

/**
 * KillFeed — top-right column of recent kill events.
 *
 * Each entry shows "killer → victim" with country flag for the killer when
 * possible. The boss gets a red skull. Entries fade out after 6 seconds
 * (the parent controls expiration and passes the filtered list).
 */

import React from 'react';
import type { NetKill, NetPlayer } from '../../lib/multiplayer/types';

// NetPlayer doesn't carry presence info (name/country/tankId) — those live
// on the presence channel. The feed joins by anonId to look up flags + names.
interface KillFeedProps {
  kills: NetKill[];
  players: NetPlayer[];
  selfAnonId: string;
  /** anonId → display name (from presence), so the feed shows callsigns. */
  names?: Record<string, string>;
}

// Reach into the presence store for name + flag via the passed list.
// In practice NorthKorea.tsx passes room.players (PresenceTank[]).
// To keep the API simple we accept the authoritative roster here but only
// need IDs. Name lookup is cheaper if the parent supplies it — we do that
// via a side map below.
function shorten(id: string, max = 8): string {
  if (!id) return "?";
  if (id === "boss") return "BOSS";
  return id.length > max ? id.slice(0, max) : id;
}

const KillFeed: React.FC<KillFeedProps> = ({ kills, players, selfAnonId, names }) => {
  if (kills.length === 0) return null;

  // Build a local id→label cache from the server roster. The roster only
  // carries anonId, so we fall back to a short hex slice. (Real name/flag
  // comes from presence and is attached by the parent if desired — this
  // component stays broadcast-only.)
  const label = (id: string) => {
    if (id === "boss") return "BOSS";
    if (id === selfAnonId) return "You";
    if (names?.[id]) return names[id];
    const p = players.find((x) => x.id === id);
    return p ? shorten(p.id, 6) : shorten(id, 6);
  };

  return (
    <div
      style={{
        // Top-right, under the exit button — where most shooters put it.
        position: 'absolute',
        top: '56px',
        right: '16px',
        zIndex: 23,
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        alignItems: 'flex-end',
        pointerEvents: 'none',
      }}
    >
      {kills.slice(-4).map((k, i) => {
        const killerIsSelf = k.killer === selfAnonId;
        const victimIsSelf = k.victim === selfAnonId;
        const isBossKill = k.killer === "boss";
        const weaponIcon = k.weapon === "shell" ? "💥" : k.weapon === "bullet" ? "•" : "✕";
        return (
          <div
            key={`${k.ts}-${k.killer}-${k.victim}-${i}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '3px 8px',
              borderRadius: '4px',
              background: isBossKill
                ? 'rgba(90,0,0,0.55)'
                : 'rgba(0,0,0,0.45)',
              color: 'white',
              fontSize: '12px',
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
          >
            <span style={{ color: killerIsSelf ? '#5fff7f' : '#ffcc66' }}>
              {label(k.killer)}
            </span>
            <span style={{ opacity: 0.75 }}>{weaponIcon}</span>
            <span style={{ color: victimIsSelf ? '#ff6666' : '#bfe0ff' }}>
              {label(k.victim)}
            </span>
          </div>
        );
      })}
    </div>
  );
};

export default KillFeed;
