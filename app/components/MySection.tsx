'use client';

/**
 * MySection — empty scroll spacer that drives the V3/V4 camera holds.
 * Previously carried a side glass card with engineering copy; per
 * design the 3D tank is now the sole focus.
 */

import React from 'react';

const MySection: React.FC = () => {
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

export default MySection;
