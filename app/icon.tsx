import { ImageResponse } from 'next/og';

// Google Search wants favicons sized in multiples of 48px.
export const size = { width: 96, height: 96 };
export const contentType = 'image/png';

// Favicon: "LJ" monogram.
export default function Icon() {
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
          fontSize: 50,
          fontWeight: 800,
          letterSpacing: -1,
          borderRadius: 20,
        }}
      >
        LJ
      </div>
    ),
    size,
  );
}
