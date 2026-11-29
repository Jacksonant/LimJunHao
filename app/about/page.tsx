import type { Metadata } from 'next';
import Link from 'next/link';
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

const card: React.CSSProperties = {
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 12,
  padding: '16px 18px',
  background: 'rgba(255,255,255,0.03)',
};

export default function AboutPage() {
  return (
    <main
      style={{
        minHeight: '100vh',
        background: '#0b0b10',
        color: 'rgba(255,255,255,0.86)',
        fontFamily:
          'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        lineHeight: 1.65,
        padding: 'clamp(40px, 8vw, 96px) 16px',
        // The site hides the native cursor (home draws a custom one);
        // this page has no custom cursor, so bring the normal one back.
        cursor: 'auto',
      }}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <article style={{ maxWidth: 760, margin: '0 auto' }}>
        <p style={{ margin: '0 0 8px' }}>
          <Link href="/" style={{ color: '#9ecbff' }}>
            ← limjunhao.com
          </Link>
        </p>
        <h1 style={{ fontSize: 'clamp(2rem, 5vw, 2.8rem)', margin: '0 0 4px', color: '#fff' }}>
          {PERSON.name}
        </h1>
        <p style={{ margin: '0 0 28px', color: 'rgba(255,255,255,0.6)' }}>{PERSON.tagline}</p>
        <p style={{ fontSize: '1.08rem', margin: '0 0 40px' }}>{PERSON.summary}</p>

        <h2 style={{ fontSize: '1.3rem', color: '#fff', margin: '0 0 14px' }}>Projects</h2>
        <div style={{ display: 'grid', gap: 12, margin: '0 0 40px' }}>
          {PROJECTS.map((p) => (
            <section key={p.name} style={card}>
              <h3 style={{ margin: '0 0 6px', fontSize: '1.05rem', color: '#fff' }}>{p.name}</h3>
              <p style={{ margin: '0 0 8px' }}>{p.description}</p>
              <p style={{ margin: 0, fontSize: '0.85rem', color: 'rgba(255,255,255,0.55)' }}>
                {p.tech.join(' · ')}
              </p>
            </section>
          ))}
        </div>

        <h2 style={{ fontSize: '1.3rem', color: '#fff', margin: '0 0 14px' }}>Tech</h2>
        <p style={{ margin: '0 0 40px' }}>{TECH.join(' · ')}</p>

        <h2 style={{ fontSize: '1.3rem', color: '#fff', margin: '0 0 14px' }}>Questions</h2>
        <dl style={{ margin: '0 0 40px' }}>
          {FAQ.map((f) => (
            <div key={f.q} style={{ marginBottom: 18 }}>
              <dt style={{ fontWeight: 600, color: '#fff' }}>{f.q}</dt>
              <dd style={{ margin: '4px 0 0' }}>{f.a}</dd>
            </div>
          ))}
        </dl>

        <h2 style={{ fontSize: '1.3rem', color: '#fff', margin: '0 0 14px' }}>Links</h2>
        <ul style={{ paddingLeft: 18, margin: 0 }}>
          <li>
            <Link href="/" style={{ color: '#9ecbff' }}>
              Play the tank battle and see the 3D showcase
            </Link>
          </li>
          {PERSON.sameAs.map((url) => (
            <li key={url}>
              <a href={url} rel="me noopener" target="_blank" style={{ color: '#9ecbff' }}>
                GitHub — {url.replace('https://', '')}
              </a>
            </li>
          ))}
        </ul>
      </article>
    </main>
  );
}
