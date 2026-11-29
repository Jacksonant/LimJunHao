import { ImageResponse } from 'next/og';
import { PERSON } from './lib/site';

export const alt = `${PERSON.name} — ${PERSON.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// Link-preview image for social apps, chat apps and search results.
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '0 96px',
          background: 'linear-gradient(135deg, #0b0b10 0%, #1a1030 60%, #062a33 100%)',
          color: '#ffffff',
        }}
      >
        <div style={{ fontSize: 30, color: 'rgba(255,255,255,0.6)', marginBottom: 16 }}>
          limjunhao.com
        </div>
        <div style={{ fontSize: 96, fontWeight: 800, letterSpacing: -2 }}>{PERSON.name}</div>
        <div style={{ fontSize: 40, color: 'rgba(255,255,255,0.8)', marginTop: 12 }}>
          {PERSON.tagline}
        </div>
        <div style={{ fontSize: 28, color: 'rgba(255,255,255,0.55)', marginTop: 40 }}>
          3D web · real-time multiplayer · AI tools
        </div>
      </div>
    ),
    size,
  );
}
