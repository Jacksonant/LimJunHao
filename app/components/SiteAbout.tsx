import Link from 'next/link';
import { PERSON, PROJECTS, TECH } from '../lib/site';

/**
 * Server-rendered "About" block at the end of the home page.
 *
 * The rest of the page is a client-side 3D scroll experience, so without
 * this the HTML that search engines and AI crawlers read had ~200
 * characters of text. This is real, visible content (no hidden text).
 */
export default function SiteAbout() {
  return (
    <footer
      id="about"
      style={{
        position: 'relative',
        zIndex: 5,
        background: '#0b0b10',
        color: 'rgba(255,255,255,0.86)',
        padding: 'clamp(48px, 8vw, 96px) 16px',
        fontFamily:
          'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        lineHeight: 1.6,
      }}
    >
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        <h2 style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', margin: '0 0 8px', color: '#fff' }}>
          About {PERSON.name}
        </h2>
        <p style={{ margin: '0 0 24px', color: 'rgba(255,255,255,0.6)' }}>{PERSON.tagline}</p>
        <p style={{ margin: '0 0 32px' }}>{PERSON.summary}</p>

        <h3 style={{ fontSize: '1.05rem', margin: '0 0 12px', color: '#fff' }}>Projects on this site</h3>
        <ul style={{ margin: '0 0 32px', paddingLeft: 18 }}>
          {PROJECTS.map((p) => (
            <li key={p.name} style={{ marginBottom: 10 }}>
              <strong style={{ color: '#fff' }}>{p.name}.</strong> {p.description}
            </li>
          ))}
        </ul>

        <h3 style={{ fontSize: '1.05rem', margin: '0 0 12px', color: '#fff' }}>Tech</h3>
        <p style={{ margin: '0 0 32px' }}>{TECH.join(' · ')}</p>

        <nav aria-label="More about Lim Jun Hao" style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
          <Link href="/about" style={{ color: '#9ecbff' }}>
            Full profile
          </Link>
          {PERSON.sameAs.map((url) => (
            <a key={url} href={url} rel="me noopener" target="_blank" style={{ color: '#9ecbff' }}>
              GitHub
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
