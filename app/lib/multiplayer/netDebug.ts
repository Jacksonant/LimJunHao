'use client';

/**
 * Opt-in network smoothness trace. Off unless the page URL contains
 * `?netdebug=1`, so it costs nothing in normal play.
 *
 * Records, per rendered frame, where our own tank really is (`local`) and
 * where each remote tank is drawn (`remote`), so two browsers on the same
 * machine can be compared on a shared wall clock (Date.now()).
 * Read it from the console / a test harness via `window.__netTrace`.
 */

interface TraceSample {
  t: number;
  x: number;
  z: number;
}

interface NetTrace {
  local: TraceSample[];
  remote: Record<string, TraceSample[]>;
}

const MAX_SAMPLES = 20_000;

export const NET_DEBUG =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).has('netdebug');

function getTrace(): NetTrace {
  const w = window as unknown as { __netTrace?: NetTrace };
  if (!w.__netTrace) w.__netTrace = { local: [], remote: {} };
  return w.__netTrace;
}

function push(arr: TraceSample[], s: TraceSample) {
  if (arr.length >= MAX_SAMPLES) arr.shift();
  arr.push(s);
}

export function traceLocal(x: number, z: number) {
  if (!NET_DEBUG) return;
  push(getTrace().local, { t: Date.now(), x, z });
}

export function traceRemote(id: string, x: number, z: number) {
  if (!NET_DEBUG) return;
  const trace = getTrace();
  const arr = (trace.remote[id] ??= []);
  push(arr, { t: Date.now(), x, z });
}
