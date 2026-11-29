import { FAQ, PERSON, PROJECTS, SITE, SITE_URL, TECH } from '../lib/site';

// /llms.txt — a plain-text summary for AI assistants (llmstxt.org format).
export const dynamic = 'force-static';

export function GET() {
  const body = [
    `# ${SITE.name}`,
    '',
    `> ${PERSON.summary}`,
    '',
    `${PERSON.name} — ${PERSON.tagline}. Website: ${SITE_URL}`,
    '',
    '## Pages',
    '',
    `- [Home](${SITE_URL}/): interactive 3D portfolio with a playable multiplayer tank battle`,
    `- [About ${PERSON.name}](${SITE_URL}/about): profile, projects, tech and FAQ`,
    '',
    '## Projects',
    '',
    ...PROJECTS.map((p) => `- ${p.name}: ${p.description} (${p.tech.join(', ')})`),
    '',
    '## Tech',
    '',
    TECH.join(', '),
    '',
    '## FAQ',
    '',
    ...FAQ.flatMap((f) => [`### ${f.q}`, '', f.a, '']),
    '## Profiles',
    '',
    ...PERSON.sameAs.map((u) => `- ${u}`),
    '',
  ].join('\n');

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
