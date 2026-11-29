'use client';

/**
 * Anonymous identity for multiplayer — no auth, no login, no PII.
 *
 * One fresh UUID per page load, kept only in memory. Every tab and window
 * is its own player, including duplicated tabs (Chrome copies a tab's
 * sessionStorage when duplicating it, so a stored id was shared) and
 * reloads (the old row is deleted on pagehide anyway).
 */

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  // Fallback for very old browsers
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

let pageAnonId: string | null = null;

export function getAnonId(): string {
  if (typeof window === 'undefined') return '';
  pageAnonId ??= uuid();
  // Exposed for test tooling / debugging only.
  (window as unknown as { __anonId?: string }).__anonId = pageAnonId;
  return pageAnonId;
}
