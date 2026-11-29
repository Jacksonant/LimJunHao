import { NextRequest, NextResponse } from 'next/server';

/**
 * Player position heartbeat for boss AI targeting (1Hz from each playing
 * client). We tried reading positions from the Supabase Realtime websocket,
 * but Supabase doesn't fan out websocket-published broadcasts to other
 * websocket subscribers — only the REST broadcast API delivers to all.
 * So we keep a simple 1Hz HTTP heartbeat instead.
 *
 * Body: { room_id, anon_id, x, z, idle? }
 * idle=true: joined but not playing yet (keeps the seat, not a boss target).
 * Returns: { ok, hp, alive }
 */

const BACKEND_API_BASE_URL =
  process.env.BACKEND_API_BASE_URL || 'http://localhost:8000';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const roomId = typeof body?.room_id === 'string' ? body.room_id : '';
    const anonId = typeof body?.anon_id === 'string' ? body.anon_id : '';
    if (!roomId || !anonId) {
      return NextResponse.json(
        { ok: false, error: 'missing room_id or anon_id' },
        { status: 400 },
      );
    }

    const response = await fetch(`${BACKEND_API_BASE_URL}/player/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_id: roomId,
        anon_id: anonId,
        x: Number(body?.x) || 0,
        z: Number(body?.z) || 0,
        idle: body?.idle === true,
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
