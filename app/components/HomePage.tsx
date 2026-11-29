'use client';

import React from "react";
import Cursor from "./Cursor";
import ScrollContainer from "./ScrollContainer";
import { useScrollInteractions } from "../hooks/useScrollInteractions";
import { LoadingProvider } from "../contexts/LoadingContext";

/**
 * The interactive (client-side) part of the home page: custom cursor,
 * scroll progress bar and the 3D scroll experience.
 *
 * Removed from the old page.tsx: a "Leave site?" beforeunload trap that
 * reopened the site in a new tab, and a hidden image whose alt text read
 * "Click to get Bitcoin" (plus unused Rick Roll video code). Search engines
 * treat surprise pop-ups and hidden text as abusive/spam signals.
 */
const HomeExperience: React.FC = () => {
  const { scrollProgress } = useScrollInteractions();

  return (
    <div className="App">
      <Cursor />

      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: `${scrollProgress * 100}%`,
          height: "4px",
          background:
            "linear-gradient(90deg, #6366f1, #8b5cf6, #06b6d4, #10b981, #f59e0b)",
          zIndex: 1000,
          transition: "width 0.1s ease",
        }}
      />

      <ScrollContainer />
    </div>
  );
};

export default function HomePage() {
  return (
    <LoadingProvider>
      <HomeExperience />
    </LoadingProvider>
  );
}
