'use client';

import React, { useEffect, useRef } from "react";
import dynamic from 'next/dynamic';
import { useScrollInteractions } from "../hooks/useScrollInteractions";
import NorthKorea from "./NorthKorea";
import SinSection from "./SinSection";
import IntroTransition from "./IntroTransition";

const MySection = dynamic(() => import('./MySection'), { ssr: false });
const ScrollTankCanvas = dynamic(() => import('./ScrollTankCanvas'), { ssr: false });
const LuxHUD = dynamic(() => import('./LuxHUD'), { ssr: false });

const ScrollContainer: React.FC = () => {
  const { registerSection, scrollProgress } = useScrollInteractions();
  const heroRef = useRef<HTMLDivElement>(null);
  const sinRef = useRef<HTMLDivElement>(null);
  const myRef = useRef<HTMLDivElement>(null);
  const luxStageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (heroRef.current) registerSection("hero", heroRef.current);
    if (sinRef.current) registerSection("sin", sinRef.current);
    if (myRef.current) registerSection("my", myRef.current);
  }, [registerSection]);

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

      {/* Section Navigation (hidden on phones; it would sit over the content) */}
      <nav
        className="section-nav"
        style={{
          position: "fixed",
          right: "2rem",
          top: "50%",
          transform: "translateY(-50%)",
          zIndex: 100,
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        {["Tank", "Analysis", "About"].map((name, index) => {
          const refs = [heroRef, sinRef, myRef];
          const active = scrollProgress > index * 0.5;
          return (
            <div
              key={name}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                cursor: "pointer",
              }}
              onClick={() => {
                refs[index].current?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              <div
                style={{
                  width: active ? "40px" : "20px",
                  height: "2px",
                  background: active ? "#0369a1" : "rgba(15, 23, 42, 0.35)",
                  borderRadius: "2px",
                  transition: "all 0.3s ease",
                  boxShadow: active ? "0 0 12px rgba(3, 105, 161, 0.45)" : "none",
                }}
              />
              <span
                style={{
                  color: active ? "#0369a1" : "rgba(15, 23, 42, 0.65)",
                  fontSize: "0.7rem",
                  fontWeight: "500",
                  letterSpacing: "0.2em",
                  textTransform: "uppercase",
                  opacity: active ? 1 : 0,
                  transition: "all 0.3s ease",
                  whiteSpace: "nowrap",
                }}
              >
                {name}
              </span>
            </div>
          );
        })}
      </nav>

      {/* Hero Section — preserved, not themed */}
      <div ref={heroRef} id="hero-section">
        <NorthKorea />
      </div>

      {/* Dark → bright dissolve + greeting. Bridges the hero tank-game
          mood into the bright gallery theme of the lux-stage below. */}
      <IntroTransition />

      {/* Lux stage — pinned 3D tank + glass sections overlaid on top */}
      <div
        ref={luxStageRef}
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
          <div ref={sinRef} id="sin-section" style={{ pointerEvents: 'none' }}>
            <SinSection />
          </div>
          <div ref={myRef} id="my-section" style={{ pointerEvents: 'none' }}>
            <MySection />
          </div>
        </div>
      </div>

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
