'use client';

/**
 * ShowcaseTank — Ferrari-style scroll cinematic.
 *
 *   0.000 → 0.020  Entry → V1 transition (2 %, 4-seg arc, swoops in from wide shot)
 *   0.020 → 0.200  View 1 · Front     (18 % HOLD, 52 keys, dolly-in close-up)
 *   0.200 → 0.250  Transition V1→V2  (5 %,  52 keys, arc around front-left)
 *   0.250 → 0.430  View 2 · Side      (18 % HOLD, 52 keys, slow forward pan)
 *   0.430 → 0.480  Transition V2→V3  (5 %,  52 keys, arc around rear-left)
 *   0.480 → 0.660  View 3 · Rear      (18 % HOLD, 52 keys, dolly-in on engine deck)
 *   0.660 → 0.710  Transition V3→V4  (5 %,  52 keys, rising arc to aerial)
 *   0.710 → 0.890  View 4 · Overhead  (18 % HOLD, 52 keys, slow aerial descent)
 *   0.890 → 0.940  Transition V4→drv (5 %,  52 keys, descend to chase)
 *   0.940 → 1.000  Drive              (6 %, road scrolls past, chase camera)
 *
 * Camera motion uses a parametric spherical-orbit system. Every keyframe
 * is generated from (radius, azimuth, elevation) via sphericalToCartesian,
 * so the camera is constrained to a sphere around the tank — no XYZ drift,
 * no micro-zoom, constant-radius orbits wherever you want them.
 * Catmull-Rom then interpolates between these pre-generated keys for
 * extra C1 smoothness, but the underlying curve is already on-sphere.
 *
 * ── How to tune (TL;DR) ────────────────────────────────────────────────
 * • ZOOM IN/OUT on a view      → adjust HEROES[viewName].r  (smaller = closer).
 * • MOVE A VIEW's angle        → adjust HEROES[viewName].az (horizontal) or
 *                                .el (vertical/elevation).
 * • HOLD A VIEW LONGER         → widen that view's tStart/tEnd in buildCamKeys().
 *                                All t's must still end at 1.0. Or grow the
 *                                section heights in SinSection / MySection
 *                                to stretch the whole timeline in real vh.
 * • ADD MORE FRAMES (smoother) → raise `steps` in that orbit segment call.
 * • CONSTANT-RADIUS ORBIT      → set radiusStart == radiusEnd in the segment
 *                                (zero distance fluctuation through the sweep).
 * • CENTRE THE TANK VERTICALLY → keep `look: [0, 0, 0]` (default).
 */

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';

const MODEL_URL = '/assets/models/tanks/m1a2-abrams.glb';

useGLTF.preload(MODEL_URL);

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

// ── Camera keyframes ────────────────────────────────────────────────────
// Tank orientation after auto-orient: barrel at −Z.
//   −Z = front     +X = tank's left side
//   +Z = rear      −X = tank's right side
interface CamKey {
  t: number;
  pos: readonly [number, number, number];
  look: readonly [number, number, number];
}

// ── Easing library ──────────────────────────────────────────────────────
type EasingFn = (t: number) => number;

const Easing: Record<string, EasingFn> = {
  linear:         (t) => t,
  easeInCubic:    (t) => t * t * t,
  easeOutCubic:   (t) => 1 - Math.pow(1 - t, 3),
  easeOutQuad:    (t) => 1 - (1 - t) * (1 - t),
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  easeInOutSine:  (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  easeInOutQuad:  (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  // Ken Perlin's smootherstep — quintic, C2-continuous (derivative AND
  // second derivative match at 0 and 1). Visibly smoother than smoothstep
  // on long holds + transitions where the eye can catch acceleration
  // discontinuities. Zero first AND second derivatives at endpoints = no
  // visible "kick" at hold boundaries.
  smootherstep:   (t) => t * t * t * (t * (t * 6 - 15) + 10),
  // Ferrari's biased orbit curve — fast pickup, slow settle, lingers near
  // the hero angle. NOT clean easeInOutSine — cinematic curves have
  // acceleration personality, they don't use library presets.
  ferrariOrbit:   (t) => Math.pow(t, 0.7) * 0.65 + (1 - Math.pow(1 - t, 2.2)) * 0.35,
  // Hesitation — flat for 15 %, then smoothstep. Used for the V3→V4
  // "pause before climb" micro-phase.
  hesitate: (t) => {
    if (t < 0.15) return 0;
    const r = (t - 0.15) / 0.85;
    return r * r * (3 - 2 * r);
  },
  // Anticipation — pulls backward before committing forward. Used for the
  // reverse-kick "inhale" at the start of rich transitions. Output in
  // [−k, 1] (goes slightly negative mid-curve for the pull-back).
  anticipate: (t) => {
    const k = 1.2;
    return t * t * ((k + 1) * t - k);
  },
  // Ferrari's whip — slow start, aggressive middle, slow settle. The
  // signature "pass" feel: the camera loads, then whips across the subject,
  // then settles. Used for the V4→drive banking phase where the camera
  // accelerates through the bank before the chase tightens.
  ferrariWhip: (t) => {
    const s = t * t * (3 - 2 * t);  // smoothstep baseline
    // Bias middle acceleration: reshape with pow to push the curve's
    // steepest slope toward t=0.5.
    return Math.pow(s, 0.75);
  },
};

// ── Camera style — a brand's motion signature ───────────────────────────
// Each style bundles timing / easing / physics / composition into one
// preset. Switch the active style at the bottom of this block.
interface CameraStyle {
  name: string;
  timing: {
    entry: number; v1: number; v1_v2: number; v2: number; v2_v3: number;
    v3: number; v3_v4: number; v4: number; drive: number;
  };
  easing: { entry: EasingFn; orbit: EasingFn; hold: EasingFn; exit: EasingFn };
  inertia: number;                       // position damping — lower = heavier
  lookInertia: number;                   // look damping — slower than inertia
                                         //   creates "look arrives after body"
                                         //   cinematic lag (Tier 1 upgrade).
  lookLead: number;                      // velocity-based lookAt anticipation
  drift: number;                         // asymmetric parallax amplitude
  bias: readonly [number, number];       // compositional off-centre (x, z)
  fovBase: number;                       // baseline FOV at holds
  fovBoost: number;                      // FOV range added during drive
                                         //   (applied via pow(t, 1.8) — slow
                                         //   build then a punch at the end).
  overshoot: number;                     // angular overshoot per transition
                                         //   (radians). The camera goes past
                                         //   its target then unwinds — the
                                         //   operator-correction feel.
  rollAmount: number;                    // baseline low-freq camera roll
  rollJitter: number;                    // high-freq jitter component
}

// Ferrari — dynamic, emotional, sweeping.
//
// Smoothness tuning (2nd pass):
//   • lookInertia == inertia — the previous split (6.0 vs 3.5) caused the
//     look target to arrive AFTER the body, which read to users as "tank
//     is tilted, then falls back to upright". Matched damping means the
//     look target tracks the body exactly — no lateral drift, no recentre.
//   • rollAmount = 0, rollJitter = 0 — the sin-wave camera roll (±0.86°)
//     was interpreted as the tank itself being tilted. Disabled. The roll
//     machinery stays in useFrame for quick re-enable if desired.
//   • lookLead 0.25 → 0.06 — 75 % less velocity-based look anticipation.
//     The previous value shifted the look target 0.25 units in the motion
//     direction during fast scrolls, which pushed the tank off-frame and
//     looked like "floating".
//   • drift 0.06 → 0.015 — reduced 4× so orbit segments don't wander off
//     the ideal sphere during transitions (visible as camera "wobble").
//   • bias trimmed so tank stays framed centre.
//   • easing.orbit → easeInOutSine — matched start/end derivatives (0/0)
//     at segment boundaries, eliminates velocity discontinuities between
//     sweep-A / sweep-B / settle phases.
const FerrariStyle: CameraStyle = {
  name: 'ferrari',
  timing: { entry: 0.04, v1: 0.26, v1_v2: 0.08, v2: 0.17, v2_v3: 0.07,
            v3: 0.20, v3_v4: 0.06, v4: 0.07, drive: 0.05 },
  easing: { entry: Easing.easeInOutSine, orbit: Easing.easeInOutSine,
            hold: Easing.easeInOutSine, exit: Easing.easeInOutSine },
  // Inertia 20.0 — half-life ≈ 50 ms (~3 frames at 60 fps). With
  // rAF-synchronised progress updates feeding a clean signal, we can
  // afford tight tracking; the filter still absorbs sub-frame jitter
  // but the camera follows the scroll 1:1 at any reasonable pace.
  // This matches the "premium scroll-driven" feel of Apple + peachweb
  // configurators: responsive first, cinematic second.
  inertia: 20.0, lookInertia: 20.0,
  lookLead: 0.06, drift: 0.015, bias: [0.02, -0.01],
  fovBase: 26, fovBoost: 0,
  overshoot: 0.04, rollAmount: 0, rollJitter: 0,
};

// Apple — minimal, controlled, surgical
const AppleStyle: CameraStyle = {
  name: 'apple',
  timing: { entry: 0.06, v1: 0.28, v1_v2: 0.06, v2: 0.20, v2_v3: 0.06,
            v3: 0.20, v3_v4: 0.05, v4: 0.07, drive: 0.02 },
  easing: { entry: Easing.easeInOutCubic, orbit: Easing.easeInOutCubic,
            hold: Easing.linear, exit: Easing.easeInOutCubic },
  inertia: 10.0, lookInertia: 9.0,
  lookLead: 0.05, drift: 0.01, bias: [0.0, 0.0],
  fovBase: 30, fovBoost: 2,
  overshoot: 0.00, rollAmount: 0.000, rollJitter: 0.000,
};

// Tesla — techy, responsive, slightly aggressive
const TeslaStyle: CameraStyle = {
  name: 'tesla',
  timing: { entry: 0.03, v1: 0.22, v1_v2: 0.10, v2: 0.16, v2_v3: 0.08,
            v3: 0.18, v3_v4: 0.08, v4: 0.08, drive: 0.07 },
  easing: { entry: Easing.easeOutCubic, orbit: Easing.easeInOutCubic,
            hold: Easing.easeInOutQuad, exit: Easing.easeOutCubic },
  inertia: 4.5, lookInertia: 4.0,
  lookLead: 0.18, drift: 0.03, bias: [0.04, -0.02],
  fovBase: 28, fovBoost: 10,
  overshoot: 0.04, rollAmount: 0.008, rollJitter: 0.004,
};

const STYLES = { ferrari: FerrariStyle, apple: AppleStyle, tesla: TeslaStyle } as const;

// ── SWITCH BRAND HERE ───────────────────────────────────────────────────
// Change to STYLES.apple or STYLES.tesla to swap the entire motion feel.
const CAMERA_STYLE: CameraStyle = STYLES.ferrari;

// ── Spherical orbit system ──────────────────────────────────────────────
// Angles (barrel at −Z after auto-orient):
//   azimuth = 0      → camera at +Z  (REAR view)
//   azimuth = π/2    → camera at +X  (LEFT SIDE)
//   azimuth = π      → camera at −Z  (FRONT — barrel at camera)
//   elevation = 0    → tank level ;   elevation = π/2 → directly overhead

function sphericalToCartesian(
  radius: number, azimuth: number, elevation: number,
): [number, number, number] {
  const x = radius * Math.cos(elevation) * Math.sin(azimuth);
  const y = radius * Math.sin(elevation);
  const z = radius * Math.cos(elevation) * Math.cos(azimuth);
  return [x, y, z];
}

interface OrbitSpec {
  tStart: number; tEnd: number;
  radiusStart: number; radiusEnd: number;
  azimuthStart: number; azimuthEnd: number;
  elevationStart: number; elevationEnd: number;
  lookStart?: readonly [number, number, number];
  lookEnd?:   readonly [number, number, number];
  steps: number;
  easing: EasingFn;
  lookLead?: number;
  drift?: number;
  bias?: readonly [number, number];
}

// Sample a segment. Two upgrades over naïve parametric interp:
//
//   1. ARC-LENGTH REPARAMETERISATION (selective)
//      When elevation varies, azimuth motion on a sphere isn't perceptually
//      uniform — same Δaz covers less arc length near the pole. A cumulative
//      LUT of cos(elevation) weights lets us invert the mapping so each
//      step covers equal perceived arc length. Only triggered when elevation
//      actually matters (Δel > 0.1 rad OR peak el > 0.4 rad) — no overhead
//      on flat orbits. Endpoints stay exact because the LUT is normalised.
//
//   2. VELOCITY-BASED LOOK TARGETING
//      Instead of a geometric sin/cos radial lean, sample the camera's
//      position at u + ε, take (next − current) in the XZ plane, normalise,
//      and bias lookAt by `direction × lookLead`. The crosshair now
//      anticipates the operator's actual motion vector — you feel intent,
//      not orbit geometry.
//
// Pass includeStart=false on every segment after the first.
function buildOrbitSegment(spec: OrbitSpec, includeStart: boolean): CamKey[] {
  const ease     = spec.easing;
  const lookA    = spec.lookStart ?? [0, 0, 0];
  const lookB    = spec.lookEnd   ?? [0, 0, 0];
  const lookLead = spec.lookLead ?? 0;
  const drift    = spec.drift    ?? 0;
  const bias     = spec.bias     ?? [0, 0];

  // ── Arc-length LUT (built once per segment) ──────────────────────────
  const elDelta = Math.abs(spec.elevationEnd - spec.elevationStart);
  const elMax   = Math.max(spec.elevationStart, spec.elevationEnd);
  let LUT: number[] | null = null;
  if (elDelta > 0.1 || elMax > 0.4) {
    LUT = [];
    let total = 0;
    for (let i = 0; i <= spec.steps; i++) {
      const u = i / spec.steps;
      const el = spec.elevationStart + (spec.elevationEnd - spec.elevationStart) * ease(u);
      const w = Math.max(0.001, Math.cos(el)); // avoid collapse near the pole
      total += w;
      LUT.push(total);
    }
    if (total > 0) {
      for (let i = 0; i < LUT.length; i++) LUT[i] /= total;
    }
  }

  // Remap linear u → uUsed accounting for arc length (no-op if no LUT).
  const remap = (u: number): number => {
    if (!LUT) return u;
    let idx = 0;
    while (idx < LUT.length - 1 && LUT[idx] < u) idx++;
    return idx / spec.steps;
  };

  // Sample position at a linear u. Drift optional (skipped when computing
  // the tangent for velocity-based look, so drift doesn't confuse direction).
  const sample = (u: number, withDrift: boolean): { pos: [number, number, number]; az: number; eased: number } => {
    const uUsed = remap(u);
    const eased = ease(uUsed);
    const r  = spec.radiusStart    + (spec.radiusEnd    - spec.radiusStart)    * eased;
    const az = spec.azimuthStart   + (spec.azimuthEnd   - spec.azimuthStart)   * eased;
    const el = spec.elevationStart + (spec.elevationEnd - spec.elevationStart) * eased;
    const pos = sphericalToCartesian(r, az, el);
    if (withDrift && drift > 0) {
      // Asymmetric drift — two sines at different frequencies + phase offset.
      // Breaks the perfect sin(πu) symmetry that reads as synthetic. Axis
      // weights (1.2 / 0.8) bias the parallax so X shifts more than Z —
      // that's the "operator breathing" quality, not a math function.
      const d = drift * (
        Math.sin(u * Math.PI * 0.9 + 0.4) * 0.7 +
        Math.sin(u * Math.PI * 2.3) * 0.3
      );
      pos[0] += d * Math.cos(az) * 1.2;
      pos[2] -= d * Math.sin(az) * 0.8;
    }
    return { pos, az, eased };
  };

  const keys: CamKey[] = [];
  const iStart = includeStart ? 0 : 1;
  for (let i = iStart; i <= spec.steps; i++) {
    const u = i / spec.steps;
    const curr = sample(u, true);

    // Velocity-based look lead — anticipate the operator's motion vector.
    // Tangent direction in XZ plane from (pos at u) → (pos at u + ε).
    let dirX = 0, dirZ = 0;
    if (lookLead > 0 && u < 1) {
      const next = sample(Math.min(1, u + 0.01), false);
      const dx = next.pos[0] - curr.pos[0];
      const dz = next.pos[2] - curr.pos[2];
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len > 1e-5) {
        dirX = dx / len;
        dirZ = dz / len;
      }
    }

    const look: [number, number, number] = [
      lookA[0] + (lookB[0] - lookA[0]) * curr.eased + dirX * lookLead + bias[0],
      lookA[1] + (lookB[1] - lookA[1]) * curr.eased,
      lookA[2] + (lookB[2] - lookA[2]) * curr.eased + dirZ * lookLead + bias[1],
    ];

    keys.push({ t: spec.tStart + (spec.tEnd - spec.tStart) * u, pos: curr.pos, look });
  }
  return keys;
}

// ── Hero specs (spherical, one per view) ───────────────────────────────
// Azimuth + elevation are fixed compositional choices. Radius is SOLVED
// at runtime to hit a consistent vertical-fill fraction across all views
// (`computeHeroes()`). That eliminates the "tank grows and shrinks between
// views" artefact from the previous hand-tuned radii — V1 was at r=2.50
// (tank filling ~52 %), V4 was at r=3.71 with el=0.68 (tank OVER-fills,
// clipping vertically at ~117 %). With runtime-solved radii, every view
// hits the same apparent size.
interface Hero { az: number; el: number; r: number; }
interface Heroes {
  entryStart: Hero; v1: Hero; v2: Hero; v3: Hero; v4: Hero; driveArr: Hero;
}

// Silhouette-projection radius solver. For a view at (az, el), compute the
// projected bbox half-extents onto the view-plane axes, then solve for a
// radius that hits target GEOMETRIC-MEAN fill: sqrt(vert × horiz) / viewport.
//
// Why geometric mean (not vertical-only)?
//   A tank is 4× longer than tall. Pure vertical normalisation gives the
//   side view (V2) a CLOSER radius than the front view (V1) — because V2's
//   vertical silhouette (height only) is smaller than V1's. But visually V2
//   then LOOKS bigger because its 2.4-unit length now fills most of the
//   frame horizontally. Geometric mean of vert × horiz captures both
//   dimensions, so all views have the same PERCEIVED silhouette size.
//
// Derivation:
//   View-plane up'  = (−sin(el)·sin(az), cos(el), −sin(el)·cos(az))
//   View-plane right = (cos(az),          0,      −sin(az))
//   Vertical extent  = L_x·sin(el)·|sin(az)| + L_y·cos(el)
//                                            + L_z·sin(el)·|cos(az)|
//   Horizontal extent = L_x·|cos(az)| + L_z·|sin(az)|
//   Solve r such that sqrt(vert × horiz) / (2·r·tan(fov/2)) = F_gm.
//   Fallback: horizontal fill cannot exceed F_hMax (prevents side-view
//   length clipping off-screen).
function solveHeroRadius(
  az: number, el: number,
  L_x: number, L_y: number, L_z: number,
  fovRad: number, aspect: number,
  F_gm: number,      // target geometric-mean fill (e.g. 0.55)
  F_h_max: number,   // max horizontal fill before we pull back (e.g. 0.85)
): number {
  const sEl = Math.sin(el);
  const cEl = Math.cos(el);
  const sAz = Math.abs(Math.sin(az));
  const cAz = Math.abs(Math.cos(az));
  const vertExt  = L_x * sAz * sEl + L_y * cEl + L_z * cAz * sEl;
  const horizExt = L_x * cAz + L_z * sAz;
  const gmExt    = Math.sqrt(vertExt * horizExt);
  const tanHalfFov = Math.tan(fovRad / 2);
  const r_gm = gmExt    / (2 * tanHalfFov * F_gm);
  const r_h  = horizExt / (2 * tanHalfFov * aspect * F_h_max);
  return Math.max(r_gm, r_h);
}

function computeHeroes(
  L_x: number, L_y: number, L_z: number,
  fovRad: number, aspect: number,
): Heroes {
  const F_gm   = 0.55;   // geometric-mean silhouette fills 55 % of viewport H
  const F_hMax = 0.85;   // never let horizontal fill exceed 85 %
  const solve = (az: number, el: number) =>
    solveHeroRadius(az, el, L_x, L_y, L_z, fovRad, aspect, F_gm, F_hMax);

  // V4 elevation lowered from 0.68 → 0.30. At 0.68, the tank's length
  // projects almost fully onto the view-plane vertical axis, forcing an
  // 8-unit radius and making V4 appear tiny. At 0.30 the aerial feel is
  // retained while the solved radius stays within ~1.7× of V1.
  const v1_az = Math.PI,         v1_el = 0.09;
  const v2_az = Math.PI / 2,     v2_el = 0.08;
  const v3_az = 0,               v3_el = 0.085;
  const v4_az = Math.PI / 4,     v4_el = 0.30;

  return {
    entryStart: { az: Math.PI * 0.78, el: 0.55, r: solve(Math.PI * 0.78, 0.55) * 1.25 },
    v1:         { az: v1_az, el: v1_el, r: solve(v1_az, v1_el) },
    v2:         { az: v2_az, el: v2_el, r: solve(v2_az, v2_el) },
    v3:         { az: v3_az, el: v3_el, r: solve(v3_az, v3_el) },
    v4:         { az: v4_az, el: v4_el, r: solve(v4_az, v4_el) },
    // Finale "hero reveal" — camera lands front-right quarter. Radius
    // multiplier < 1 so the tank stays tight in frame (≥50 % of viewport
    // height) instead of zooming out to reveal the pond. Reflection is
    // still visible because the mirror plane extends 60 m either way.
    driveArr:   { az: Math.PI * 0.28, el: 0.42,
                  r: solve(Math.PI * 0.28, 0.42) * 0.90 },
  };
}

// ── Rich transition helper — 4-phase Ferrari-style pass ────────────────
// The 2-phase orbit/dolly split was adequate, but "richer" per the user's
// brief means more narrative. A real cinematic pass has four beats:
//
//   1. Anticipation (8 %)  — reverse-kick. Azimuth pulls OPPOSITE the
//      target direction by `antAz`, radius grows by `antR`. The "inhale"
//      — the viewer reads a moment of consideration before the commit.
//
//   2. Sweep-A (30 %)      — the rebound. Azimuth crosses the start point
//      under acceleration and reaches the midpoint of the orbit. Elevation
//      begins its breath — rising (crane-up) or dipping (crane-down) toward
//      `midEl`. Radius returns to baseline from the anticipation pull-back.
//
//   3. Sweep-B (30 %)      — the follow-through. Azimuth continues past the
//      target by `overshoot` — the operator momentarily "over-rotates" the
//      rig. Elevation lands on `endEl`. Radius constant (still orbiting).
//
//   4. Settle (32 %)       — the correction. Overshoot unwinds to `endAz`,
//      radius dollies to `endR`, FOV-breath relaxes. The look target starts
//      drifted (`lookDriftAxis`, anticipating the next hero) and returns to
//      origin at the landing — so the camera's gaze "reads" the tank
//      approaching the new angle before settling.
//
// Why it works: the anticipation sets rhythm, the elevation breath gives
// the pass a vertical arc (not just a flat orbit), the overshoot
// introduces operator imperfection, and the look drift pre-registers
// the destination so the arrival feels inevitable, not sudden.
interface RichTransitionSpec {
  t0: number; t1: number;
  startAz: number; startEl: number; startR: number;
  endAz: number;   endEl: number;   endR: number;
  elBump: number;          // + = rise mid-sweep, − = dip mid-sweep
  antAz: number;           // anticipation az kick magnitude (positive; direction inferred)
  antR: number;            // anticipation radius pull-back
  overshoot: number;       // az overshoot past endAz during sweep-B
  lookDrift: readonly [number, number, number]; // look target pre-registers next hero
  style: CameraStyle;
  stepsAnt?: number;
  stepsSweepA?: number;
  stepsSweepB?: number;
  stepsSettle?: number;
}

function buildRichTransition(spec: RichTransitionSpec, keys: CamKey[]): void {
  const S    = spec.style;
  const dur  = spec.t1 - spec.t0;
  const tAnt = spec.t0 + dur * 0.08;
  const tMid = spec.t0 + dur * 0.38;
  const tEnd = spec.t0 + dur * 0.68;

  const azDir = Math.sign(spec.endAz - spec.startAz) || 1;
  const antAz  = spec.startAz - azDir * spec.antAz;
  const azOver = spec.endAz   + azDir * spec.overshoot;
  const midAz  = (spec.startAz + spec.endAz) / 2;
  const midEl  = Math.max(spec.startEl, spec.endEl) + spec.elBump;
  const antR   = spec.startR + spec.antR;

  const drift: [number, number, number] = [
    spec.lookDrift[0], spec.lookDrift[1], spec.lookDrift[2],
  ];

  // Phase 1: anticipation — reverse-kick in az, radius pull-back.
  // easeInOutSine for zero start/end velocity — matches the hold-end and
  // the sweep-A-start velocities at the segment boundaries.
  keys.push(...buildOrbitSegment({
    tStart: spec.t0, tEnd: tAnt,
    radiusStart: spec.startR, radiusEnd: antR,
    azimuthStart: spec.startAz, azimuthEnd: antAz,
    elevationStart: spec.startEl, elevationEnd: spec.startEl,
    steps: spec.stepsAnt ?? 8, easing: Easing.easeInOutSine,
    lookLead: S.lookLead * 0.1, drift: 0, bias: S.bias,
  }, false));

  // Phase 2: sweep-A — rebound past start, crane to mid-elevation.
  keys.push(...buildOrbitSegment({
    tStart: tAnt, tEnd: tMid,
    radiusStart: antR, radiusEnd: spec.startR,
    azimuthStart: antAz, azimuthEnd: midAz,
    elevationStart: spec.startEl, elevationEnd: midEl,
    steps: spec.stepsSweepA ?? 22, easing: S.easing.orbit,
    lookLead: S.lookLead, drift: S.drift, bias: S.bias,
    lookStart: [0, 0, 0], lookEnd: drift,
  }, false));

  // Phase 3: sweep-B — continue orbit past target (overshoot), crane down
  // to endEl. Look target HOLDS at drift — camera is still "reading" the
  // destination rather than centring the tank.
  keys.push(...buildOrbitSegment({
    tStart: tMid, tEnd: tEnd,
    radiusStart: spec.startR, radiusEnd: spec.startR,
    azimuthStart: midAz, azimuthEnd: azOver,
    elevationStart: midEl, elevationEnd: spec.endEl,
    steps: spec.stepsSweepB ?? 22, easing: S.easing.orbit,
    lookLead: S.lookLead * 0.9, drift: S.drift * 0.7, bias: S.bias,
    lookStart: drift, lookEnd: drift,
  }, false));

  // Phase 4: settle — unwind overshoot, dolly to endR, look re-centres.
  // easeInOutSine for matched zero velocity at boundaries with the
  // sweep-B end and the following hold.
  keys.push(...buildOrbitSegment({
    tStart: tEnd, tEnd: spec.t1,
    radiusStart: spec.startR, radiusEnd: spec.endR,
    azimuthStart: azOver, azimuthEnd: spec.endAz,
    elevationStart: spec.endEl, elevationEnd: spec.endEl,
    steps: spec.stepsSettle ?? 16, easing: Easing.easeInOutSine,
    lookLead: S.lookLead * 0.3, drift: 0, bias: S.bias,
    lookStart: drift, lookEnd: [0, 0, 0],
  }, false));
}

// ── Compose CAM_KEYS from the active style ──────────────────────────────
// V1→V2 and V2→V3 use a 4-phase rich pass (anticipation az-kick / sweep-A
// with elevation breath / sweep-B with overshoot / settle with look drift).
// V3→V4 keeps its bespoke hesitate/climb/settle (narrative peak).
// V4→drive banks through a 3-phase spiral.
//
// SCALE-STANDARDISATION RULES (enforced below):
//   (1) Holds hold. No radius breathing — radiusStart === radiusEnd at every
//       hold. Keeps the tank's apparent size locked while the viewer reads
//       the composition.
//   (2) Rich transitions pass `antR: 0` — the anticipation phase only
//       kicks the azimuth, never the radius. (Radius pull-backs were
//       responsible for the 4–7 % "size dip" at the start of every pass.)
//   (3) V3→V4 removes the inhale radius pull-back for the same reason.
//   (4) The settle phase inside each transition is the ONLY place radius
//       changes, and it uses `easeInOutSine` so the dolly integrates
//       smoothly with the rest of the motion.
function buildCamKeys(HEROES: Heroes): CamKey[] {
  const S = CAMERA_STYLE;
  const T = S.timing;
  const E = S.easing;
  const V = HEROES;
  const keys: CamKey[] = [];
  let t = 0;

  const add = (spec: OrbitSpec, first: boolean) =>
    keys.push(...buildOrbitSegment(spec, first));

  // Apply overshoot past `end` in the direction of travel.
  const overshoot = (start: number, end: number, amount: number) =>
    end + Math.sign(end - start) * amount;

  // Entry — sweeping swoop (style.easing.entry)
  {
    const te = t + T.entry;
    add({
      tStart: t, tEnd: te,
      radiusStart: V.entryStart.r, radiusEnd: V.v1.r,
      azimuthStart: V.entryStart.az, azimuthEnd: V.v1.az,
      elevationStart: V.entryStart.el, elevationEnd: V.v1.el,
      steps: 48, easing: E.entry,
      lookLead: S.lookLead * 0.4, drift: S.drift * 0.4, bias: S.bias,
    }, true);
    t = te;
  }

  // V1 HOLD — radius locked (no breathing dolly). Elevation drifts very
  // slightly for organic feel. Densified from 18 → 54 steps and swapped
  // from easeInOutSine → smootherstep (quintic, C2 continuous) so the
  // long hold reads as glass-smooth instead of subtly stepped.
  {
    const te = t + T.v1;
    add({
      tStart: t, tEnd: te,
      radiusStart: V.v1.r, radiusEnd: V.v1.r,
      azimuthStart: V.v1.az, azimuthEnd: V.v1.az,
      elevationStart: V.v1.el + 0.01, elevationEnd: V.v1.el,
      steps: 54, easing: Easing.smootherstep,
      lookLead: S.lookLead * 0.2, drift: S.drift * 0.2, bias: S.bias,
    }, false);
    t = te;
  }

  // V1 → V2 RICH TRANSITION — "reveal pass around the front-left quarter"
  // Narrative: reverse-kick (inhale), rebound past V1, crane UP over the
  // front corner (elBump +0.12), overshoot past V2, unwind with look
  // anchor drifting toward the front-right quadrant (pre-reads V2).
  {
    const te = t + T.v1_v2;
    buildRichTransition({
      t0: t, t1: te,
      startAz: V.v1.az, startEl: V.v1.el, startR: V.v1.r,
      endAz:   V.v2.az, endEl:   V.v2.el, endR:   V.v2.r,
      elBump: 0.08,                 // gentler crane (was 0.12)
      antAz: 0.035, antR: 0,        // softer anticipation (was 0.05)
      overshoot: S.overshoot,
      lookDrift: [0.06, 0, -0.10],  // subtle look shift (was [0.32, 0, -0.55])
      style: S,
    }, keys);
    t = te;
  }

  // V2 HOLD — radius locked. Az drifts for subtle parallax.
  // Densified from 18 → 42 steps + smootherstep for seamless drift.
  {
    const te = t + T.v2;
    add({
      tStart: t, tEnd: te,
      radiusStart: V.v2.r, radiusEnd: V.v2.r,
      azimuthStart: V.v2.az + 0.03, azimuthEnd: V.v2.az - 0.02,
      elevationStart: V.v2.el + 0.008, elevationEnd: V.v2.el,
      steps: 42, easing: Easing.smootherstep,
      lookLead: S.lookLead * 0.2, drift: S.drift * 0.2, bias: S.bias,
    }, false);
    t = te;
  }

  // V2 → V3 RICH TRANSITION — "slip past the tracks to the rear"
  // Narrative: reverse-kick, rebound, crane DOWN mid-sweep (elBump −0.04)
  // so the camera briefly dips below eye level and reads the tracks.
  // Overshoot past V3, unwind. Look drifts toward rear-right quadrant —
  // the gaze pre-reads the engine deck before the arrival.
  {
    const te = t + T.v2_v3;
    buildRichTransition({
      t0: t, t1: te,
      startAz: V.v2.az, startEl: V.v2.el, startR: V.v2.r,
      endAz:   V.v3.az, endEl:   V.v3.el, endR:   V.v3.r,
      elBump: -0.025,               // gentler dip (was -0.04)
      antAz: 0.035, antR: 0,        // softer anticipation (was 0.045)
      overshoot: S.overshoot,
      lookDrift: [0.05, 0, 0.08],   // subtle look shift (was [0.25, 0, 0.45])
      style: S,
    }, keys);
    t = te;
  }

  // V3 HOLD — radius locked. Elevation drifts slightly.
  // Densified from 18 → 48 steps + smootherstep for seamless drift.
  {
    const te = t + T.v3;
    add({
      tStart: t, tEnd: te,
      radiusStart: V.v3.r, radiusEnd: V.v3.r,
      azimuthStart: V.v3.az, azimuthEnd: V.v3.az,
      elevationStart: V.v3.el + 0.01, elevationEnd: V.v3.el,
      steps: 48, easing: Easing.smootherstep,
      lookLead: S.lookLead * 0.2, drift: S.drift * 0.2, bias: S.bias,
    }, false);
    t = te;
  }

  // V3 → V4 TRANSITION: 4-phase narrative peak (all constant-radius except
  // the final settle dolly).
  //   Phase 0 (8 %):  INHALE        — az reverse-kick only. No radius change.
  //   Phase 1 (12 %): HESITATION    — tiny el creep, az rebounds to V3.az.
  //   Phase 2 (55 %): AGGRESSIVE CLIMB — az + el overshoot past target.
  //                                    Radius held at V3.r — size constant.
  //   Phase 3 (25 %): SETTLE        — overshoot unwinds + easeInOutSine
  //                                    dolly to V4.r. This is the ONE time
  //                                    the tank's apparent size changes in
  //                                    the whole showcase — and it's slow,
  //                                    symmetric, and coincides with the
  //                                    aerial reveal (motivated).
  {
    const te       = t + T.v3_v4;
    const tInhale  = t + T.v3_v4 * 0.08;
    const tHesEnd  = t + T.v3_v4 * 0.20;
    const tClimb   = t + T.v3_v4 * 0.75;
    //      te     = t + T.v3_v4 * 1.00

    const azOver = overshoot(V.v3.az, V.v4.az, S.overshoot);
    const elOver = V.v4.el + 0.05;
    const azKick = V.v3.az + Math.sign(V.v4.az - V.v3.az) * -0.03;

    // Phase 0: INHALE — az reverse-kick. Radius LOCKED. easeInOutSine for
    // zero start/end velocity matching the preceding hold and following
    // hesitation.
    add({
      tStart: t, tEnd: tInhale,
      radiusStart: V.v3.r, radiusEnd: V.v3.r,
      azimuthStart: V.v3.az, azimuthEnd: azKick,
      elevationStart: V.v3.el, elevationEnd: V.v3.el,
      steps: 8, easing: Easing.easeInOutSine,
      lookLead: S.lookLead * 0.15, drift: 0, bias: S.bias,
    }, false);
    // Phase 1: hesitation — az rebounds, tiny el creep, radius locked.
    add({
      tStart: tInhale, tEnd: tHesEnd,
      radiusStart: V.v3.r, radiusEnd: V.v3.r,
      azimuthStart: azKick, azimuthEnd: V.v3.az,
      elevationStart: V.v3.el, elevationEnd: V.v3.el + 0.04,
      steps: 10, easing: Easing.easeInOutSine,
      lookLead: S.lookLead * 0.3, drift: S.drift * 0.3, bias: S.bias,
    }, false);
    // Phase 2: aggressive climb — radius HELD at V3.r. Look target stays
    // on the tank's origin (was drifting +Y=0.12 which made the camera
    // tilt up, reading as "tank leaning back"). Angle change alone carries
    // the climb narrative.
    add({
      tStart: tHesEnd, tEnd: tClimb,
      radiusStart: V.v3.r, radiusEnd: V.v3.r,
      azimuthStart: V.v3.az, azimuthEnd: azOver,
      elevationStart: V.v3.el + 0.04, elevationEnd: elOver,
      steps: 34, easing: E.orbit,
      lookLead: S.lookLead * 0.5, drift: S.drift, bias: S.bias,
      lookStart: [0, 0, 0], lookEnd: [0, 0, 0],
    }, false);
    // Phase 3: settle — the ONE dolly, with easeInOutSine for a symmetric
    // in/out scale transition. Look target held on the tank origin — no
    // Y drift, so the aerial arrival reads as pure crane-out, no tilt.
    add({
      tStart: tClimb, tEnd: te,
      radiusStart: V.v3.r, radiusEnd: V.v4.r,
      azimuthStart: azOver, azimuthEnd: V.v4.az,
      elevationStart: elOver, elevationEnd: V.v4.el,
      steps: 24, easing: Easing.easeInOutSine,
      lookLead: S.lookLead * 0.3, drift: 0, bias: S.bias,
      lookStart: [0, 0, 0], lookEnd: [0, 0, 0],
    }, false);
    t = te;
  }

  // V4 HOLD — aerial drift, radius locked.
  {
    const te = t + T.v4;
    add({
      tStart: t, tEnd: te,
      radiusStart: V.v4.r, radiusEnd: V.v4.r,
      azimuthStart: V.v4.az - 0.025, azimuthEnd: V.v4.az + 0.02,
      elevationStart: V.v4.el + 0.015, elevationEnd: V.v4.el - 0.01,
      steps: 18, easing: E.hold,
      lookLead: S.lookLead * 0.2, drift: S.drift * 0.2, bias: S.bias,
    }, false);
    t = te;
  }

  // V4 → drive HERO REVEAL — 3-phase descent to a pedestal hero shot.
  //   Phase 1 (28 %): BANK APPROACH — descend from aerial, azimuth
  //                    whips past driveArr.az for the Ferrari bank.
  //   Phase 2 (30 %): SETTLE        — azimuth unwinds, radius eases
  //                    toward driveArr.r (hero framing). Look target
  //                    stays on the tank centre — no road-chase pan.
  //   Phase 3 (42 %): HERO HOLD     — subtle azimuth orbit (~4°)
  //                    around the hovering + spinning tank. Radius
  //                    and elevation are held; the camera is now a
  //                    pedestal, letting the tank rotate in frame.
  {
    const te       = t + T.drive;
    const tBankEnd = t + T.drive * 0.28;
    const tHoldEnd = t + T.drive * 0.58;

    const bankAz = V.driveArr.az + 0.12;

    // Phase 1: bank approach — helicopter tilts into the turn.
    add({
      tStart: t, tEnd: tBankEnd,
      radiusStart: V.v4.r, radiusEnd: V.v4.r * 0.90,
      azimuthStart: V.v4.az, azimuthEnd: bankAz,
      elevationStart: V.v4.el, elevationEnd: (V.v4.el + V.driveArr.el) / 2,
      lookStart: [0, 0, 0], lookEnd: [0, 0, 0],
      steps: 22, easing: Easing.easeInOutSine,
      lookLead: S.lookLead * 0.3, drift: 0, bias: S.bias,
    }, false);
    // Phase 2: settle — radius + elevation + azimuth all resolve to
    // the hero framing. Look target locked to tank origin.
    add({
      tStart: tBankEnd, tEnd: tHoldEnd,
      radiusStart: V.v4.r * 0.90, radiusEnd: V.driveArr.r,
      azimuthStart: bankAz, azimuthEnd: V.driveArr.az,
      elevationStart: (V.v4.el + V.driveArr.el) / 2, elevationEnd: V.driveArr.el,
      lookStart: [0, 0, 0], lookEnd: [0, 0, 0],
      steps: 22, easing: Easing.easeInOutSine,
      lookLead: S.lookLead * 0.15, drift: 0, bias: S.bias,
    }, false);
    // Phase 3: hero hold — ~4° azimuthal breath while the tank spins
    // in the frame. Keeps the camera alive without stealing attention
    // from the tank's turntable rotation.
    add({
      tStart: tHoldEnd, tEnd: te,
      radiusStart: V.driveArr.r, radiusEnd: V.driveArr.r,
      azimuthStart: V.driveArr.az, azimuthEnd: V.driveArr.az + 0.07,
      elevationStart: V.driveArr.el, elevationEnd: V.driveArr.el,
      lookStart: [0, 0, 0], lookEnd: [0, 0, 0],
      steps: 22, easing: Easing.easeInOutSine,
      lookLead: 0, drift: 0, bias: S.bias,
    }, false);
    t = te;
  }

  return keys;
}

// Drive start for driveT calculation in useFrame.
const DRIVE_START_T = 1 - CAMERA_STYLE.timing.drive;

// Catmull-Rom interpolation of a single scalar. Passes exactly through p1
// and p2 with tangents derived from p0 and p3, giving C1-continuous motion
// through every keyframe.
function catmullRom1D(
  p0: number, p1: number, p2: number, p3: number, t: number,
): number {
  const t2 = t * t;
  const t3 = t * t2;
  return 0.5 * (
    2 * p1 +
    (p2 - p0) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (p3 - 3 * p2 + 3 * p1 - p0) * t3
  );
}

// Sample the keyframe track at progress p (piecewise Catmull-Rom through
// all keys). `out.pos` / `out.look` are filled in place.
function evalCamKey(
  keys: readonly CamKey[],
  p: number,
  out: { pos: THREE.Vector3; look: THREE.Vector3 },
) {
  const n = keys.length;

  if (p <= keys[0].t) {
    const k = keys[0];
    out.pos.set(k.pos[0], k.pos[1], k.pos[2]);
    out.look.set(k.look[0], k.look[1], k.look[2]);
    return;
  }
  if (p >= keys[n - 1].t) {
    const k = keys[n - 1];
    out.pos.set(k.pos[0], k.pos[1], k.pos[2]);
    out.look.set(k.look[0], k.look[1], k.look[2]);
    return;
  }

  for (let i = 0; i < n - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (p >= a.t && p <= b.t) {
      const tt = (p - a.t) / (b.t - a.t);
      // Clamp neighbour indices at the track ends so endpoints get an
      // "open" Catmull-Rom treatment (tangent = p2 - p1 at the ends).
      const aPrev = keys[Math.max(0, i - 1)];
      const bNext = keys[Math.min(n - 1, i + 2)];

      out.pos.set(
        catmullRom1D(aPrev.pos[0], a.pos[0], b.pos[0], bNext.pos[0], tt),
        catmullRom1D(aPrev.pos[1], a.pos[1], b.pos[1], bNext.pos[1], tt),
        catmullRom1D(aPrev.pos[2], a.pos[2], b.pos[2], bNext.pos[2], tt),
      );
      out.look.set(
        catmullRom1D(aPrev.look[0], a.look[0], b.look[0], bNext.look[0], tt),
        catmullRom1D(aPrev.look[1], a.look[1], b.look[1], bNext.look[1], tt),
        catmullRom1D(aPrev.look[2], a.look[2], b.look[2], bNext.look[2], tt),
      );
      return;
    }
  }
}

// Build a richly detailed canvas road texture in the browser.
//   Layers painted back-to-front:
//     1. Two-stop horizontal asphalt gradient (slightly lighter crown,
//        darker at the edges — reads as wet-set asphalt).
//     2. Fine aggregate grain (~10k 1-px dots with varying alpha).
//     3. Larger aggregate pebbles (~500 small dark circles).
//     4. Oil streaks + water patches (30 dark smudges).
//     5. Crack network — 18 short zigzag strokes.
//     6. Edge lines — 10 px thick with periodic wear speckle.
//     7. Centre dashes — yellow with wear spots per dash.
//     8. Reflective "cat's-eyes" every 160 px at both edges — amber
//        dot with soft radial glow (sells the depth of a real road
//        even when scrolling slowly).
function makeRoadTexture(): THREE.CanvasTexture {
  const W = 512, H = 1024;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;

  // 1. Asphalt base with crown gradient.
  const base = ctx.createLinearGradient(0, 0, W, 0);
  base.addColorStop(0,    '#0b0b0c');
  base.addColorStop(0.5,  '#17181a');
  base.addColorStop(1,    '#0b0b0c');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // 2. Fine aggregate grain.
  for (let i = 0; i < 10000; i++) {
    ctx.fillStyle = `rgba(255, 255, 255, ${Math.random() * 0.09})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1, 1);
  }

  // 3. Larger aggregate pebbles.
  for (let i = 0; i < 520; i++) {
    ctx.fillStyle = `rgba(90, 90, 90, ${0.08 + Math.random() * 0.12})`;
    const r = 1.5 + Math.random() * 3;
    ctx.beginPath();
    ctx.arc(Math.random() * W, Math.random() * H, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Oil streaks and water patches.
  for (let i = 0; i < 30; i++) {
    ctx.fillStyle = `rgba(0, 0, 0, ${0.08 + Math.random() * 0.18})`;
    const w = 8 + Math.random() * 36;
    const h = 40 + Math.random() * 140;
    ctx.fillRect(Math.random() * (W - w), Math.random() * H, w, h);
  }

  // 5. Crack network.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.lineWidth = 0.9;
  for (let i = 0; i < 18; i++) {
    let x = Math.random() * W, y = Math.random() * H;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 5 + Math.random() * 8;
    for (let j = 0; j < segs; j++) {
      x += (Math.random() - 0.5) * 38;
      y += Math.random() * 14;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // 6. Edge lines — 10 px thick with wear speckle.
  ctx.fillStyle = 'rgba(240, 240, 230, 0.88)';
  ctx.fillRect(14, 0, 10, H);
  ctx.fillRect(W - 24, 0, 10, H);
  for (let y = 0; y < H; y += 2) {
    if (Math.random() > 0.88) {
      ctx.fillStyle = `rgba(30, 30, 30, ${0.3 + Math.random() * 0.4})`;
      ctx.fillRect(14, y, 10, 2);
      ctx.fillRect(W - 24, y, 10, 2);
    }
  }

  // 7. Centre dashes — worn yellow.
  const dashH = 90, gapH = 68;
  for (let y = 0; y < H; y += dashH + gapH) {
    ctx.fillStyle = 'rgba(255, 220, 100, 0.92)';
    ctx.fillRect(W / 2 - 5, y, 10, dashH);
    // Wear spots.
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = `rgba(80, 70, 30, ${0.3 + Math.random() * 0.4})`;
      ctx.fillRect(
        W / 2 - 5 + Math.random() * 10,
        y + Math.random() * dashH,
        2 + Math.random() * 2,
        2 + Math.random() * 2,
      );
    }
  }

  // 8. Reflective cat's-eyes at edges.
  const eyeSpacing = 160;
  for (let y = 40; y < H; y += eyeSpacing) {
    [34, W - 34].forEach((cx) => {
      // Glow halo.
      const g = ctx.createRadialGradient(cx, y, 1, cx, y, 14);
      g.addColorStop(0, 'rgba(255, 220, 120, 0.75)');
      g.addColorStop(1, 'rgba(255, 220, 120, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - 14, y - 14, 28, 28);
      // Dot core.
      ctx.fillStyle = 'rgba(255, 230, 130, 1)';
      ctx.beginPath();
      ctx.arc(cx, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 20);
  return tex;
}

// Shoulder strip — dirt base with scattered gravel specks AND evenly
// spaced delineator posts. The posts give a strong 3D-depth cue as
// they scroll past at speed.
function makeShoulderTexture(): THREE.CanvasTexture {
  const W = 64, H = 1024;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;

  // Base dirt.
  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0,   '#2a2722');
  base.addColorStop(0.5, '#32302b');
  base.addColorStop(1,   '#2a2722');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // Gravel specks.
  for (let i = 0; i < 220; i++) {
    const a = 0.08 + Math.random() * 0.32;
    ctx.fillStyle = `rgba(200, 185, 150, ${a})`;
    const h = 2 + Math.random() * 18;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1.5, h);
  }

  // Grass tufts — darker greenish speckle at horizontal bands.
  for (let i = 0; i < 140; i++) {
    ctx.fillStyle = `rgba(70, 80, 55, ${0.15 + Math.random() * 0.25})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1, 2 + Math.random() * 4);
  }

  // Delineator posts every 100 px — white vertical bar with a reflective
  // red band near top. Reads as highway chevron markers.
  const postSpacing = 110;
  const postW = 5;
  const postH = 38;
  for (let y = 20; y < H; y += postSpacing) {
    const cx = W / 2 - postW / 2;
    // Post body.
    ctx.fillStyle = 'rgba(232, 232, 228, 0.92)';
    ctx.fillRect(cx, y, postW, postH);
    // Red reflector band.
    ctx.fillStyle = 'rgba(235, 95, 80, 0.95)';
    ctx.fillRect(cx, y + 6, postW, 6);
    // Subtle shadow base.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(cx - 1, y + postH, postW + 2, 3);
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 40);
  return tex;
}

// Tire-tread track texture — two dark bands against a transparent
// base. Used on a mesh placed JUST BEHIND the tank during drive to
// sell "the tank drove across this road".
function makeTireTrackTexture(): THREE.CanvasTexture {
  const W = 256, H = 1024;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;

  // Transparent base.
  ctx.clearRect(0, 0, W, H);

  // Two bands — 28 px wide, at 35 % and 65 % of width.
  const bandW = 28;
  const leftX  = Math.round(W * 0.35 - bandW / 2);
  const rightX = Math.round(W * 0.65 - bandW / 2);

  // Bands fade along Y (darkest at bottom = just behind tank, fading
  // toward the top = far behind the tank in the past).
  for (let y = 0; y < H; y += 2) {
    const fade = Math.pow(y / H, 1.6);
    const alpha = (1 - fade) * 0.55;
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    ctx.fillRect(leftX, y, bandW, 2);
    ctx.fillRect(rightX, y, bandW, 2);
  }

  // Thin tread chevron pattern on each band.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  for (let y = 0; y < H; y += 6) {
    ctx.fillRect(leftX - 1,  y, bandW + 2, 1);
    ctx.fillRect(rightX - 1, y, bandW + 2, 1);
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 8);
  return tex;
}

interface ShowcaseTankProps {
  progressRef: React.RefObject<number>;
}

const ShowcaseTank: React.FC<ShowcaseTankProps> = ({ progressRef }) => {
  const gltf = useGLTF(MODEL_URL);
  const rootRef = useRef<THREE.Group>(null);
  const tankRef = useRef<THREE.Group>(null);
  const roadMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const shoulderLMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const shoulderRMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const trackMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const gridMatRef = useRef<THREE.ShaderMaterial>(null);
  const mirrorRef = useRef<THREE.Mesh>(null);
  const tankMirrorRef = useRef<THREE.Group>(null);
  const fluidFloorMatRef = useRef<THREE.ShaderMaterial>(null);
  const vignetteMatRef = useRef<THREE.ShaderMaterial>(null);
  const vignetteMeshRef = useRef<THREE.Mesh>(null);
  const smoothP = useRef(0);

  // Pre-allocated scratch vectors (avoid per-frame allocation in useFrame).
  const camPos = useRef(new THREE.Vector3());
  const camLook = useRef(new THREE.Vector3());
  // Smoothed camera + look target — velocity-lagged behind the spline so
  // the rig has "mass" (inertia). Style.inertia controls the damping rate.
  const camLookSmooth = useRef(new THREE.Vector3());
  const camInit = useRef(false);
  // Scratch quaternion + axis for camera roll. Applied as a local-Z
  // quaternion multiply (NOT via rotation.z = X), which avoids the
  // Euler gimbal-lock flip that hits the camera near azimuth = ±π/2.
  const rollQuat = useRef(new THREE.Quaternion());
  const rollAxis = useRef(new THREE.Vector3(0, 0, 1));
  // Scratch vector for camera forward-direction (vignette placement).
  const camFwd = useRef(new THREE.Vector3());

  // ── LIQUID MIRROR — fluid floor + reflection swirl ──────────────────
  // Shared uniforms drive BOTH the mirror floor surface shader AND the
  // flipped-tank clone's vertex warp (injected via onBeforeCompile on
  // every material of the mirror scene). This way, dragging the mouse
  // fast causes the floor to ripple AND the reflection to swirl in
  // coherence — they read as one liquid system, not two parallel effects.
  //
  //   uFluidTime    — monotonic seconds, drives ambient caustic + ripple.
  //   uFluidMouse   — normalized [0,1] NDC mouse position (Y flipped).
  //   uFluidEnergy  — scalar in [0, 1.5] accumulated from mouse speed;
  //                   decays each frame. High energy = visible swirl.
  //   uFluidDrive   — driveT gate (0 pre-drive, 1 in finale). Masks the
  //                   whole effect so the showcase views stay still.
  const fluidUniforms = useMemo(
    () => ({
      uFluidTime:   { value: 0 },
      // World-space (X, Z) mouse projection onto the floor plane. The
      // screen-NDC mouse is raycast against y = tankBottomY each frame
      // (in useFrame, see below) so that shaders can compute distance
      // in the same units the plane is measured in (metres).
      uFluidMouse:  { value: new THREE.Vector2(0, 0) },
      uFluidEnergy: { value: 0 },
      uFluidDrive:  { value: 0 },
      // Timestamp of the most recent splash (click or hover surge). The
      // wave shader uses (uFluidTime - uFluidSplashTime) as ripple age
      // so the wave-front travels outward from the impact point instead
      // of collapsing instantly (which happens if you use uFluidTime
      // directly — it grows unbounded and kills amplitudes).
      uFluidSplashTime: { value: -1000 },
    }),
    [],
  );
  // Per-frame mouse tracking state. Stored in a ref (not state) so the
  // mousemove handler doesn't trigger React re-renders at 120 Hz.
  //   x, y       — latest normalized device coords (0..1, Y flipped).
  //   lastX, lastY — previous frame's coords (used for velocity).
  //   lastT      — timestamp ms (for dt).
  //   energy     — integrated speed, decayed each frame in useFrame.
  const fluidStateRef = useRef({
    x: 0.5, y: 0.5,
    lastX: 0.5, lastY: 0.5,
    lastT: 0,
    energy: 0,
    // Timestamp (ms) of the last hover-triggered splash. Throttles
    // uFluidSplashTime re-stamps so the wavefront can actually travel.
    lastSplashMs: 0,
  });
  // Scratch vectors for the per-frame screen → floor raycast so we
  // don't allocate in useFrame. Reused every tick.
  const rayV = useRef(new THREE.Vector3());
  const rayDir = useRef(new THREE.Vector3());

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const f = fluidStateRef.current;
      const nx = e.clientX / window.innerWidth;
      const ny = 1 - e.clientY / window.innerHeight;  // flip Y for shader UV
      const now = performance.now();
      const dt = Math.max(1 / 240, (now - f.lastT) / 1000);
      const dx = nx - f.lastX;
      const dy = ny - f.lastY;
      const speed = Math.hypot(dx, dy) / dt;  // normalized units / sec
      // Hover feeds only the cursor-halo "tail" — energy builds with
      // motion and paints a soft glow under the pointer via the halo
      // term in the floor fragment shader. We intentionally do NOT
      // stamp uFluidSplashTime here: without a fresh splash, age keeps
      // growing and the wavefront mask has already propagated off to
      // infinity, so no new concentric rings form. Rings are reserved
      // for clicks (see onFloorClick).
      f.energy = Math.min(1.2, f.energy + speed * 0.35);
      f.x = nx;
      f.y = ny;
      f.lastX = nx;
      f.lastY = ny;
      f.lastT = now;
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, []);

  // Click-to-splash — hitting the mirror floor punches a big, sharp
  // energy spike at the exact click point. Uses event.point (world-
  // space hit from R3F's raycaster) so it lines up with geometry, not
  // screen-space. Stable callback so the mesh prop doesn't churn.
  const onFloorClick = useCallback((e: { point: THREE.Vector3 }) => {
    const f = fluidStateRef.current;
    fluidUniforms.uFluidMouse.value.set(e.point.x, e.point.z);
    fluidUniforms.uFluidSplashTime.value = fluidUniforms.uFluidTime.value;
    // Click is a stronger impulse than hover, but still bounded so the
    // wavelets stay fine-grained rather than turning into a dome.
    f.energy = Math.min(1.5, f.energy + 0.55);
  }, [fluidUniforms]);

  const {
    scene, mirrorScene, scale, tankBottomY,
    roadTexture, shoulderTextureL, shoulderTextureR, trackTexture,
    camKeys,
  } = useMemo(() => {
    const cloned = gltf.scene.clone(true);

    // Boost materials — high metalness reads near-black without an env map.
    cloned.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      const boost = (m: THREE.Material) => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        if (c.metalness !== undefined) c.metalness = 0.2;
        if (c.roughness !== undefined) c.roughness = 0.7;
        return c;
      };
      if (Array.isArray(mat)) mesh.material = mat.map(boost);
      else if (mat) mesh.material = boost(mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    });

    // ── Auto-orient — stage 1: upright ──────────────────────────────────
    // Try all 12 principal-axis combinations (4 X-rots × 3 Z-rots) and pick
    // whichever makes Y the smallest dimension (tank standing, not on side).
    const xRots = [0, Math.PI / 2, -Math.PI / 2, Math.PI];
    const zRots = [0, Math.PI / 2, -Math.PI / 2];
    let bestRx = 0, bestRz = 0, bestScore = Infinity;
    for (const rx of xRots) {
      for (const rz of zRots) {
        cloned.rotation.set(rx, 0, rz);
        cloned.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(cloned);
        const s = b.getSize(new THREE.Vector3());
        const score = s.y / (Math.min(s.x, s.z) || 1);
        if (score < bestScore) {
          bestScore = score;
          bestRx = rx;
          bestRz = rz;
        }
      }
    }
    cloned.rotation.set(bestRx, 0, bestRz);
    cloned.updateMatrixWorld(true);

    // ── Manual polarity override ────────────────────────────────────────
    // For THIS specific M1A2 Abrams GLB, Stage 1 produces an inverted
    // orientation. The flip below rotates 180° around world X once — it
    // fixes the world-space orientation of the tank itself, so every
    // view and every transition that orbits around origin automatically
    // sees an upright tank. Stages 2 and 3 are pure Y-rotations and
    // cannot undo this flip.
    //
    // If you swap in a different GLB and it now comes out inverted,
    // toggle INVERT_TANK back to false.
    const INVERT_TANK: boolean = false;
    if (INVERT_TANK) {
      const flipQ = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(Math.PI, 0, 0),
      );
      cloned.quaternion.premultiply(flipQ);
      cloned.updateMatrixWorld(true);
    }

    // ── Auto-orient — stage 2: longitudinal axis along Z ─────────────────
    const boxS2 = new THREE.Box3().setFromObject(cloned);
    const sizeS2 = boxS2.getSize(new THREE.Vector3());
    if (sizeS2.x > sizeS2.z) {
      const yRotQ = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, Math.PI / 2, 0),
      );
      cloned.quaternion.premultiply(yRotQ);
      cloned.updateMatrixWorld(true);
    }

    // ── Scale + centre ───────────────────────────────────────────────────
    const box1 = new THREE.Box3().setFromObject(cloned);
    const size1 = box1.getSize(new THREE.Vector3());
    const center1 = box1.getCenter(new THREE.Vector3());
    const longest = Math.max(size1.x, size1.y, size1.z) || 1;
    const scaleValue = 2.4 / longest;
    cloned.position.sub(center1);
    cloned.updateMatrixWorld(true);

    // ── Auto-orient — stage 3: barrel faces −Z ───────────────────────────
    {
      const wp = new THREE.Vector3();
      const hYProbe = size1.y / 2;
      let maxZElev = -Infinity;
      let minZElev = Infinity;
      cloned.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.getWorldPosition(wp);
        if (wp.y > hYProbe * 0.05) {
          if (wp.z > maxZElev) maxZElev = wp.z;
          if (wp.z < minZElev) minZElev = wp.z;
        }
      });
      if (
        isFinite(maxZElev) &&
        isFinite(minZElev) &&
        maxZElev > Math.abs(minZElev)
      ) {
        const flipQ = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(0, Math.PI, 0),
        );
        cloned.quaternion.premultiply(flipQ);
        cloned.updateMatrixWorld(true);
      }
    }

    // Post-orient half-height (for road placement).
    const box2 = new THREE.Box3().setFromObject(cloned);
    const size2 = box2.getSize(new THREE.Vector3());
    const bottomY = -(size2.y / 2) * scaleValue;

    // ── Solve per-view radii from the actual tank dimensions ────────────
    // Dimensions in WORLD space (post-scale): this is what the camera sees.
    // `box2` is pre-scale; multiply by scaleValue to get world dims.
    const L_x = size2.x * scaleValue;  // width
    const L_y = size2.y * scaleValue;  // height
    const L_z = size2.z * scaleValue;  // length (barrel-axis after stage 2)
    const fovRad = (CAMERA_STYLE.fovBase * Math.PI) / 180;
    // Canvas aspect — pulled from the viewport. 16:9 fallback is close to
    // the actual laptop aspect; re-solving on resize would require
    // regenerating the key track, which is an acceptable deferral.
    const aspect =
      typeof window !== 'undefined'
        ? window.innerWidth / window.innerHeight
        : 16 / 9;
    const HEROES = computeHeroes(L_x, L_y, L_z, fovRad, aspect);
    const camKeys: readonly CamKey[] = buildCamKeys(HEROES);

    // ── Mirror clone — a second copy of the tank scene with all its
    // materials swapped for semi-transparent variants. Rendered
    // beneath the floor plane with scale(1,-1,1) so it is visibly
    // the tank's upside-down reflection. Works without any
    // render-to-texture pass (reliable across all GL drivers).
    //
    // Fluid warp (NEW): every cloned material has onBeforeCompile
    // injected to displace vertices on X/Z by a mouse-driven swirl
    // field. Energy builds from fast drags and decays each frame.
    // The reflection therefore "swirls" in sympathy with the floor
    // ripples above — one coherent liquid system.
    const mirrorCloned = cloned.clone(true);
    // One-time scene-graph census so we can see exactly what the
    // mirror clone contains — particularly whether the track + wheel
    // meshes made it through `.clone(true)`. Output shows up in the
    // browser console.
    if (typeof window !== 'undefined') {
      let meshCount = 0;
      let instancedCount = 0;
      let totalVerts = 0;
      const namedMeshes: string[] = [];
      mirrorCloned.traverse((o) => {
        const m = o as THREE.Mesh & { isInstancedMesh?: boolean; count?: number };
        if (!m.isMesh) return;
        meshCount++;
        if (m.isInstancedMesh) instancedCount++;
        const g = m.geometry as THREE.BufferGeometry | undefined;
        const pos = g?.attributes?.position;
        if (pos) totalVerts += pos.count;
        if (m.name) namedMeshes.push(`${m.name}${m.isInstancedMesh ? `[×${m.count}]` : ''}`);
      });
      // eslint-disable-next-line no-console
      console.log(`[mirror-clone] meshes=${meshCount} instanced=${instancedCount} verts=${totalVerts}`);
      // eslint-disable-next-line no-console
      console.log(`[mirror-clone] named=`, namedMeshes.slice(0, 50));
    }
    mirrorCloned.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Disable frustum culling on every clone mesh.
      mesh.frustumCulled = false;
      // Recompute bounds so after any transform change they stay valid.
      if (mesh.geometry && typeof mesh.geometry.computeBoundingSphere === 'function') {
        mesh.geometry.computeBoundingSphere();
      }
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      const dim = (m: THREE.Material) => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        c.transparent = true;
        c.opacity = 0.75;
        c.depthWrite = false;
        c.side = THREE.DoubleSide;
        // Fluid warp — inject the same ripple field that drives the
        // floor surface into every mirror-clone vertex shader, so the
        // reflection visibly distorts in sympathy with the waves above.
        // We displace on X/Z (horizontal plane) so the reflection looks
        // like the tank's shape is being bent by wavelets, not lifted.
        c.onBeforeCompile = (shader) => {
          shader.uniforms.uFluidTime       = fluidUniforms.uFluidTime;
          shader.uniforms.uFluidMouse      = fluidUniforms.uFluidMouse;
          shader.uniforms.uFluidEnergy     = fluidUniforms.uFluidEnergy;
          shader.uniforms.uFluidDrive      = fluidUniforms.uFluidDrive;
          shader.uniforms.uFluidSplashTime = fluidUniforms.uFluidSplashTime;
          shader.vertexShader = shader.vertexShader.replace(
            '#include <common>',
            `#include <common>
             uniform float uFluidTime;
             uniform vec2  uFluidMouse;
             uniform float uFluidEnergy;
             uniform float uFluidDrive;
             uniform float uFluidSplashTime;`,
          );
          // Warp AFTER begin_vertex has set `transformed` from position.
          // Two superimposed displacements drive the reflection:
          //   (1) CLICK WAVEFRONT — travelling ring gated on splash age;
          //       produces the strong "a stone was dropped" distortion
          //       right after a click, fading as the wave propagates.
          //   (2) SUSTAINED RIPPLE — ambient radial sine driven by the
          //       current cursor position + uFluidEnergy, NOT gated by
          //       age. This means any hover or lingering energy keeps
          //       the reflection shimmering continuously, instead of
          //       going flat once the click wavefront sweeps past.
          shader.vertexShader = shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
             {
               vec4 wPos = modelMatrix * vec4(transformed, 1.0);
               float d = distance(wPos.xz, uFluidMouse);
               vec2 dir = (d > 1e-4)
                        ? normalize(wPos.xz - uFluidMouse)
                        : vec2(0.0);

               // (1) Click wavefront — hard ring, short-lived.
               float age = max(uFluidTime - uFluidSplashTime, 0.0);
               float c1 = 2.4;
               float k1 = 5.5;
               float front1 = max(age * c1 - d, 0.0);
               float arrived1 = step(d, age * c1);
               float env1 = arrived1
                          * exp(-d * 0.15)
                          * exp(-front1 * 0.35);
               float wRing = sin(d * k1 - age * c1 * k1)
                           * env1
                           * uFluidEnergy
                           * uFluidDrive
                           * 0.35;

               // (2) Sustained ripple — no age gate, just time + energy.
               // Keeps the reflection distorting as long as energy > 0,
               // whether from a past click, ongoing hover, or ambient
               // drive-phase floor.
               float k2 = 6.5;
               float wSus = sin(d * k2 - uFluidTime * 4.2)
                          * exp(-d * 0.22)
                          * uFluidEnergy
                          * uFluidDrive
                          * 0.18;

               float w = wRing + wSus;
               transformed.x += dir.x * w;
               transformed.z += dir.y * w;
             }`,
          );
        };
        return c;
      };
      if (Array.isArray(mat)) mesh.material = mat.map(dim);
      else if (mat) mesh.material = dim(mat);
    });

    return {
      scene: cloned,
      mirrorScene: mirrorCloned,
      scale: scaleValue,
      tankBottomY: bottomY,
      roadTexture: makeRoadTexture(),
      shoulderTextureL: makeShoulderTexture(),
      shoulderTextureR: makeShoulderTexture(),
      trackTexture: makeTireTrackTexture(),
      camKeys,
    };
  }, [gltf.scene]);

  // Dispose cloned materials + all canvas textures on unmount.
  useEffect(() => {
    return () => {
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      roadTexture.dispose();
      shoulderTextureL.dispose();
      shoulderTextureR.dispose();
      trackTexture.dispose();
    };
  }, [scene, roadTexture, shoulderTextureL, shoulderTextureR, trackTexture]);

  useFrame((state, delta) => {
    const target = progressRef.current ?? 0;
    // Framerate-independent scroll progress smoothing. Half-life ~70 ms
    // (rate 10) — enough to de-jitter raw scroll events without adding
    // noticeable lag between the user's wheel and the camera response.
    const dampP = 1 - Math.pow(0.5, delta * 10);
    smoothP.current += (target - smoothP.current) * dampP;
    const p = smoothP.current;

    const root = rootRef.current;
    const tank = tankRef.current;
    if (!root || !tank) return;

    const t = state.clock.getElapsedTime();

    // Phase envelopes — derived from the active style's drive allocation
    // so changing CAMERA_STYLE automatically updates tank dynamics too.
    const driveT        = smoothstep(DRIVE_START_T - 0.02, 1.00, p);
    const showcaseBlend = 1 - smoothstep(DRIVE_START_T - 0.05, DRIVE_START_T, p);

    // ── Camera: sample spline → apply inertia → lookAt (smoothed) ──────
    const evalOut = { pos: camPos.current, look: camLook.current };
    evalCamKey(camKeys, p, evalOut);

    // On first frame, snap the smoothed cam/look to the spline so we don't
    // see the rig "spring" from its default position into the scene.
    if (!camInit.current) {
      state.camera.position.copy(evalOut.pos);
      camLookSmooth.current.copy(evalOut.look);
      camInit.current = true;
    }

    // Framerate-independent exponential smoothing. The classic form
    // `delta * k` clamped to 1 is only approximate — at 30 fps the effective
    // response is double what it is at 60 fps. The canonical form is
    //   k = 1 − pow(halfLifeFraction, delta × rate)
    // which produces IDENTICAL step responses regardless of frame rate.
    // halfLifeFraction = 0.5 gives a half-life of 1/rate seconds (e.g.
    // rate = 7 → half-life 143 ms, still snappy but with visible mass).
    //
    // Position and look use the SAME rate — the previous split created a
    // visible "tank tilt then recentre" because the look target lagged
    // behind the body. Matched rates keep the composition rock-steady.
    const dampPos  = 1 - Math.pow(0.5, delta * CAMERA_STYLE.inertia);
    const dampLook = 1 - Math.pow(0.5, delta * CAMERA_STYLE.lookInertia);
    const cam = state.camera.position;
    cam.x += (evalOut.pos.x - cam.x) * dampPos;
    cam.y += (evalOut.pos.y - cam.y) * dampPos;
    cam.z += (evalOut.pos.z - cam.z) * dampPos;
    const lk = camLookSmooth.current;
    lk.x += (evalOut.look.x - lk.x) * dampLook;
    lk.y += (evalOut.look.y - lk.y) * dampLook;
    lk.z += (evalOut.look.z - lk.z) * dampLook;
    state.camera.lookAt(lk);

    // Camera roll — baseline operator breath + scroll-reactive jitter.
    // Applied as a quaternion multiply around the camera's LOCAL Z axis
    // (the view axis). Critically NOT via `camera.rotation.z = X` — that
    // path goes through the Euler decomposition, which hits XYZ gimbal
    // lock at azimuth = ±π/2 (V2 and every transition through it) and
    // drops rotation.x to 0, flipping the camera 180°.
    const roll =
      Math.sin(t * 0.6 + p * 4) * CAMERA_STYLE.rollAmount +
      Math.sin(p * 10)          * CAMERA_STYLE.rollJitter;
    if (Math.abs(roll) > 1e-6) {
      rollQuat.current.setFromAxisAngle(rollAxis.current, roll);
      state.camera.quaternion.multiply(rollQuat.current);
    }

    // Nonlinear FOV — slow buildup, late punch. pow(t, 1.8) keeps the
    // first 70 % of drive near baseline then lunges into the boost.
    const persp = state.camera as THREE.PerspectiveCamera;
    const fovCurve = Math.pow(Math.max(0, Math.min(1, driveT)), 1.8);
    const targetFov = CAMERA_STYLE.fovBase + CAMERA_STYLE.fovBoost * fovCurve;
    if (Math.abs(persp.fov - targetFov) > 0.02) {
      persp.fov = targetFov;
      persp.updateProjectionMatrix();
    }

    // ── Tank dynamics ───────────────────────────────────────────────────
    // Showcase phases (V1–V3): subtle "display turntable" breathing.
    // V4 aerial: breathing SUPPRESSED — from overhead any Y-rotation
    //   reads as the whole tank spinning, which the user flagged as
    //   visually distracting. `v4FreezeGate` ramps 0→1 across the V4
    //   range (0.88–0.95) so breathing fades out smoothly as the
    //   camera arrives at aerial and fades back in on exit.
    // Finale (drive) phase: peachweb-style HERO REVEAL — tank lifts
    //   off the ground + rotates slowly around Y like a showroom
    //   pedestal. No driving physics, no pitch dip, no bounce.
    const v4Enter = smoothstep(0.865, 0.895, p);
    const v4Exit  = smoothstep(0.940, 0.965, p);
    const v4Freeze = v4Enter - v4Exit;   // 1 during V4 hold, 0 elsewhere
    const showcaseMotion = 1 - v4Freeze;
    const showcaseY     = Math.sin(t * 0.6) * 0.010 * showcaseMotion;
    const showcasePitch = Math.sin(t * 0.4) * 0.004 * showcaseMotion;
    const showcaseYaw   = Math.sin(t * 0.3) * 0.006 * showcaseMotion;

    // Finale behaviour — STATIC HERO POSE (no rotation per user
    // request). Tank simply lifts + very gently breathes in pitch.
    //   • lift: eases to +0.45 units (~1.8 m real).
    //   • tilt breath: sub-degree low-freq pitch so the tank is not
    //            visibly frozen.
    //   • NO yaw / spin anywhere.
    // Tank hover 2 cm — the real wheels sit essentially AT the water
    // surface. Reflection's top (= reflected bottom of real tank =
    // tank underside) is then 4 cm below the water plane, which at
    // the finale camera angle translates to the reflection appearing
    // to originate directly from the waterline under the tank. Any
    // larger hover produced a visible "air gap" between tank and its
    // reflection that read as floating.
    const hoverLift   = driveT * 0;
    const hoverBreath = Math.sin(t * 0.9) * 0.003 * driveT;
    const tiltBreath  = Math.sin(t * 0.55) * 0.003 * driveT;

    // Constant lift above the mirror floor so the FULL underside of the
    // tank is visible and reflects cleanly. Without this the wheels sit
    // on the mirror and the reflection clips at the waterline.
    const groundClearance = 0

    tank.position.y =
      groundClearance
      + showcaseY * showcaseBlend
      + (hoverLift + hoverBreath) * (1 - showcaseBlend);
    tank.position.z = 0;
    tank.rotation.x =
      showcasePitch * showcaseBlend
      + tiltBreath * (1 - showcaseBlend);
    tank.rotation.y = showcaseYaw * showcaseBlend;   // no drive spin
    tank.rotation.z = 0;

    // ── Mirror clone sync ─────────────────────────────────────────────
    // The mirror copy lives in its own group with scale(1, -1, 1) so
    // it's always Y-flipped. We mirror the real tank's position by
    // reflecting through the floor plane (y = tankBottomY), so the
    // pair looks geometrically like a tank floating above its own
    // reflected image. Rotation in X and Z negate; Y (yaw) stays the
    // same because a Y-flip leaves the Y axis pointing in the same
    // direction after the scale inversion and a double negation of
    // its cross products.
    if (tankMirrorRef.current) {
      const floor = tankBottomY;
      const mir = tankMirrorRef.current;
      mir.position.x = -0.4;
      mir.position.z = -0.35;
      // Reflect Y: if real tank's top-of-hull is at tank.position.y,
      // the mirror group's position should be at (2 * floor - real_y)
      // so its flipped geometry lines up symmetrically.
      mir.position.y = 2.45 * floor - tank.position.y;
      mir.rotation.x = -tank.rotation.x;
      mir.rotation.y =  tank.rotation.y;
      mir.rotation.z = -tank.rotation.z;
      // Reveal only during the finale — fade in with driveT.
      mir.visible = driveT > 0.05;
      // Disable parent-level frustum culling too. Even with every child
      // mesh having frustumCulled = false, a cull on the group itself
      // can still cause Three.js to skip the whole subtree — and the
      // group's bounding box isn't recomputed after the scale(−1)
      // inversion.
      mir.frustumCulled = false;
    }

    root.position.y = 0;
    root.position.z = 0;
    // Re-centre root X — no more ground-vibration shake in the
    // hero-reveal phase (the tank is hovering, not driving).
    root.position.x += (0 - root.position.x) * Math.min(1, delta * 18);

    // ── Road infrastructure disabled for the hero-reveal finale ────────
    // All road / shoulder / tire-track meshes are kept in the scene
    // (they sit beneath the tank) but their opacities are held at 0
    // through the finale phase. The tank is suspended on a holographic
    // grid instead — see gridMatRef below.
    if (roadMatRef.current)      roadMatRef.current.opacity = 0;
    if (shoulderLMatRef.current) shoulderLMatRef.current.opacity = 0;
    if (shoulderRMatRef.current) shoulderRMatRef.current.opacity = 0;
    if (trackMatRef.current)     trackMatRef.current.opacity = 0;

    // Holographic grid — replaced by the liquid mirror during the
    // finale, so its driveT multiplier is force-zeroed while drive is
    // active. Previously it sat at y = tankBottomY + 0.01 (above the
    // water plane) and painted a cyan lattice over the top of the
    // reflection, occluding the reflected underside of the tank.
    if (gridMatRef.current) {
      gridMatRef.current.uniforms.uDrive.value = 0;
      gridMatRef.current.uniforms.uTime.value  = t;
    }

    // Mirror floor — kept always visible so MeshReflectorMaterial's
    // internal render target stays valid. During showcase views the
    // tank sits on the tarmac plane (roadMat), so the reflector is
    // covered visually; during the finale the road fades out and the
    // reflector becomes the dominant ground surface. Toggling
    // `visible` mid-scroll was causing the first finale frame to show
    // a stale / un-rendered reflection.
    if (mirrorRef.current) {
      mirrorRef.current.visible = true;
    }

    // ── LIQUID MIRROR — feed per-frame uniforms ────────────────────────
    // The fluid uniforms object is shared between the floor shader and
    // every onBeforeCompile-patched mirror-clone material, so a single
    // update here drives the whole liquid effect in lockstep.
    //
    // Mouse projection: the mousemove listener stores screen-NDC coords
    // in fluidStateRef. Each frame we unproject those to a world-space
    // ray and intersect it with the floor plane (y = tankBottomY). The
    // resulting world (x, z) goes into uFluidMouse so shader distance
    // calcs match the plane's own geometry units (metres). Without this
    // step the ripple centre would always fall at uv = (0.5, 0.5) of a
    // 120×120 plane — effectively miles off-screen.
    {
      const f = fluidStateRef.current;
      // Energy decay — τ ≈ 3.3 s so clicks persist long enough to read
      // the ring travel outward, and hover energy doesn't bleed off in a
      // few frames when the cursor stills.
      f.energy *= Math.exp(-delta * 0.3);
      // Ambient-hover floor — during the drive phase we hold a small
      // baseline energy so the cursor halo is always faintly visible
      // under the pointer, even when the user isn't moving the mouse.
      // The halo multiplies by uFluidEnergy in the fragment, so a tiny
      // floor guarantees a subtle "tail" follows the cursor forever.
      f.energy = Math.max(f.energy, driveT * 0.28);

      // Unproject screen NDC → world space via the scratch vector.
      const ndcX = f.x * 2 - 1;
      const ndcY = f.y * 2 - 1;
      rayV.current.set(ndcX, ndcY, 0.5).unproject(state.camera);
      rayDir.current
        .copy(rayV.current)
        .sub(state.camera.position)
        .normalize();
      // Intersect with the horizontal floor plane (y = tankBottomY).
      const dy = rayDir.current.y;
      if (Math.abs(dy) > 1e-4) {
        const tHit = (tankBottomY - state.camera.position.y) / dy;
        if (tHit > 0 && tHit < 400) {
          const wx = state.camera.position.x + rayDir.current.x * tHit;
          const wz = state.camera.position.z + rayDir.current.z * tHit;
          fluidUniforms.uFluidMouse.value.set(wx, wz);
        }
      }

      fluidUniforms.uFluidTime.value   = t;
      fluidUniforms.uFluidEnergy.value = f.energy;
      fluidUniforms.uFluidDrive.value  = driveT;
    }

    // Cinematic vignette — a camera-attached quad that darkens the
    // corners during the drive phase. Positioned 0.35 units in front
    // of the camera; quaternion synced so it always faces the lens.
    if (vignetteMeshRef.current && vignetteMatRef.current) {
      const dist = 0.35;
      state.camera.getWorldDirection(camFwd.current);
      vignetteMeshRef.current.position
        .copy(state.camera.position)
        .addScaledVector(camFwd.current, dist);
      vignetteMeshRef.current.quaternion.copy(state.camera.quaternion);
      // Vignette strength: mild during showcase (gives cinematic
      // framing), stronger during drive (film speed feel).
      const v = 0.22 + driveT * 0.55;
      vignetteMatRef.current.uniforms.uIntensity.value = v;
    }
  });

  return (
    <group ref={rootRef}>
      {/* Road plane — invisible during the 4 showcase views, fades in for drive. */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, tankBottomY - 0.01, 0]}
      >
        <planeGeometry args={[6, 60]} />
        <meshBasicMaterial
          ref={roadMatRef}
          map={roadTexture}
          transparent
          opacity={0}
          toneMapped={false}
        />
      </mesh>

      {/* Left shoulder strip — parallax speed cue. */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[-3.8, tankBottomY - 0.008, 0]}
      >
        <planeGeometry args={[1.6, 60]} />
        <meshBasicMaterial
          ref={shoulderLMatRef}
          map={shoulderTextureL}
          transparent
          opacity={0}
          toneMapped={false}
        />
      </mesh>
      {/* Right shoulder strip. */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[3.8, tankBottomY - 0.008, 0]}
      >
        <planeGeometry args={[1.6, 60]} />
        <meshBasicMaterial
          ref={shoulderRMatRef}
          map={shoulderTextureR}
          transparent
          opacity={0}
          toneMapped={false}
        />
      </mesh>

      {/* Tire tracks — held at opacity 0 during the hero-reveal
          finale; kept in the scene so they can be re-enabled without
          a re-mount if the drive concept returns. */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, tankBottomY + 0.004, 0]}
      >
        <planeGeometry args={[3.2, 60]} />
        <meshBasicMaterial
          ref={trackMatRef}
          map={trackTexture}
          transparent
          opacity={0}
          toneMapped={false}
        />
      </mesh>

      {/* ── MIRROR FLOOR (manual implementation) ─────────────────────
          drei's MeshReflectorMaterial kept rendering a reflection
          the user couldn't see — the real-time render-target pass
          was ambiguous at best. Replaced with a deterministic manual
          mirror:
            • a dark "pool" plane to ground the scene visually, and
            • a Y-flipped clone of the tank (see <group ref=
              {tankMirrorRef}> below) that is explicitly the tank's
              reflection on the ground.
          Far more reliable — no render-to-texture, no driver
          variance, no "did it render?" ambiguity. */}
      {/* ── LIQUID MIRROR FLOOR ───────────────────────────────────────
          ShaderMaterial with real vertex displacement + fragment
          caustics. Mouse movement feeds uFluidEnergy, which drives:
            • Vertex Z-offset (ripple waves radiating from cursor).
            • Ambient caustic lattice (slow drift).
            • Cursor-local bright spot (recent-disturbance halo).
          Plane is subdivided 192×192 so the ripples are smooth. */}
      <mesh
        ref={mirrorRef}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, tankBottomY + 0.002, 0]}
        renderOrder={-6}
        onClick={onFloorClick}
      >
        <planeGeometry args={[120, 120, 192, 192]} />
        <shaderMaterial
          ref={fluidFloorMatRef}
          transparent
          depthWrite={false}
          uniforms={{
            uFluidTime:       fluidUniforms.uFluidTime,
            uFluidMouse:      fluidUniforms.uFluidMouse,
            uFluidEnergy:     fluidUniforms.uFluidEnergy,
            uFluidDrive:      fluidUniforms.uFluidDrive,
            uFluidSplashTime: fluidUniforms.uFluidSplashTime,
          }}
          vertexShader={`
            uniform float uFluidTime;
            uniform vec2  uFluidMouse;  // world-space (X, Z) from raycast
            uniform float uFluidEnergy;
            uniform float uFluidDrive;
            uniform float uFluidSplashTime;
            varying vec2  vUv;
            varying float vRipple;
            varying float vMouseD;
            varying vec3  vWorld;       // exposed for fragment horizon calc
            void main() {
              vUv = uv;
              vec4 worldPos = modelMatrix * vec4( position, 1.0 );
              vWorld = worldPos.xyz;
              float d = distance( worldPos.xz, uFluidMouse );
              vMouseD = d;
              // Age of the current splash in seconds. Only vertices
              // whose distance d is less than age * c have been reached
              // by the wavefront — beyond that, env1/env2 collapse to 0.
              float age = max( uFluidTime - uFluidSplashTime, 0.0 );

              // Granular capillary ripples radiating from the cursor.
              // High spatial frequencies give many concentric rings;
              // amplitudes are ~3–4 cm so the rings are clearly visible
              // from the finale camera while still reading as liquid.
              float k1  = 5.5;                        // spatial freq (rad/m) — dense rings
              float c1  = 2.4;                        // wave speed (m/s)
              float front1 = max( age * c1 - d, 0.0 );
              float arrived1 = step( d, age * c1 );
              float env1 = arrived1
                         * exp( -d * 0.10 )           // very gentle radial falloff
                         * exp( -front1 * 0.12 );     // long trail so rings persist
              float wave = sin( d * k1 - age * c1 * k1 )
                         * env1
                         * uFluidEnergy
                         * uFluidDrive
                         * 0.22;

              // Second harmonic — finer ripples, faster wave speed.
              // Quarter-phase offset breaks up the pure-sine look.
              float k2 = 9.0;
              float c2 = 1.6;
              float front2 = max( age * c2 - d, 0.0 );
              float arrived2 = step( d, age * c2 );
              float env2 = arrived2
                         * exp( -d * 0.15 )
                         * exp( -front2 * 0.18 );
              float wave2 = sin( d * k2 - age * c2 * k2 + 1.57 )
                          * env2
                          * uFluidEnergy
                          * uFluidDrive
                          * 0.12;

              // Ambient directional breathing — two orthogonal low-freq
              // sine fields at sub-mm amplitude. Anisotropy (different
              // wavelengths + phase) breaks the rotational symmetry that
              // made the previous version read as CG, mimicking a light
              // breeze over the surface.
              float drift =
                  sin( worldPos.x * 0.18 + uFluidTime * 0.22 ) * 0.004
                + cos( worldPos.z * 0.13 - uFluidTime * 0.17 ) * 0.003;
              drift *= uFluidDrive;

              vec3 pos = position;
              pos.z += wave + wave2 + drift;
              vRipple = wave + wave2;
              gl_Position = projectionMatrix * modelViewMatrix * vec4( pos, 1.0 );
            }
          `}
          fragmentShader={`
            uniform float uFluidTime;
            uniform vec2  uFluidMouse;
            uniform float uFluidEnergy;
            uniform float uFluidDrive;
            varying vec2  vUv;
            varying float vRipple;
            varying float vMouseD;
            varying vec3  vWorld;
            void main() {
              // CLEAR WATER MODEL ─────────────────────────────────────
              // Read the plane as near-transparent glass rather than a
              // pool of paint. Base alpha is almost zero at the centre
              // (user sees straight through to the flipped-tank clone
              // below), and rises toward the outer edge of the plane
              // — that edge reads as the horizon line where water
              // meets sky. Classic infinity-pool composition.

              // Near-white milky water tint — pushes the base surface
              // toward a soft white film rather than a cool-blue glass.
              vec3 waterTint = vec3( 0.97, 0.98, 0.995 );

              // Specular sheen on wave crests — threshold matched to the
              // ~3–4 cm amplitudes so every ring catches a bright glint
              // against the milky base.
              float crest = smoothstep( 0.004, 0.04, abs( vRipple ) );

              // Cursor halo — brighter so the disturbance around the
              // cursor is unmistakable. Softer falloff so the glow
              // envelopes the leading rings.
              float halo = exp( -vMouseD * 0.38 )
                         * uFluidEnergy
                         * 0.95;

              // Compose: milky water tint + bright crest sheen +
              // near-white halo. No horizon band — the surface should
              // read as a continuous white liquid film, not a pool.
              vec3 col = waterTint
                       + vec3( crest * 1.60 )
                       + vec3( halo * 0.70, halo * 0.72, halo * 0.75 );

              // ALPHA — base 0.14 milky film; swirl disturbances push
              // alpha hard on crests + halo so rings stand out clearly.
              float a = 0.14
                      + crest * 0.95
                      + halo * 0.90;
              gl_FragColor = vec4( col, a * uFluidDrive );
            }
          `}
        />
      </mesh>

      {/* Flipped-clone mirror — the actual "reflection of the tank".
          The group carries scale(1, -1, 1), so its children render
          upside-down. We sync its position + rotation to mirror the
          real tank through the floor plane each frame in useFrame.
          Materials inside mirrorScene were already swapped to
          transparent at opacity 0.4.
          renderOrder -5 so it draws AFTER the dark pool (-6) but
          before the holographic grid (-4). */}
      <group
        ref={tankMirrorRef}
        scale={[1, -1, 1]}
        visible={false}
        renderOrder={-5}
      >
        <group scale={scale}>
          <primitive object={mirrorScene} />
        </group>
      </group>

      {/* Holographic grid pedestal — procedural shader. Cyan grid
          lines radiate from the origin with a concentric ring scan
          sweep animated by `uTime`, and the whole disc fades in
          with `uDrive`. Sits just below the tank's hovering position
          so it reads as a "podium" during the finale reveal. */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, tankBottomY + 0.01, 0]}
        renderOrder={-4}
      >
        <circleGeometry args={[12, 96]} />
        <shaderMaterial
          ref={gridMatRef}
          transparent
          depthWrite={false}
          uniforms={{
            uDrive: { value: 0 },
            uTime:  { value: 0 },
          }}
          vertexShader={`
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `}
          fragmentShader={`
            uniform float uDrive;
            uniform float uTime;
            varying vec2 vUv;
            void main() {
              // Centre at (0.5, 0.5), unit-scaled.
              vec2 p = (vUv - 0.5) * 2.0;
              float r = length(p);

              // Core grid lines — orthogonal + concentric rings.
              vec2 g = abs(fract(vUv * 24.0) - 0.5);
              float line = 1.0 - min(min(g.x, g.y) * 24.0, 1.0);
              float ringLine = abs(sin(r * 20.0));
              ringLine = smoothstep(0.92, 1.0, ringLine);

              // Scan sweep — a bright concentric ring travelling outward
              // that reads as a radar pulse.
              float sweepR  = fract(uTime * 0.18);
              float sweep   = exp(-pow((r - sweepR) * 4.0, 2.0));

              // Radial falloff — circle fades to transparent at edge.
              float fall = 1.0 - smoothstep(0.45, 1.0, r);

              // Compose.
              vec3 col = vec3(0.10, 0.60, 0.95) * line * 0.65
                       + vec3(0.15, 0.75, 1.00) * ringLine * 0.45
                       + vec3(0.25, 0.90, 1.00) * sweep * 0.55;
              // Alpha kept very subtle — the grid is a whisper over
              // the mirror, not a competing surface.
              float a = (line * 0.35 + ringLine * 0.20 + sweep * 0.40) * fall;

              gl_FragColor = vec4(col, a * uDrive * 0.14);
            }
          `}
        />
      </mesh>

      <group ref={tankRef}>
        {/* Scale applied on this wrapper, not on cloned.scale, so fiber can't reset it. */}
        <group scale={scale}>
          <primitive object={scene} />
        </group>
      </group>

      {/* Ambient fill lights */}
      <pointLight position={[5, 4, 5]} intensity={0.6} color="#7dd3fc" />
      <pointLight position={[-4, 2, -4]} intensity={0.35} color="#f59e0b" />
      {/* Reflection-illumination rig — the flipped clone below water
          shows the tank's UNDERSIDE, which is in shadow from the main
          key light (key shines from above). Without dedicated lighting
          the reflected tracks + wheel undersides read as a dark muddy
          smear. Two point lights illuminate:
            (a) a light at the real-tank undercarriage level so the
                real hull bottom has detail.
            (b) a light BELOW the water plane aimed at the flipped
                clone so the mirrored image has matching key lighting
                — this is what makes reflected wheels + track belts
                clearly legible. */}
      <pointLight
        position={[0, tankBottomY + 0.05, 0.3]}
        intensity={1.6}
        color="#ffe0b8"
        distance={7}
        decay={1.4}
      />
      <pointLight
        position={[0, tankBottomY - 0.35, 0]}
        intensity={0.21}
        color="#ffffff"
        distance={1.5}
        decay={1.2}
      />

      {/* Cinematic vignette — camera-attached quad. Radial alpha
          darkens the corners; strength ramps with driveT so the
          drive phase feels like a film reel while the showcase
          views get only a mild framing. */}
      <mesh ref={vignetteMeshRef} renderOrder={10000} frustumCulled={false}>
        <planeGeometry args={[1.2, 0.75]} />
        <shaderMaterial
          ref={vignetteMatRef}
          transparent
          depthTest={false}
          depthWrite={false}
          uniforms={{ uIntensity: { value: 0.22 } }}
          vertexShader={`
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `}
          fragmentShader={`
            uniform float uIntensity;
            varying vec2 vUv;
            void main() {
              vec2 d = vUv - vec2(0.5);
              // Elongate horizontally so widescreen corners darken more.
              d.x *= 1.15;
              float r = length(d) * 1.7;
              float v = smoothstep(0.35, 1.0, r);
              gl_FragColor = vec4(0.0, 0.0, 0.0, v * uIntensity);
            }
          `}
        />
      </mesh>
    </group>
  );
};

export default ShowcaseTank;
