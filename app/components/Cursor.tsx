'use client';

import React, { useEffect, useRef, useState } from 'react';

// Touch-only devices have no pointer to draw: no custom cursor there.
const TOUCH_ONLY = '(hover: none) and (pointer: coarse)';

const Cursor: React.FC = () => {
  const cursorRef = useRef<HTMLDivElement>(null);
  const cursorFollowerRef = useRef<HTMLDivElement>(null);
  const [enabled, setEnabled] = useState(false);

  // Decide after mount (and when the device kind changes) whether to show it.
  useEffect(() => {
    const mq = window.matchMedia(TOUCH_ONLY);
    const update = () => setEnabled(!mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const cursor = cursorRef.current;
    const cursorFollower = cursorFollowerRef.current;
    if (!cursor || !cursorFollower) return;

    // The native cursor is only hidden while the custom one is mounted.
    document.body.classList.add('has-custom-cursor');

    let mouseX = 0;
    let mouseY = 0;
    let followerX = 0;
    let followerY = 0;
    let seen = false;
    let rafId = 0;

    const show = (on: boolean) => {
      const v = on ? '1' : '0';
      cursor.style.opacity = v;
      cursorFollower.style.opacity = v;
    };

    const onMouseMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      if (!seen) {
        // First real move: start the ring on the pointer instead of 0,0.
        seen = true;
        followerX = mouseX;
        followerY = mouseY;
        show(true);
      }
    };
    const onLeave = () => show(false);
    const onEnter = () => {
      if (seen) show(true);
    };

    const animate = () => {
      followerX += (mouseX - followerX) * 0.15;
      followerY += (mouseY - followerY) * 0.15;
      cursor.style.transform = `translate3d(${mouseX}px, ${mouseY}px, 0)`;
      cursorFollower.style.transform = `translate3d(${followerX}px, ${followerY}px, 0)`;
      rafId = requestAnimationFrame(animate);
    };

    document.addEventListener('mousemove', onMouseMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', onLeave);
    document.documentElement.addEventListener('mouseenter', onEnter);
    rafId = requestAnimationFrame(animate);

    return () => {
      document.body.classList.remove('has-custom-cursor');
      document.removeEventListener('mousemove', onMouseMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      document.documentElement.removeEventListener('mouseenter', onEnter);
      cancelAnimationFrame(rafId);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      <div ref={cursorRef} className="cursor" aria-hidden="true"></div>
      <div
        ref={cursorFollowerRef}
        className="cursor-follower"
        aria-hidden="true"
      ></div>
    </>
  );
};

export default Cursor;
