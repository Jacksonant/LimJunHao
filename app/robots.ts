import type { MetadataRoute } from 'next';
import { SITE_URL } from './lib/site';

// Everyone may crawl the site, including AI assistants' crawlers, so the
// site can show up in Google, Bing and AI answers (ChatGPT, Claude,
// Perplexity, Gemini). Only the API routes are off limits.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: ['/api/'] },
      {
        userAgent: [
          'GPTBot',
          'OAI-SearchBot',
          'ChatGPT-User',
          'ClaudeBot',
          'Claude-SearchBot',
          'Claude-User',
          'PerplexityBot',
          'Perplexity-User',
          'Google-Extended',
          'Applebot-Extended',
          'Bingbot',
        ],
        allow: '/',
        disallow: ['/api/'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
