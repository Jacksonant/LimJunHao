import { NextRequest, NextResponse } from 'next/server';

/**
 * Server-authoritative inter-player damage.
 * Body: { room_id, from_id, to_id, amount, weapon? }
 * Returns: { ok, hp, alive, killed }
 */

const BACKEND_API_BASE_URL =
  process.env.BACKEND_API_BASE_URL || 'http://localhost:8000';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const roomId = typeof body?.room_id === 'string' ? body.room_id : '';
    const fromId = typeof body?.from_id === 'string' ? body.from_id : '';
    const toId = typeof body?.to_id === 'string' ? body.to_id : '';
    if (!roomId || !fromId || !toId) {
      return NextResponse.json(
        { ok: false, error: 'missing room_id, from_id, or to_id' },
        { status: 400 },
      );
    }

    const response = await fetch(`${BACKEND_API_BASE_URL}/player/damage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_id: roomId,
        from_id: fromId,
        to_id: toId,
        amount: Number(body?.amount) || 0,
        weapon: typeof body?.weapon === 'string' ? body.weapon : 'shell',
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
