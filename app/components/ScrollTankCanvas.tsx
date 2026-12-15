'use client';

/**
 * ScrollTankCanvas — a sticky, full-viewport R3F canvas that hosts the
 * <ShowcaseTank /> and updates a progress ref from the surrounding
 * scroll region's bounding box (peachweb.io-style pinned 3D).
 */

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import ShowcaseTank from './three/ShowcaseTank';

/**
 * StudioBackdrop — bespoke scroll-reactive sky dome. Replaces the
 * photographic hangar HDRI (whose architectural scale competed with
 * the tank and whose PMREM bake crashed some GL drivers) with a
 * procedural shader environment:
 *
 *   • Three-stop vertical gradient   — deep navy zenith → slate-blue
 *                                       horizon → near-black nadir.
 *                                       Gives studio-infinity floor
 *                                       feeling with no competing
 *                                       real-world scale references.
 *   • Azimuthal cyan + amber sweep   — two offset cosine lobes that
 *                                       rotate 360° across the scroll
 *                                       range, so the backdrop lighting
 *                                       actively animates with every
 *                                       view transition (camera sees a
 *                                       different slice of sweep at V1
 *                                       vs V2 vs V3 vs V4).
 *   • Horizon band glow               — concentrates the sweeps near
 *                                       the horizon, leaving zenith
 *                                       clean so spec cards stay
 *                                       legible against dark sky.
 *   • Concentric floor rings          — under the horizon, subtle
 *                                       tonal rings hint at a studio
 *                                       platform without drawing focus.
 */
const StudioBackdrop: React.FC<{
  progressRef: React.RefObject<number>;
}> = ({ progressRef }) => {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  // The backdrop runs TWO palettes and lerps between them by uDrive:
  //   • uDrive = 0 → bright "gallery" palette (showcase views V1–V4).
  //   • uDrive = 1 → peachweb-navy "hero stage" (finale only).
  // uDrive is the drive-phase progress (smoothstep over the last 7 %
  // of scroll), so the dissolve happens cleanly across V4 → finale.
  const uniforms = useMemo(
    () => ({
      uProgress: { value: 0 },
      uDrive:    { value: 0 },
      // Crystal-white studio palette — pure, professional, colourless.
      // Pure white zenith with a barely-there cool shadow band near the
      // horizon and a subtle light-gray floor so the dome still reads
      // as a 3D space instead of a flat fill. Matches Apple product-page
      // / Porsche studio / Teenage Engineering backdrop aesthetics.
      uTop:      { value: new THREE.Color('#ffffff') },
      uHorizon:  { value: new THREE.Color('#f4f6f9') },
      uBottom:   { value: new THREE.Color('#e3e7ec') },
      // No second palette — backdrop stays clean white across ALL views
      // including the finale. Liquid-mirror effect provides the finale
      // drama instead of a dark-mode dissolve.
    }),
    [],
  );

  useFrame(() => {
    if (matRef.current) {
      const p = progressRef.current;
      matRef.current.uniforms.uProgress.value = p;
      // uDrive retained as 0 — finale now stays on the same white
      // palette but the liquid-mirror floor handles the mood shift.
      matRef.current.uniforms.uDrive.value = 0;
    }
  });

  const vertexShader = `
    varying vec3 vPos;
    void main() {
      vPos = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = `
    uniform float uProgress;
    uniform vec3  uTop;
    uniform vec3  uHorizon;
    uniform vec3  uBottom;
    varying vec3  vPos;

    void main() {
      vec3 dir = normalize(vPos);
      float h  = dir.y * 0.5 + 0.5;

      // Pure three-stop white-studio gradient — zenith pure white, a
      // barely-visible cool shadow near the horizon to hint at depth,
      // and a subtle light-gray floor. No coloured sweeps — the scene
      // is intentionally colourless for a professional studio feel.
      vec3 col = mix(uBottom, uHorizon, smoothstep(0.0, 0.5, h));
      col      = mix(col,    uTop,     smoothstep(0.5, 1.0, h));

      // Tiny horizon shadow band — subtractive only, imperceptibly
      // cool to ground the dome without introducing colour.
      float band = 1.0 - pow(abs(h - 0.5) * 2.4, 1.25);
      band = clamp(band, 0.0, 1.0);
      col -= vec3(0.008, 0.010, 0.014) * band;

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  return (
    <mesh scale={[60, 60, 60]} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[1, 64, 48]} />
      <shaderMaterial
        ref={matRef}
        side={THREE.BackSide}
        depthWrite={false}
        uniforms={uniforms}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
      />
    </mesh>
  );
};

/**
 * StudioFloor — a soft radial-vignette disc beneath the tank that
 * grounds it in the scene without competing with the backdrop. Sits
 * at y = -0.5 so the tank's tracks appear to rest on something.
 */
const StudioFloor: React.FC = () => (
  <mesh position={[0, -0.5, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
    <circleGeometry args={[18, 64]} />
    <shaderMaterial
      transparent
      depthWrite={false}
      uniforms={{
        // White studio floor disc — softest possible shadow directly
        // under the tank, fading to invisible. No visible edge ring —
        // the disc is there purely to ground the tank's silhouette.
        uColor: { value: new THREE.Color('#e4e8ee') },
        uEdge:  { value: new THREE.Color('#d0d6de') },
      }}
      vertexShader={`
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `}
      fragmentShader={`
        uniform vec3 uColor;
        uniform vec3 uEdge;
        varying vec2 vUv;
        void main() {
          float d    = distance(vUv, vec2(0.5));
          float fade = 1.0 - smoothstep(0.0, 0.5, d);
          // Single soft cool-shadow gradient under the tank. No ring —
          // keeps the studio look clinically clean.
          vec3 col   = mix(vec3(1.0), uColor, 1.0 - fade);
          float a    = fade * 0.55;
          gl_FragColor = vec4(col, a);
        }
      `}
    />
  </mesh>
);

interface ScrollTankCanvasProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
}

// Start the showcase model download this long after mount, unless the
// visitor scrolls first. The showcase sits below the hero and an intro
// transition, so it's still ready before anyone reaches it.
const SHOWCASE_LOAD_DELAY_MS = 3000;

// Fraction of the showcase scroll range used by the camera path; the
// last part is a hold on the finale. Keep in sync with LuxHUD.tsx.
const SHOWCASE_END = 0.86;

const ScrollTankCanvas: React.FC<ScrollTankCanvasProps> = ({ stageRef }) => {
  const progressRef = useRef<number>(0);

  const [loadShowcase, setLoadShowcase] = useState(false);
  useEffect(() => {
    if (loadShowcase) return;
    const start = () => setLoadShowcase(true);
    const onScroll = () => {
      if (window.scrollY > 40) start();
    };
    const timer = window.setTimeout(start, SHOWCASE_LOAD_DELAY_MS);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, [loadShowcase]);

  useEffect(() => {
    // rAF-based progress polling.
    //
    // Previously the progress ref was updated in a `scroll` event
    // listener. On 120 Hz displays that fires ~120×/sec, producing
    // noisy (super-sample) updates that the camera inertia filter
    // (τ ≈ 143 ms) has to chase — the camera feels "behind" the
    // scroll because every render tick sees a slightly stale target.
    //
    // Reading scroll state in rAF guarantees exactly one progress
    // update per rendered frame, perfectly synchronised with R3F's
    // useFrame. Side benefit: the layout-forcing getBoundingClientRect
    // only runs at the render rate (60 Hz), not the scroll rate.
    let raf = 0;
    const tick = () => {
      const node = stageRef.current;
      if (node) {
        const rect = node.getBoundingClientRect();
        const travel = rect.height - window.innerHeight;
        if (travel > 0) {
          // The camera path finishes at SHOWCASE_END of the scroll range
          // and then holds the finale for the rest, so the closing title
          // stays on screen for a while (the drive phase alone is only
          // 5 % of the path). LuxHUD uses the same constant.
          const raw = -rect.top / travel / SHOWCASE_END;
          progressRef.current = Math.max(0, Math.min(1, raw));
        } else {
          progressRef.current = 0;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stageRef]);

  return (
    <div
      style={{
        position: 'sticky',
        top: 0,
        height: '100vh',
        width: '100%',
        zIndex: 1,
        // Accept pointer events so R3F can route mousemove + click to
        // the mirror mesh (the liquid-swirl interaction). Scroll is not
        // blocked: wheel events bubble to the page regardless.
        pointerEvents: 'auto',
      }}
    >
      <Canvas
        // FOV 28° (~50 mm lens equivalent) — narrow telephoto framing so the
        // tank can fill ~60 % of the viewport without the camera clipping
        // through the gun barrel. At wider FOVs (e.g. 45°) the front-view
        // camera would have to sit inside the turret to hit 60 % coverage.
        camera={{ position: [5.5, 3.2, 9], fov: 28 }}
        // Cap DPR to 1.6 desktop / 1.25 mobile — above this the fillrate
        // cost is significant and the visual gain is minimal for this
        // style of scene. See mobile-optimization best-practices.
        dpr={typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? [1, 1.25] : [1, 1.6]}
        gl={{
          antialias: true,
          alpha: true,
          // Hint the browser to pick the discrete GPU on laptops.
          powerPreference: 'high-performance',
        }}
        style={{ width: '100%', height: '100%' }}
      >
        {/* Bespoke scroll-reactive backdrop — a shader sky dome + floor
            disc. See <StudioBackdrop /> above for the full rationale.
            Key wins over the prior workshop HDRI:
              • No architectural scale fighting the tank — infinity
                studio look keeps the tank the only real object.
              • Colour sweep rotates with scroll progress, so views
                V1 → V4 each see a visibly different lighting key on
                the horizon (cyan lobe at one side, amber on the
                opposite). The transitions feel cinematic.
              • Fully procedural — no asset download, no PMREM bake,
                no driver-breaking ReadPixels stall. */}
        <StudioBackdrop progressRef={progressRef} />
        <StudioFloor />

        {/* Fog keyed to pure white — tank dissolves into studio light
            at range instead of cutting a hard silhouette against the
            pristine dome. */}
        <fog attach="fog" args={['#f7f8fa', 24, 64]} />

        {/* Pure-white studio rig — broad soft daylight with a
            restrained warm key to avoid over-exposure:
              • Ambient + hemisphere: lift the tank out of the
                backdrop without washing it flat.
              • Key directional (1.4): front-right, defines edges
                and spec highlights without blowing to pure white.
              • Cool sub-fill (0.5): gentle shadow-side tint so the
                hull doesn't read as grey muck on the shadow side.
              • Warm back kicker (0.5): subtle rim for separation
                from the dome. */}
        <ambientLight intensity={0.85} />
        <hemisphereLight args={['#ffffff', '#b8c0cc', 1.25]} />
        <directionalLight position={[5, 8, 5]} intensity={1.4} color="#fff" />
        <directionalLight position={[-6, 3, -2]} intensity={0.5} color="#cfd8e4" />
        <directionalLight position={[0, 2, -8]} intensity={0.5} color="#f2e8dc" />

        {loadShowcase && (
          <Suspense fallback={null}>
            <ShowcaseTank progressRef={progressRef} />
          </Suspense>
        )}

      </Canvas>
    </div>
  );
};

export default ScrollTankCanvas;
