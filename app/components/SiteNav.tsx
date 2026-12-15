'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PERSON } from '../lib/site';
import './site-shell.css';

const GITHUB = PERSON.sameAs.find((u) => u.includes('github.com')) ?? PERSON.sameAs[0];

/** Floating top menu shown on every page; hidden by CSS while a match or the lobby is open. */
const SiteNav: React.FC = () => {
  const pathname = usePathname();
  const onHome = pathname === '/';
  const onAbout = pathname === '/about';

  return (
    <nav className="site-nav" aria-label="Main">
      <Link
        href="/"
        className="site-nav-name"
        onClick={(e) => {
          if (onHome) {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
      >
        {PERSON.name}
      </Link>
      <Link href="/#hero">Play</Link>
      <Link href="/#showcase" className="site-nav-wide">Showcase</Link>
      <Link href="/#work">Work</Link>
      <Link href="/about" aria-current={onAbout ? 'page' : undefined}>About</Link>
      {GITHUB && (
        <a href={GITHUB} target="_blank" rel="me noopener" className="site-nav-wide">GitHub</a>
      )}
      <Link href="/#contact">Contact</Link>
    </nav>
  );
};

export default SiteNav;
