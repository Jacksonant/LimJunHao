'use client';

/**
 * LuxHUD — cinema-style heads-up display layered over the scroll-driven
 * tank showcase. Subscribes to the same stageRef the canvas uses so the UI
 * is always in lockstep with the camera phase.
 *
 * Elements
 *   • Top-centre view indicator  — "01 / 04 · FRONT" etc., updates live.
 *   • Bottom-centre phase bar    — 9 segments, click-to-jump scroll.
 *   • Four corner brackets       — cinema framing, subtle phase-reactive glow.
 *   • Four per-view spec cards   — V1-V4 narrative with parallax translate
 *                                   (opacity follows proximity to each hero
 *                                   moment, Y offset follows scroll distance
 *                                   from the midpoint → depth parallax).
 *
 * Performance
 *   • Single requestAnimationFrame loop, direct DOM mutation — no React
 *     state, no re-renders per frame.
 *   • Updates gated by p-change > 0.0005 to skip redundant writes.
 *   • pointer-events: none on the container — only segments + card buttons
 *     get pointer-events: auto so the canvas below remains interactive if
 *     we later add orbit controls.
 */

import React, { useEffect, useRef } from 'react';

interface LuxHUDProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
}

interface PhaseSpec {
  id: string;
  label: string;
  t0: number;
  t1: number;
  viewNum: number;
}

// Phase boundaries — MUST match FerrariStyle.timing in ShowcaseTank.tsx:
//   entry 0.04, v1 0.26, v1_v2 0.08, v2 0.17, v2_v3 0.07,
//   v3 0.20, v3_v4 0.06, v4 0.07, drive 0.05.
// Cumulative boundaries below are pre-computed to avoid drift.
const PHASES: PhaseSpec[] = [
  { id: 'entry', label: 'LOAD',   t0: 0.00, t1: 0.04, viewNum: 0 },
  { id: 'v1',    label: 'FRONT',  t0: 0.04, t1: 0.30, viewNum: 1 },
  { id: 'v1v2',  label: 'PASS',   t0: 0.30, t1: 0.38, viewNum: 1 },
  { id: 'v2',    label: 'SIDE',   t0: 0.38, t1: 0.55, viewNum: 2 },
  { id: 'v2v3',  label: 'PASS',   t0: 0.55, t1: 0.62, viewNum: 2 },
  { id: 'v3',    label: 'REAR',   t0: 0.62, t1: 0.82, viewNum: 3 },
  { id: 'v3v4',  label: 'CLIMB',  t0: 0.82, t1: 0.88, viewNum: 3 },
  { id: 'v4',    label: 'AERIAL', t0: 0.88, t1: 0.95, viewNum: 4 },
  { id: 'drive', label: 'DRIVE',  t0: 0.95, t1: 1.00, viewNum: 0 },
];

const LuxHUD: React.FC<LuxHUDProps> = ({ stageRef }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const segmentsRef = useRef<(HTMLDivElement | null)[]>([]);
  const cornersRef = useRef<(HTMLDivElement | null)[]>([]);
  // Finale HUD — big centre title + classification line.
  const finaleBlockRef = useRef<HTMLDivElement>(null);
  const finaleTitleRef = useRef<HTMLDivElement>(null);
  const finaleSubRef   = useRef<HTMLDivElement>(null);

  // Click-to-jump — scroll to a phase midpoint.
  const jumpToPhase = (phaseId: string) => {
    const node = stageRef.current;
    const phase = PHASES.find((p) => p.id === phaseId);
    if (!node || !phase) return;
    const rect = node.getBoundingClientRect();
    const stageTopAbs = rect.top + window.scrollY;
    const travel = rect.height - window.innerHeight;
    if (travel <= 0) return;
    const mid = (phase.t0 + phase.t1) / 2;
    window.scrollTo({ top: stageTopAbs + mid * travel, behavior: 'smooth' });
  };

  useEffect(() => {
    let raf = 0;
    let lastP = -1;

    const update = () => {
      const node = stageRef.current;
      if (node) {
        const rect = node.getBoundingClientRect();
        const travel = rect.height - window.innerHeight;
        const raw = travel > 0 ? -rect.top / travel : 0;
        const p = Math.max(0, Math.min(1, raw));

        // Gate whole-HUD visibility on lux-stage being in viewport.
        // We fade in/out smoothly when the stage top enters / bottom leaves.
        if (containerRef.current) {
          const inView = rect.top <= 0 && rect.bottom > window.innerHeight;
          // 24 px fade band at the bottom so HUD doesn't hard-cut at the end.
          const leaving = rect.bottom - window.innerHeight;
          const entering = -rect.top;
          const enterFade = Math.max(0, Math.min(1, entering / 80));
          const leaveFade = Math.max(0, Math.min(1, leaving / 80));
          const visOpacity = inView ? Math.min(enterFade, leaveFade) : 0;
          containerRef.current.style.opacity = String(visOpacity);
          containerRef.current.style.pointerEvents =
            visOpacity > 0.3 ? 'none' : 'none'; // container always none; only
                                                // segments get pointer events.
        }

        if (Math.abs(p - lastP) > 0.0005) {
          lastP = p;

          const phase =
            PHASES.find((ph) => p >= ph.t0 && p <= ph.t1) ?? PHASES[0];

          // Phase segments at the bottom
          segmentsRef.current.forEach((seg, i) => {
            if (!seg) return;
            const ph = PHASES[i];
            const inPhase = p >= ph.t0 && p <= ph.t1;
            const past = p > ph.t1;
            seg.style.opacity = inPhase ? '1' : past ? '0.55' : '0.18';
            seg.style.background = inPhase
              ? 'var(--lux-accent-cool)'
              : 'rgba(248, 250, 252, 0.5)';
            seg.style.height = inPhase ? '4px' : '2px';
            seg.style.boxShadow = inPhase
              ? '0 0 10px rgba(125, 211, 252, 0.7)'
              : 'none';
          });

          // Finale HUD — title fades in during the drive phase
          // (peachweb-style hero reveal). Uses driveT ∈ [0, 1]
          // computed from the drive phase's t0/t1.
          const drivePhase = PHASES[PHASES.length - 1];
          const driveT = Math.max(0, Math.min(1,
            (p - drivePhase.t0) / (drivePhase.t1 - drivePhase.t0)));
          if (finaleBlockRef.current) {
            finaleBlockRef.current.style.opacity =
              String(Math.max(0, Math.min(1, (driveT - 0.05) * 1.6)));
          }
          if (finaleTitleRef.current) {
            const a = Math.max(0, Math.min(1, (driveT - 0.10) * 2.2));
            finaleTitleRef.current.style.opacity = String(a);
            finaleTitleRef.current.style.transform =
              `translateY(${(1 - a) * 20}px)`;
            finaleTitleRef.current.style.letterSpacing =
              `${0.35 - a * 0.08}em`;
          }
          if (finaleSubRef.current) {
            const a = Math.max(0, Math.min(1, (driveT - 0.22) * 2.0));
            finaleSubRef.current.style.opacity = String(a);
            finaleSubRef.current.style.transform =
              `translateY(${(1 - a) * 14}px)`;
          }
          // Corner brackets — gentle reactive glow driven by in-transition
          // phases (v1v2, v2v3, v3v4, drive). Brackets breathe subtly
          // during passes to signal the camera is in motion.
          const isTransition =
            phase.id === 'v1v2' ||
            phase.id === 'v2v3' ||
            phase.id === 'v3v4' ||
            phase.id === 'drive';
          cornersRef.current.forEach((c) => {
            if (!c) return;
            c.style.opacity = isTransition ? '0.95' : '0.55';
            c.style.boxShadow = isTransition
              ? '0 0 16px rgba(245, 158, 11, 0.35)'
              : 'none';
          });
        }
      }
      raf = requestAnimationFrame(update);
    };
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, [stageRef]);

  const bracketBase: React.CSSProperties = {
    position: 'absolute',
    width: '28px',
    height: '28px',
    borderColor: 'var(--lux-accent-cool)',
    borderStyle: 'solid',
    opacity: 0.55,
    transition: 'opacity 0.35s ease, box-shadow 0.35s ease',
    pointerEvents: 'none',
  };

  return (
    <div
      ref={containerRef}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100%',
        height: '100vh',
        pointerEvents: 'none',
        zIndex: 10,
        opacity: 0,
        transition: 'opacity 0.2s ease',
      }}
    >
      {/* Corner brackets — cinema framing cue */}
      <div
        ref={(el) => { cornersRef.current[0] = el; }}
        style={{ ...bracketBase,
          top: '3vh', left: '3vw',
          borderWidth: '1.5px 0 0 1.5px',
        }}
      />
      <div
        ref={(el) => { cornersRef.current[1] = el; }}
        style={{ ...bracketBase,
          top: '3vh', right: '3vw',
          borderWidth: '1.5px 1.5px 0 0',
        }}
      />
      <div
        ref={(el) => { cornersRef.current[2] = el; }}
        style={{ ...bracketBase,
          bottom: '3vh', left: '3vw',
          borderWidth: '0 0 1.5px 1.5px',
        }}
      />
      <div
        ref={(el) => { cornersRef.current[3] = el; }}
        style={{ ...bracketBase,
          bottom: '3vh', right: '3vw',
          borderWidth: '0 1.5px 1.5px 0',
        }}
      />

      {/* Bottom-centre phase bar — click segments to jump */}
      <div
        className="lux-phase-bar"
        style={{
          position: 'absolute',
          bottom: '4.2vh',
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '8px 14px',
          borderRadius: '999px',
          background: 'rgba(15, 23, 42, 0.85)',
          border: '1px solid rgba(15, 23, 42, 0.3)',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.18)',
          pointerEvents: 'auto',
        }}
      >
        {PHASES.map((phase, i) => (
          <button
            key={phase.id}
            type="button"
            onClick={() => jumpToPhase(phase.id)}
            title={phase.label}
            style={{
              all: 'unset',
              cursor: 'pointer',
              padding: '6px 2px',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <div
              ref={(el) => { segmentsRef.current[i] = el; }}
              style={{
                width: `calc(${(phase.t1 - phase.t0).toFixed(3)} * var(--lux-phase-bar-w, 200px))`,
                height: '2px',
                background: 'rgba(248, 250, 252, 0.5)',
                borderRadius: '2px',
                transition:
                  'opacity 0.25s ease, height 0.25s ease, ' +
                  'background 0.25s ease, box-shadow 0.25s ease',
              }}
            />
          </button>
        ))}
      </div>

      {/* ── Finale HUD — peachweb-style hero reveal ────────────────────
          Fades in during the drive phase on top of the hovering +
          spinning tank. Big centre-bottom title + classification line,
          and four corner spec badges that cascade in with a stagger. */}
      <div
        ref={finaleBlockRef}
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          opacity: 0,
          transition: 'opacity 0.4s ease',
        }}
      >
        {/* Centre-bottom title block. */}
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: '12vh',
            transform: 'translateX(-50%)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
            textAlign: 'center',
          }}
        >
          <div
            ref={finaleTitleRef}
            style={{
              fontSize: 'clamp(1.8rem, 3.6vw, 2.8rem)',
              fontWeight: 600,
              letterSpacing: '0.35em',
              color: '#f8fafc',
              textShadow: '0 2px 24px rgba(15, 23, 42, 0.6)',
              opacity: 0,
              transform: 'translateY(20px)',
              transition:
                'opacity 0.6s cubic-bezier(0.22, 1, 0.36, 1), ' +
                'transform 0.6s cubic-bezier(0.22, 1, 0.36, 1), ' +
                'letter-spacing 0.6s cubic-bezier(0.22, 1, 0.36, 1)',
              willChange: 'transform, opacity, letter-spacing',
            }}
          >
            M1A2 SEPv2
          </div>
          {/* Accent rule beneath title. */}
          <div
            style={{
              width: '200px',
              height: '1px',
              background:
                'linear-gradient(90deg, transparent, #38bdf8 50%, transparent)',
              opacity: 0.9,
            }}
          />
          <div
            ref={finaleSubRef}
            style={{
              fontSize: '0.72rem',
              fontWeight: 500,
              letterSpacing: '0.4em',
              textTransform: 'uppercase',
              color: 'rgba(248, 250, 252, 0.72)',
              opacity: 0,
              transform: 'translateY(14px)',
              transition:
                'opacity 0.6s cubic-bezier(0.22, 1, 0.36, 1), ' +
                'transform 0.6s cubic-bezier(0.22, 1, 0.36, 1)',
              willChange: 'transform, opacity',
            }}
          >
            Abrams · Main Battle Tank · General Dynamics Land Systems
          </div>
        </div>

        {/* Corner spec badges removed — centre title block is the only
            finale overlay now. */}
      </div>
    </div>
  );
};

export default LuxHUD;
