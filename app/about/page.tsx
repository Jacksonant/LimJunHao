import type { Metadata } from 'next';
import Link from 'next/link';
import SiteNav from '../components/SiteNav';
import { ContactButtons, ProjectCard } from '../components/WorkSection';
import { FAQ, PERSON, PROJECTS, SITE_URL, TECH } from '../lib/site';

export const metadata: Metadata = {
  title: { absolute: `About ${PERSON.name} — ${PERSON.tagline}` },
  description: PERSON.summary,
  alternates: { canonical: '/about' },
  openGraph: {
    type: 'profile',
    url: `${SITE_URL}/about`,
    title: `About ${PERSON.name} — ${PERSON.tagline}`,
    description: PERSON.summary,
    // Setting openGraph here replaces the parent's, so re-add the image.
    images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: `${PERSON.name} — ${PERSON.tagline}` }],
  },
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'ProfilePage',
      '@id': `${SITE_URL}/about#page`,
      url: `${SITE_URL}/about`,
      name: `About ${PERSON.name}`,
      mainEntity: { '@id': `${SITE_URL}/#person` },
      isPartOf: { '@id': `${SITE_URL}/#website` },
    },
    {
      '@type': 'FAQPage',
      '@id': `${SITE_URL}/about#faq`,
      mainEntity: FAQ.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
    {
      '@type': 'ItemList',
      '@id': `${SITE_URL}/about#projects`,
      name: `Projects by ${PERSON.name}`,
      itemListElement: PROJECTS.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        item: {
          '@type': 'CreativeWork',
          name: p.name,
          description: p.description,
          url: p.url,
          author: { '@id': `${SITE_URL}/#person` },
          keywords: p.tech.join(', '),
        },
      })),
    },
  ],
};

const h2: React.CSSProperties = { fontSize: 24, lineHeight: 1.25, margin: '0 0 14px' };

export default function AboutPage() {
  return (
    <main
      style={{
        minHeight: '100vh',
        background: 'var(--lux-bg-0, #f2f4f8)',
        color: 'var(--lux-ink-primary, #0f172a)',
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        fontSize: 16,
        lineHeight: 1.65,
        padding: '96px 16px 120px',
        // The site hides the native cursor (home draws a custom one);
        // this page has no custom cursor, so bring the normal one back.
        cursor: 'auto',
      }}
    >
      <SiteNav />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <article style={{ maxWidth: 760, margin: '0 auto' }}>
        <h1 style={{ fontSize: 'clamp(2rem, 5vw, 2.8rem)', lineHeight: 1.15, margin: '0 0 4px' }}>
          {PERSON.name}
        </h1>
        <p style={{ margin: '0 0 28px', color: 'var(--lux-ink-muted)' }}>{PERSON.tagline}</p>
        <p style={{ fontSize: 17, margin: '0 0 40px' }}>{PERSON.summary}</p>

        <h2 style={h2}>Projects</h2>
        <div className="work-grid" style={{ gridTemplateColumns: '1fr' }}>
          {PROJECTS.map((p) => (
            <ProjectCard key={p.name} p={p} />
          ))}
        </div>

        <h2 style={h2}>Tech</h2>
        <p style={{ margin: '0 0 40px' }}>{TECH.join(' · ')}</p>

        <h2 style={h2}>Questions</h2>
        <dl style={{ margin: '0 0 40px' }}>
          {FAQ.map((f) => (
            <div key={f.q} style={{ marginBottom: 18 }}>
              <dt style={{ fontWeight: 600 }}>{f.q}</dt>
              <dd style={{ margin: '4px 0 0' }}>{f.a}</dd>
            </div>
          ))}
        </dl>

        <h2 style={h2}>Links</h2>
        <div className="shell-actions">
          <Link className="shell-btn" href="/">Play the tank battle and see the 3D showcase</Link>
        </div>
        <div style={{ height: 12 }} />
        <ContactButtons />
      </article>
    </main>
  );
}
