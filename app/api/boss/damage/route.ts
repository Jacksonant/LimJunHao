import { NextRequest, NextResponse } from 'next/server';

/**
 * Forwards client-reported boss damage to the authoritative backend.
 * Body: { room_id: string, amount: number, from_id?: string }
 * Returns: { hp, max, alive }
 *
 * The boss loop is the single source of truth for HP. Clients must NOT
 * decrement HP locally — they should wait for the next NetBoss broadcast
 * (or trust this endpoint's response if they need an immediate UI update).
 */

const BACKEND_API_BASE_URL =
  process.env.BACKEND_API_BASE_URL || 'http://localhost:8000';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const roomId = typeof body?.room_id === 'string' ? body.room_id : '';
    if (!roomId) {
      return NextResponse.json({ ok: false, error: 'missing room_id' }, { status: 400 });
    }

    const response = await fetch(`${BACKEND_API_BASE_URL}/boss/damage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_id: roomId,
        amount: Number(body?.amount) || 0,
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
    return NextResponse.json({ ok: true, ...data });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
