'use client';

import React from 'react';
import Link from 'next/link';
import { PERSON, PROJECTS, TECH } from '../lib/site';
import './site-shell.css';

type Project = (typeof PROJECTS)[number];

/** The one call-to-action per project, keyed by project name prefix. */
function ProjectAction({ name }: { name: string }) {
  if (name.startsWith('Tank Battle')) return <Link className="shell-btn" href="/#hero">Play it</Link>;
  if (name.startsWith('3D tank')) return <Link className="shell-btn" href="/#showcase">See it</Link>;
  if (name.startsWith('AI chatbot')) {
    return (
      <button type="button" className="shell-btn" onClick={() => window.dispatchEvent(new Event('open-chatbot'))}>
        Open the chat
      </button>
    );
  }
  if (name.startsWith('OCR')) return <Link className="shell-btn" href="/ocr">Open the tool</Link>;
  return null;
}

export function ProjectCard({ p }: { p: Project }) {
  return (
    <section className="work-card">
      <h3>{p.name}</h3>
      <p>{p.description}</p>
      <p className="work-tech">{p.tech.join(' · ')}</p>
      <ProjectAction name={p.name} />
    </section>
  );
}

/** Buttons for every contact detail that is set in site.ts (GitHub always). */
export function ContactButtons() {
  const github = PERSON.sameAs.find((u) => u.includes('github.com'));
  return (
    <div className="shell-actions">
      {PERSON.email && <a className="shell-btn" href={`mailto:${PERSON.email}`}>Email</a>}
      {PERSON.linkedin && (
        <a className="shell-btn" href={PERSON.linkedin} target="_blank" rel="me noopener">LinkedIn</a>
      )}
      {PERSON.cv && <a className="shell-btn" href={PERSON.cv} target="_blank" rel="noopener">CV</a>}
      {github && <a className="shell-btn" href={github} target="_blank" rel="me noopener">GitHub</a>}
    </div>
  );
}

const WorkSection: React.FC = () => (
  <section id="work" className="work-section">
    <div className="work-inner">
      <h2>Work</h2>
      <p className="work-lead">{PERSON.summary}</p>
      <div className="work-grid">
        {PROJECTS.map((p) => (
          <ProjectCard key={p.name} p={p} />
        ))}
      </div>
      <p className="work-tech-line">{TECH.join(' · ')}</p>
      <div id="contact" className="work-contact">
        <h2>Contact</h2>
        <ContactButtons />
      </div>
      <footer className="work-footer">
        <span>© {new Date().getFullYear()} {PERSON.name}</span>
        <Link href="/about">About</Link>
      </footer>
    </div>
  </section>
);

export default WorkSection;
