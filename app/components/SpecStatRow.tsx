'use client';

/**
 * SpecStatRow — a single engineering stat row used by SinSection +
 * MySection. Premium-reveal pattern:
 *   • IntersectionObserver trigger (fires once when >= 30 % visible).
 *   • Row enters with opacity + translateY + blur → 0.
 *   • Integer value counts up to target using countup.js (eased).
 *   • Stagger `delayMs` lets rows cascade within a parent section.
 */

import React, { useEffect, useRef } from 'react';
import { CountUp } from 'countup.js';

interface SpecStatRowProps {
  value: number;
  suffix?: string;
  unit: string;
  label: string;
  delayMs?: number;
}

const SpecStatRow: React.FC<SpecStatRowProps> = ({
  value, suffix, unit, label, delayMs = 0,
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const numRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const row = rowRef.current;
    const num = numRef.current;
    if (!row || !num) return;

    let observer: IntersectionObserver | null = null;
    let fired = false;

    const trigger = () => {
      if (fired) return;
      fired = true;
      setTimeout(() => {
        if (!rowRef.current || !numRef.current) return;
        rowRef.current.style.opacity = '1';
        rowRef.current.style.transform = 'translateY(0)';
        rowRef.current.style.filter = 'blur(0px)';
        const cu = new CountUp(numRef.current, value, {
          duration: 1.9,
          useEasing: true,
          separator: ',',
          useGrouping: true,
        });
        cu.start();
      }, delayMs);
      observer?.disconnect();
    };

    observer = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && trigger()),
      { threshold: 0.3 },
    );
    observer.observe(row);

    return () => { observer?.disconnect(); };
  }, [value, delayMs]);

  return (
    <div
      ref={rowRef}
      style={{
        display: 'flex',
        alignItems: 'baseline',
        gap: '18px',
        opacity: 0,
        transform: 'translateY(18px)',
        filter: 'blur(8px)',
        transition:
          'opacity 0.8s cubic-bezier(0.22, 1, 0.36, 1), ' +
          'transform 0.8s cubic-bezier(0.22, 1, 0.36, 1), ' +
          'filter 0.8s cubic-bezier(0.22, 1, 0.36, 1)',
        borderBottom: '1px solid rgba(248, 250, 252, 0.10)',
        paddingBottom: '16px',
      }}
    >
      <div
        style={{
          minWidth: '140px',
          display: 'flex',
          alignItems: 'baseline',
          gap: '6px',
        }}
      >
        <span
          ref={numRef}
          style={{
            fontSize: '2.6rem',
            fontWeight: 500,
            letterSpacing: '-0.025em',
            lineHeight: 1,
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--lux-text-primary)',
          }}
        >
          0
        </span>
        {suffix && (
          <span
            style={{
              fontSize: '0.95rem',
              color: '#38bdf8',
              fontWeight: 500,
              letterSpacing: '0.02em',
            }}
          >
            {suffix}
          </span>
        )}
      </div>
      <div style={{ flex: 1 }}>
        <div
          style={{
            fontSize: '0.65rem',
            letterSpacing: '0.22em',
            textTransform: 'uppercase',
            color: '#38bdf8',
            fontWeight: 600,
            marginBottom: '3px',
          }}
        >
          {unit}
        </div>
        <div
          style={{
            fontSize: '0.82rem',
            color: 'var(--lux-text-muted)',
            lineHeight: 1.45,
          }}
        >
          {label}
        </div>
      </div>
    </div>
  );
};

export default SpecStatRow;
