export const REQUEST_TIMEOUT_MS = 60_000;

/**
 * GET JSON with a time limit. Throws on timeout, network failure, a non-2xx
 * status or an `{ error }` body. If the caller aborts `signal` it throws too;
 * callers check `signal.aborted` and stay silent.
 */
export async function fetchJson<T>(url: string, signal: AbortSignal, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort);

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, timeoutMs);

  try {
    const res = await fetch(url, { signal: controller.signal });
    const body = await res.json().catch((err) => {
      if (err instanceof SyntaxError) return null; // not JSON, e.g. a gateway error page
      throw err; // aborted, or the connection dropped mid-download
    });
    if (!res.ok || !body || body.error) {
      throw new Error(body?.error || `The server returned an error (${res.status}).`);
    }
    return body as T;
  } catch (err) {
    if (timedOut) throw new Error(`No answer after ${Math.round(timeoutMs / 1000)} seconds.`);
    if (err instanceof TypeError) throw new Error('Could not reach the server. Check your connection.');
    throw err;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export const errorMessage = (err: unknown): string =>
  err instanceof Error && err.message ? err.message : 'Something went wrong.';
