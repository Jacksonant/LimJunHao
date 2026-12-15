'use client';

/**
 * IntroTransition — cinematic bridge between the dark North Korea
 * tank-game hero and the bright lux-stage showcase.
 *
 * Design language borrowed from luxury-automotive sites (Ferrari /
 * Porsche / Aston Martin) + editorial fashion layouts:
 *   • Top-left chapter index (`00 · INTRO` → `03 · CONTINUE`) acts as
 *     the editorial anchor and orients the viewer in the scroll act.
 *   • Faint 6-column grid overlay gives the dark phase a graphic-
 *     design floor plan feel, fading out as the dissolve takes hold.
 *   • Letters reveal via BLUR-TO-SHARP + letter-spacing tighten —
 *     a focus-pull per character instead of a simple translate.
 *   • Accent rule is TWO mirrored bars growing from the centre
 *     outward (composed, not mechanical).
 *   • SVG chevron with stroke-dasharray draw — hand-crafted, not
 *     a glyph.
 *   • Radial-mask dissolve preserved — grows from centre so the
 *     handoff to the lux-stage feels like a lens iris opening.
 *
 * Scroll progress p ∈ [0, 1] drives every element. Height 230 vh: p
 * starts when the stage's top is half a viewport from the top of the
 * screen (so the greeting starts while the dark panel slides in) and
 * ends when the stage unpins.
 *
 * The text layer uses mix-blend-mode: difference over the iris, so the
 * name is white on the dark scene and near-black on the pale iris, and
 * stays readable at every scroll position while the iris grows.
 */

import React, { useEffect, useMemo, useRef } from 'react';

const NAME = 'I am Lim Jun Hao';

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const CHAPTERS = [
  { threshold: 0.00, label: '00 · INTRO'    },
  { threshold: 0.10, label: '01 · IDENTITY' },
  { threshold: 0.26, label: '02 · CONTEXT'  },
  { threshold: 0.50, label: '03 · CONTINUE' },
];

// The stage is 230vh tall. p starts ENTER_VH of a viewport before the
// stage pins, so the first words appear while the dark panel slides in.
const ENTER_VH = 0.5;

// White reveal timing. Smaller START means the white background appears
// sooner; smaller END means it reaches full white sooner and holds longer.
// Black holds for p ∈ [0, START], iris dissolves over [START, END],
// white holds for [END, 1]. For white to stay longer than black, keep
// START small and END well below 1 (the gap 1 − END is the white hold
// window; START itself is the black hold window).
// White hold target: 60% of the scroll. With END = 0.40, the white
// phase spans p ∈ [0.40, 1.00] = 60% of the stage. START sets how long
// the black holds before the iris begins opening.
const WHITE_REVEAL_START = 0.42;
const WHITE_REVEAL_END   = 0.80;

const IntroTransition: React.FC = () => {
  const stageRef       = useRef<HTMLDivElement>(null);
  const maskRef        = useRef<HTMLDivElement>(null);
  const glowRef        = useRef<HTMLDivElement>(null);
  const gridRef        = useRef<HTMLDivElement>(null);
  const textRef        = useRef<HTMLDivElement>(null);
  const hiRef          = useRef<HTMLSpanElement>(null);
  const lineLeftRef    = useRef<HTMLDivElement>(null);
  const lineRightRef   = useRef<HTMLDivElement>(null);
  const taglineRef     = useRef<HTMLSpanElement>(null);
  const chevronSvgRef  = useRef<SVGPathElement>(null);
  const chevronBlockRef = useRef<HTMLDivElement>(null);
  const blockRef       = useRef<HTMLDivElement>(null);
  const indexLabelRef  = useRef<HTMLSpanElement>(null);
  const indexNumRef    = useRef<HTMLSpanElement>(null);
  const letterRefs     = useRef<Array<HTMLSpanElement | null>>([]);

  // Each word keeps its trailing space; `start` is the word's first letter
  // index in NAME, which is also its index in letterRefs.
  const words = useMemo(() => {
    const out: { start: number; chars: string[] }[] = [];
    let start = 0;
    for (const part of NAME.match(/\S+\s*/g) ?? []) {
      out.push({ start, chars: part.split('') });
      start += part.length;
    }
    return out;
  }, []);

  useEffect(() => {
    let raf = 0;
    let lastP = -1;
    let lastChapter = -1;

    const update = () => {
      const node = stageRef.current;
      if (node) {
        const rect = node.getBoundingClientRect();
        const enter = window.innerHeight * ENTER_VH;
        const travel = rect.height - window.innerHeight + enter;
        const raw = travel > 0 ? (-rect.top + enter) / travel : 0;
        const p = clamp(raw, 0, 1);

        // Update threshold 0.0008 → 0.00005. At 1200vh travel (~10.8 k
        // pixels) 0.0008 meant ~8.6 px between updates — slow scrolls
        // would only tick the animation every 4–6 frames, producing
        // visible stutter. 0.00005 ≈ 0.5 px (sub-pixel) so the reveal
        // updates on every rAF tick. The per-frame work is cheap
        // because letters use `will-change: transform, opacity, filter`
        // and elements are already compositor-promoted.
        if (Math.abs(p - lastP) > 0.00005) {
          lastP = p;

          // Chapter index — snaps to the highest-threshold chapter p
          // has crossed. Text-only update when it changes so React
          // never re-renders per frame.
          let chapter = 0;
          for (let i = CHAPTERS.length - 1; i >= 0; i--) {
            if (p >= CHAPTERS[i].threshold) { chapter = i; break; }
          }
          if (chapter !== lastChapter && indexLabelRef.current && indexNumRef.current) {
            lastChapter = chapter;
            const parts = CHAPTERS[chapter].label.split(' · ');
            indexNumRef.current.textContent = parts[0];
            indexLabelRef.current.textContent = parts[1] ?? '';
          }

          // Radial-mask dissolve — cream iris opens from centre.
          if (maskRef.current) {
            const d = easeInOutCubic(smoothstep(WHITE_REVEAL_START, WHITE_REVEAL_END, p));
            const r = lerp(0, 120, d);
            maskRef.current.style.clipPath = `circle(${r}% at 50% 50%)`;
            maskRef.current.style.opacity = d > 0 ? '1' : '0';
          }

          // Breathing glow behind the name.
          if (glowRef.current) {
            const peak = smoothstep(0.10, 0.30, p)
                       * (1 - smoothstep(0.50, 0.80, p));
            glowRef.current.style.opacity = String(peak * 0.55);
            glowRef.current.style.transform =
              `translate(-50%, -50%) scale(${lerp(0.85, 1.08, peak)})`;
          }

          // 6-column grid — faint during the dark act, fades out
          // as the cream dissolve engulfs everything. Fade window
          // ends at the iris completion so the grid doesn't ghost
          // into the white hold.
          if (gridRef.current) {
            const gIn  = easeOutCubic(smoothstep(0.00, 0.08, p));
            const gOut = easeInOutCubic(smoothstep(0.40, 0.60, p));
            gridRef.current.style.opacity = String(gIn * (1 - gOut) * 0.14);
          }

          // Text colour is handled by mix-blend-mode: difference on the
          // text layer (white on dark, near-black on the pale iris).

          // "Hi," — blur-to-sharp + translate up. Finishes very early
          // so the text feels crisp rather than drawn-out.
          if (hiRef.current) {
            const a = easeOutCubic(smoothstep(0.00, 0.07, p));
            hiRef.current.style.opacity = String(a);
            hiRef.current.style.transform =
              `translateY(${(1 - a) * 34}px)`;
            hiRef.current.style.filter = `blur(${(1 - a) * 8}px)`;
          }

          // Name letter-stagger — blur-to-sharp + tracking tighten.
          // Window compressed so the full name resolves by p ≈ 0.22
          // instead of p ≈ 0.45.
          const STAGGER_START = 0.05;
          const LETTER_STEP   = 0.005;
          const LETTER_WIDTH  = 0.05;
          for (let i = 0; i < letterRefs.current.length; i++) {
            const el = letterRefs.current[i];
            if (!el) continue;
            const s = STAGGER_START + i * LETTER_STEP;
            const a = easeOutCubic(smoothstep(s, s + LETTER_WIDTH, p));
            el.style.opacity = String(a);
            el.style.transform = `translateY(${(1 - a) * 28}px)`;
            el.style.filter = `blur(${(1 - a) * 16}px)`;
            el.style.letterSpacing = `${lerp(0.1, 0, a)}em`;
          }

          // Centre-outward accent rule — finishes around p ≈ 0.28.
          const lineA = easeOutCubic(smoothstep(0.15, 0.21, p));
          if (lineLeftRef.current) {
            lineLeftRef.current.style.transform = `scaleX(${lineA})`;
            lineLeftRef.current.style.opacity = String(lineA);
          }
          if (lineRightRef.current) {
            lineRightRef.current.style.transform = `scaleX(${lineA})`;
            lineRightRef.current.style.opacity = String(lineA);
          }

          // Tagline — fade + letter-spacing tighten, done by p ≈ 0.34.
          if (taglineRef.current) {
            const a = easeOutCubic(smoothstep(0.18, 0.25, p));
            taglineRef.current.style.opacity = String(a);
            taglineRef.current.style.transform =
              `translateY(${(1 - a) * 18}px)`;
            // Unitless; the .intro-tagline CSS turns it into em (and
            // shrinks it on phones).
            taglineRef.current.style.setProperty('--tag-ls', String(lerp(0.5, 0.3, a)));
          }

          // SVG chevron — stroke draws in + breathing pulse. Done by
          // p ≈ 0.40 so the composed block is fully locked well before
          // the white hold begins.
          if (chevronSvgRef.current && chevronBlockRef.current) {
            const a = easeOutCubic(smoothstep(0.23, 0.29, p));
            const len = 40; // path length
            chevronSvgRef.current.style.strokeDasharray = String(len);
            chevronSvgRef.current.style.strokeDashoffset =
              String(len * (1 - a));
            const pulse =
              Math.sin(performance.now() * 0.002) * 6 * a;
            chevronBlockRef.current.style.opacity = String(a * 0.85);
            chevronBlockRef.current.style.transform =
              `translate(-50%, ${pulse}px)`;
          }

          // Index counter fades in early, dims during dissolve.
          if (indexNumRef.current && indexLabelRef.current) {
            const a = easeOutCubic(smoothstep(0.00, 0.08, p))
                    * (1 - easeInOutCubic(smoothstep(0.88, 1.00, p)));
            indexNumRef.current.style.opacity = String(a);
            indexLabelRef.current.style.opacity = String(a * 0.8);
          }

          // Whole block handoff.
          if (blockRef.current) {
            // No fade-out: after p = 1 the pinned panel just scrolls away
            // with its text, so no screen is left empty before the tank.
            blockRef.current.style.opacity = '1';
            blockRef.current.style.transform = 'none';
          }
        }
      }
      raf = requestAnimationFrame(update);
    };
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div
      ref={stageRef}
      style={{
        position: 'relative',
        // 230vh: 130vh pinned + the half viewport before pinning where
        // the first words already show. See ENTER_VH.
        height: '230vh',
        width: '100%',
        zIndex: 2,
      }}
    >
      <div
        style={{
          position: 'sticky',
          top: 0,
          height: '100vh',
          width: '100%',
          overflow: 'hidden',
          background:
            'radial-gradient(ellipse at 50% 40%, #0a1124 0%, #030712 72%)',
        }}
      >
        {/* 6-column faint grid — editorial floor plan. */}
        <div
          ref={gridRef}
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            opacity: 0,
            backgroundImage:
              'repeating-linear-gradient(90deg, ' +
                'rgba(255,255,255,0.55) 0 1px, ' +
                'transparent 1px calc(100% / 6))',
            willChange: 'opacity',
          }}
        />

        {/* Film-grain overlay. */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            opacity: 0.2,
            mixBlendMode: 'overlay',
            backgroundImage:
              "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.5 0'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='0.45'/></svg>\")",
          }}
        />

        {/* Breathing glow behind name. */}
        <div
          ref={glowRef}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: '880px',
            height: '880px',
            transform: 'translate(-50%, -50%) scale(0.85)',
            background:
              'radial-gradient(circle, rgba(56, 189, 248, 0.35), transparent 65%)',
            filter: 'blur(70px)',
            opacity: 0,
            pointerEvents: 'none',
            willChange: 'opacity, transform',
          }}
        />

        {/* Radial iris dissolve — cream reveal. */}
        <div
          ref={maskRef}
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'radial-gradient(ellipse at 50% 50%, #f6f8fc 0%, #e4e9f1 100%)',
            clipPath: 'circle(0% at 50% 50%)',
            opacity: 0,
            willChange: 'clip-path, opacity',
          }}
        />

        {/* Top-left editorial index counter. */}
        <div
          style={{
            position: 'absolute',
            top: '84px', // keep the top 68px free for the site menu
            left: '3vw',
            display: 'flex',
            alignItems: 'baseline',
            gap: '0.8rem',
            color: '#f8fafc',
            mixBlendMode: 'difference',
            fontVariantNumeric: 'tabular-nums',
            pointerEvents: 'none',
          }}
        >
          <span
            ref={indexNumRef}
            style={{
              fontSize: '0.86rem',
              fontWeight: 600,
              letterSpacing: '0.22em',
              opacity: 0,
              willChange: 'opacity',
              color: '#38bdf8',
            }}
          >
            00
          </span>
          <span
            style={{
              width: '28px',
              height: '1px',
              background: 'currentColor',
              opacity: 0.35,
              alignSelf: 'center',
            }}
          />
          <span
            ref={indexLabelRef}
            style={{
              fontSize: '0.75rem',
              fontWeight: 500,
              letterSpacing: '0.28em',
              textTransform: 'uppercase',
              opacity: 0,
              willChange: 'opacity',
            }}
          >
            INTRO
          </span>
        </div>

        {/* Text stage. */}
        <div
          ref={blockRef}
          style={{
            position: 'relative',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '0 2rem',
            color: '#f8fafc',
            // White over the dark scene, near-black over the pale iris:
            // the name stays readable while the iris grows through it.
            mixBlendMode: 'difference',
            willChange: 'transform, opacity',
          }}
        >
          <div
            ref={textRef}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              color: '#f8fafc',
              textAlign: 'center',
              maxWidth: '1100px',
              gap: '0.9rem',
            }}
          >
            <span
              ref={hiRef}
              style={{
                fontSize: 'clamp(2rem, 4.6vw, 3.3rem)',
                fontWeight: 300,
                letterSpacing: '0.02em',
                lineHeight: 1,
                opacity: 0,
                fontStyle: 'italic',
                willChange: 'transform, opacity, filter',
              }}
            >
              Hi,
            </span>

            <div
              aria-label={NAME}
              style={{
                fontSize: 'clamp(2.4rem, 9vw, 7rem)',
                fontWeight: 500,
                letterSpacing: '-0.03em',
                lineHeight: 1.05,
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
            >
              {/* Letters are grouped per word so a narrow screen wraps
                  between words, never inside one ("Jun H / ao"). */}
              {words.map((word) => (
                <span key={word.start} style={{ display: 'inline-flex', whiteSpace: 'nowrap' }}>
                  {word.chars.map((ch, j) => {
                    const i = word.start + j;
                    return (
                      <span
                        key={i}
                        ref={(el) => { letterRefs.current[i] = el; }}
                        aria-hidden="true"
                        style={{
                          display: 'inline-block',
                          opacity: 0,
                          whiteSpace: 'pre',
                          willChange: 'transform, opacity, filter, letter-spacing',
                        }}
                      >
                        {ch === ' ' ? '\u00A0' : ch}
                      </span>
                    );
                  })}
                </span>
              ))}
            </div>

            {/* Mirrored accent rule — two halves meet at centre. */}
            <div
              style={{
                marginTop: '1.3rem',
                width: 'min(440px, 74vw)',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <div
                ref={lineLeftRef}
                style={{
                  flex: 1,
                  height: '2px',
                  background:
                    'linear-gradient(90deg, transparent, #38bdf8)',
                  transform: 'scaleX(0)',
                  transformOrigin: 'right center',
                  opacity: 0,
                  willChange: 'transform, opacity',
                }}
              />
              <div
                style={{
                  width: '5px',
                  height: '5px',
                  borderRadius: '50%',
                  background: '#fbbf24',
                  boxShadow: '0 0 10px rgba(251, 191, 36, 0.65)',
                }}
              />
              <div
                ref={lineRightRef}
                style={{
                  flex: 1,
                  height: '2px',
                  background:
                    'linear-gradient(90deg, #fbbf24, transparent)',
                  transform: 'scaleX(0)',
                  transformOrigin: 'left center',
                  opacity: 0,
                  willChange: 'transform, opacity',
                }}
              />
            </div>

            <style>{`
              .intro-tagline { letter-spacing: calc(var(--tag-ls, 0.5) * 1em); }
              @media (max-width: 640px) {
                .intro-tagline { font-size: 0.8rem !important; letter-spacing: calc(var(--tag-ls, 0.5) * 0.5em); }
                .intro-tagline .intro-tag-part { display: block; }
                .intro-tagline .intro-tag-dot { display: none; }
              }
            `}</style>
            <span
              ref={taglineRef}
              className="intro-tagline"
              style={{
                marginTop: '1.1rem',
                fontSize: 'clamp(0.78rem, 1.1vw, 0.92rem)',
                fontWeight: 500,
                textTransform: 'uppercase',
                opacity: 0,
                willChange: 'transform, opacity, letter-spacing',
              }}
            >
              <span className="intro-tag-part">Software Engineer</span>
              <span className="intro-tag-dot"> · </span>
              <span className="intro-tag-part">3D Experiences</span>
            </span>
          </div>

          {/* Bottom-centre SVG chevron — stroke draws + pulses. */}
          <div
            ref={chevronBlockRef}
            style={{
              position: 'absolute',
              bottom: '6vh',
              left: '50%',
              transform: 'translate(-50%, 0)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.6rem',
              opacity: 0,
              willChange: 'transform, opacity',
              color: 'inherit',
            }}
          >
            <span
              style={{
                fontSize: '0.75rem',
                letterSpacing: '0.4em',
                textTransform: 'uppercase',
                fontWeight: 500,
              }}
            >
              Scroll
            </span>
            <svg
              width="22"
              height="28"
              viewBox="0 0 22 28"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ opacity: 0.85 }}
            >
              <path
                ref={chevronSvgRef}
                d="M11 2 V22 M3 15 L11 23 L19 15"
                style={{
                  strokeDasharray: 40,
                  strokeDashoffset: 40,
                  willChange: 'stroke-dashoffset',
                }}
              />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};

export default IntroTransition;
