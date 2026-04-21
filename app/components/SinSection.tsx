'use client';

/**
 * SinSection — empty scroll spacer that drives the V1/V2 camera holds.
 * Previously carried a side glass card with specs + CTA; per design the
 * 3D tank is now the sole focus and all side wordings have been removed.
 */

import React from 'react';

const SinSection: React.FC = () => {
  return (
    <section
      aria-hidden
      style={{
        height: '250vh',
        background: 'transparent',
        position: 'relative',
        pointerEvents: 'none',
      }}
    />
  );
};

export default SinSection;
