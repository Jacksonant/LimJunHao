import { NextResponse } from 'next/server';

/**
 * Proxy + wake-up probe for the backend boss loop.
 *
 * On Render free tier the backend sleeps after ~15 min idle. The LobbyOverlay
 * calls this route before joining the realtime room; it returns 200 once the
 * Python process is warm and the boss loop has started broadcasting.
 *
 * Clients also call this every ~10 min while the NorthKorea section is visible
 * as a keep-warm ping.
 */

const BACKEND_API_BASE_URL =
  process.env.BACKEND_API_BASE_URL || 'http://localhost:8000';

// Render free-plan cold starts can take 30-60s.
const WAKE_TIMEOUT_MS = 75_000;

export const dynamic = 'force-dynamic';

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), WAKE_TIMEOUT_MS);

  try {
    const response = await fetch(`${BACKEND_API_BASE_URL}/health`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!response.ok) {
      return NextResponse.json(
        { ok: false, status: response.status, error: response.statusText },
        { status: 502 },
      );
    }

    const data = await response.json().catch(() => ({}));
    return NextResponse.json({ ok: true, backend: data });
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? 'Backend wake-up timed out'
        : error instanceof Error
          ? error.message
          : 'Unknown error';
    return NextResponse.json({ ok: false, error: message }, { status: 504 });
  } finally {
    clearTimeout(timeout);
  }
}
