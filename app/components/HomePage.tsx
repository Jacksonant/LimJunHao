'use client';

import React from "react";
import Cursor from "./Cursor";
import ScrollContainer from "./ScrollContainer";
import { LoadingProvider } from "../contexts/LoadingContext";

/**
 * The interactive (client-side) part of the home page: custom cursor
 * and the 3D scroll experience.
 *
 * Removed from the old page.tsx: a "Leave site?" beforeunload trap that
 * reopened the site in a new tab, and a hidden image whose alt text read
 * "Click to get Bitcoin" (plus unused Rick Roll video code). Search engines
 * treat surprise pop-ups and hidden text as abusive/spam signals.
 */
const HomeExperience: React.FC = () => {
  return (
    <div className="App">
      <Cursor />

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
