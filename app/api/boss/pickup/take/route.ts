import { NextRequest, NextResponse } from 'next/server';

/**
 * Forwards a pickup-take request to the authoritative backend, which
 * arbitrates "first wins" and returns whether this caller actually got it.
 *
 * Body: { room_id: string, pickup_id: string, from_id?: string }
 * Returns: { ok: boolean, heal: number, remaining: number }
 *
 * Clients should only apply +heal HP locally if ok=true.
 */

const BACKEND_API_BASE_URL =
  process.env.BACKEND_API_BASE_URL || 'http://localhost:8000';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const pickupId = typeof body?.pickup_id === 'string' ? body.pickup_id : '';
    const roomId = typeof body?.room_id === 'string' ? body.room_id : '';
    if (!pickupId || !roomId) {
      return NextResponse.json(
        { ok: false, error: 'missing pickup_id or room_id' },
        { status: 400 },
      );
    }

    const response = await fetch(`${BACKEND_API_BASE_URL}/boss/pickup/take`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_id: roomId,
        pickup_id: pickupId,
        from_id: typeof body?.from_id === 'string' ? body.from_id : '',
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return NextResponse.json(
        { ok: false, status: response.status, error: data?.detail || response.statusText },
        { status: 502 },
      );
    }
    return NextResponse.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
