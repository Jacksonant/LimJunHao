import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

// iOS home-screen icon: same "LJ" monogram as the favicon.
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0b0b10',
          color: '#ffffff',
          fontSize: 92,
          fontWeight: 800,
          letterSpacing: -3,
        }}
      >
        LJ
      </div>
    ),
    size,
  );
}
