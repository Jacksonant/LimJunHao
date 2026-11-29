'use client';

/**
 * Anonymous identity for multiplayer — no auth, no login, no PII.
 *
 * One UUID per browser TAB (sessionStorage), kept across reloads of that
 * tab. It used to be one per browser (localStorage), which made two tabs
 * of the same browser the same player: each tab treated the other's tank
 * as its own and ignored it, so neither saw an ally.
 */

const STORAGE_KEY = 'lj.nk.anonId';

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

export function getAnonId(): string {
  if (typeof window === 'undefined') return '';
  try {
    let id = window.sessionStorage.getItem(STORAGE_KEY);
    if (!id) {
      id = uuid();
      window.sessionStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    // Storage blocked (privacy mode): keep one id for this page load.
    const w = window as unknown as { __ljAnonId?: string };
    w.__ljAnonId ??= uuid();
    return w.__ljAnonId;
  }
}
