import type { Metadata } from 'next';
import HomePage from './components/HomePage';
import SiteAbout from './components/SiteAbout';
import { PERSON } from './lib/site';

export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

// Matches the visible intro ("Hi, I am Lim Jun Hao — Software Engineer ·
// 3D Experiences"), which is animated letter by letter and so isn't a
// readable heading in the HTML. Visually hidden, read by screen readers
// and crawlers.
const visuallyHidden: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

export default function Page() {
  return (
    <>
      <h1 style={visuallyHidden}>
        {PERSON.name} — {PERSON.tagline}
      </h1>
      <HomePage />
      <SiteAbout />
    </>
  );
}
