'use client';

import React, { useEffect, useRef } from "react";
import dynamic from 'next/dynamic';
import { useScrollInteractions } from "../hooks/useScrollInteractions";
import NorthKorea from "./NorthKorea";
import SinSection from "./SinSection";
import IntroTransition from "./IntroTransition";
import SiteNav from "./SiteNav";
import WorkSection from "./WorkSection";

const MySection = dynamic(() => import('./MySection'), { ssr: false });
const ScrollTankCanvas = dynamic(() => import('./ScrollTankCanvas'), { ssr: false });
const LuxHUD = dynamic(() => import('./LuxHUD'), { ssr: false });

const ScrollContainer: React.FC = () => {
  const { scrollProgress } = useScrollInteractions();
  const luxStageRef = useRef<HTMLDivElement>(null);

  // A direct link to a section (limjunhao.com/#work) is resolved by the
  // browser before the client-only 3D sections above it have mounted, so
  // the page would land short of the section. Re-align while the layout
  // settles, and stop as soon as the visitor scrolls on their own.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    let active = true;
    const align = () => {
      if (!active) return;
      document.getElementById(id)?.scrollIntoView({ behavior: "instant", block: "start" });
    };
    const observer = new ResizeObserver(align);
    const stop = () => {
      active = false;
      observer.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
    const timer = window.setTimeout(stop, 5000);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", stop);
    observer.observe(document.body);
    align();
    return stop;
  }, []);

  return (
    <div className="scroll-container">
      {/* Progress Bar */}
      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: `${scrollProgress * 100}%`,
          height: "3px",
          background: "linear-gradient(90deg, #7dd3fc, #f59e0b)",
          zIndex: 1000,
          transition: "width 0.1s ease",
        }}
      />

      <SiteNav />

      {/* Hero Section — preserved, not themed */}
      <div id="hero-section">
        <NorthKorea />
      </div>

      {/* Dark → bright dissolve + greeting. Bridges the hero tank-game
          mood into the bright gallery theme of the lux-stage below. */}
      <IntroTransition />

      {/* Lux stage — pinned 3D tank + glass sections overlaid on top */}
      <div
        ref={luxStageRef}
        id="showcase"
        className="lux-stage-bg"
        style={{ position: 'relative', zIndex: 0 }}
      >
        <ScrollTankCanvas stageRef={luxStageRef} />

        <div
          style={{
            position: 'relative',
            zIndex: 2,
            marginTop: '-100vh',
            pointerEvents: 'none',
          }}
        >
          <div id="sin-section" style={{ pointerEvents: 'none' }}>
            <SinSection />
          </div>
          <div id="my-section" style={{ pointerEvents: 'none' }}>
            <MySection />
          </div>
        </div>
      </div>

      {/* Closing section: projects, contact, footer (normal flow, solid background) */}
      <WorkSection />

      {/* Cinema HUD — phase indicator, per-view spec cards w/ parallax,
          clickable phase segments, corner framing. Position: fixed with
          opacity gated by lux-stage visibility (avoids the two-sticky-
          siblings overlap problem). Pointer-events gated so only the
          phase segments remain interactive. */}
      <LuxHUD stageRef={luxStageRef} />
    </div>
  );
};

export default ScrollContainer;
