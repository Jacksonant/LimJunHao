import { NextRequest, NextResponse } from 'next/server';

/**
 * LiveKit token mint for large voice rooms (>6 players).
 * Body: { room_id, anon_id, name }
 * Returns: { enabled, token?, url?, reason? }
 *
 * When the backend isn't configured for LiveKit (LIVEKIT_* env vars
 * missing), returns enabled=false so the client stays on the WebRTC mesh.
 */

const BACKEND_API_BASE_URL =
  process.env.BACKEND_API_BASE_URL || 'http://localhost:8000';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const roomId = typeof body?.room_id === 'string' ? body.room_id : '';
    const anonId = typeof body?.anon_id === 'string' ? body.anon_id : '';
    const name = typeof body?.name === 'string' ? body.name : 'Anon';
    if (!roomId || !anonId) {
      return NextResponse.json(
        { enabled: false, reason: 'missing room_id or anon_id' },
        { status: 400 },
      );
    }

    const response = await fetch(`${BACKEND_API_BASE_URL}/voice/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room_id: roomId, anon_id: anonId, name }),
    });
    const data = await response.json().catch(() => ({ enabled: false, reason: 'backend_json_error' }));
    return NextResponse.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ enabled: false, reason: message }, { status: 500 });
  }
}
