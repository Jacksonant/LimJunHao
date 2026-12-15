/**
 * Single source of truth for who/what this site is about. Used by the
 * page metadata, JSON-LD structured data, the crawlable About content,
 * /about, robots/sitemap and llms.txt — keep facts here accurate.
 */

export const SITE_URL = 'https://limjunhao.com';

export const PERSON = {
  name: 'Lim Jun Hao',
  jobTitle: 'Software Engineer',
  tagline: 'Software Engineer · 3D Web Experiences',
  summary:
    'Lim Jun Hao is a software engineer who builds interactive 3D web experiences: real-time multiplayer games, scroll-driven 3D storytelling and AI-powered tools that run in the browser.',
  // Public profiles that are definitely his (the site's own source lives here).
  sameAs: ['https://github.com/Jacksonant'],
  // Optional contact details. Leave undefined until real values exist:
  // filling any of these in makes the matching button appear in the
  // Contact block on the home page and /about (nothing else to change).
  email: undefined as string | undefined,
  linkedin: undefined as string | undefined,
  cv: undefined as string | undefined,
};

export const SITE = {
  name: 'Lim Jun Hao',
  title: 'Lim Jun Hao — Software Engineer · 3D Web Experiences',
  description:
    'Portfolio of Lim Jun Hao, a software engineer building interactive 3D web experiences — including a real-time multiplayer tank battle you can play in your browser, a scroll-driven 3D tank showcase and AI tools.',
  keywords: [
    'Lim Jun Hao',
    'Lim Jun Hao software engineer',
    'Lim Jun Hao portfolio',
    'software engineer portfolio',
    '3D web developer',
    'Three.js developer',
    'React Three Fiber',
    'Next.js developer',
    'WebRTC multiplayer game',
    'browser tank game',
  ],
} as const;

export const PROJECTS = [
  {
    name: 'Tank Battle — real-time multiplayer',
    description:
      'A browser tank game where players team up against a server-controlled boss or fight each other in deathmatch. Players connect directly to each other over WebRTC for low-latency movement, with Supabase Realtime as the fallback and a Python (FastAPI) game server running the boss.',
    tech: ['React Three Fiber', 'Three.js', 'WebRTC', 'Supabase Realtime', 'FastAPI'],
    url: `${SITE_URL}/#hero`,
  },
  {
    name: '3D tank showcase',
    description:
      'A scroll-driven 3D presentation of a main battle tank, with animated camera moves and a caption for each view.',
    tech: ['Three.js', 'React Three Fiber'],
    url: `${SITE_URL}/#showcase`,
  },
  {
    name: 'AI chatbot',
    description:
      'An on-site assistant with conversation memory, tool use and retrieval over a knowledge base, backed by the OpenAI API.',
    tech: ['OpenAI API', 'RAG', 'FastAPI'],
    url: SITE_URL,
  },
  {
    name: 'OCR pipeline',
    description:
      'A document OCR tool that extracts text and tables from images using PaddleOCR.',
    tech: ['PaddleOCR', 'Python'],
    url: `${SITE_URL}/ocr`,
  },
] as const;

export const TECH = [
  'TypeScript',
  'React',
  'Next.js',
  'Three.js',
  'React Three Fiber',
  'GSAP',
  'Framer Motion',
  'Tailwind CSS',
  'WebRTC',
  'Supabase',
  'Python',
  'FastAPI',
] as const;

export const FAQ = [
  {
    q: 'Who is Lim Jun Hao?',
    a: PERSON.summary,
  },
  {
    q: 'What does Lim Jun Hao build?',
    a: 'Interactive 3D experiences for the web, such as a real-time multiplayer tank battle playable in the browser, a scroll-driven 3D tank showcase, an AI chatbot and an OCR pipeline.',
  },
  {
    q: 'Which technologies does Lim Jun Hao use?',
    a: `${TECH.slice(0, -1).join(', ')} and ${TECH[TECH.length - 1]}.`,
  },
  {
    q: "Where can I see Lim Jun Hao's work?",
    a: `On his website ${SITE_URL}, where the tank battle can be played directly, and on GitHub at github.com/Jacksonant.`,
  },
] as const;

/** JSON-LD graph: the person, the website and the home profile page. */
export function siteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Person',
        '@id': `${SITE_URL}/#person`,
        name: PERSON.name,
        jobTitle: PERSON.jobTitle,
        description: PERSON.summary,
        url: SITE_URL,
        image: `${SITE_URL}/opengraph-image`,
        sameAs: PERSON.sameAs,
        knowsAbout: TECH,
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE.name,
        description: SITE.description,
        inLanguage: 'en',
        author: { '@id': `${SITE_URL}/#person` },
        publisher: { '@id': `${SITE_URL}/#person` },
      },
    ],
  };
}
