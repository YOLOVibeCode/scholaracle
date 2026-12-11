import type { MetadataRoute } from 'next';
import { PRICING_PAGE_PLANS } from '@/lib/billing/planCatalog';

/**
 * What search engines see of scholarmancy.com: the address every page points to, the home page's
 * title and description, the pages in the sitemap, and which hosts may be indexed at all.
 *
 * Only scholarmancy.com (and www) is the real site. The test site (web-uat), the dev site and the
 * Railway addresses serve the same pages, so they tell crawlers to stay out; otherwise Google
 * indexes copies of the site that talk to the test server.
 */
export const SITE_URL = 'https://scholarmancy.com';

/** Home page title. Google shows about 60 characters; keep it under that. */
export const SEO_TITLE = 'Track Your Child’s Grades and Missing Work | Scholarmancy';

/**
 * Home page description. Google shows about 155 characters. Every part is true today: the free
 * plan is one student with email alerts, and a school is connected from the Android app, which is
 * in a closed beta (the iPhone app is not in the App Store, and the web cannot connect a school).
 */
export const SEO_DESCRIPTION =
  'Grades, missing work and due dates from Canvas, Aeries and Skyward in one place, with email alerts. Free for one student. Android app in closed beta.';

export const GUIDE_PATH = '/guides/track-grades-canvas-aeries-skyward';
export const GUIDE_TITLE = 'Track Your Child’s Grades in Canvas, Aeries and Skyward';
export const GUIDE_DESCRIPTION =
  'How to follow a child’s grades and missing work across Canvas, Aeries and Skyward: what each shows, a weekly routine, and when to step in.';
/** When the guide was written; the sitemap and the article data use it. */
export const GUIDE_PUBLISHED = '2026-12-10';

/**
 * Pages listed in the sitemap. Sign-in and sign-up pages are left out on purpose: they are not
 * pages anyone searches for, and listing them only spends Google's attention.
 */
export const SITEMAP_PATHS = [
  '',
  '/pricing',
  GUIDE_PATH,
  '/support',
  '/privacy',
  '/terms',
  '/delete-account',
] as const;

const INDEXABLE_HOSTS = new Set(['scholarmancy.com', 'www.scholarmancy.com']);

/** True only on the real site. A missing host counts as not indexable. */
export function isIndexableHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const name = (host.split(',')[0] ?? '').trim().toLowerCase().replace(/:\d+$/, '');
  return INDEXABLE_HOSTS.has(name);
}

/**
 * Where a request to www.scholarmancy.com belongs: the same path and query on scholarmancy.com.
 * Null for every other host, so the test and dev sites are left alone.
 */
export function wwwRedirectTarget(
  host: string | null | undefined,
  url: { pathname: string; search: string }
): string | null {
  const name = (host ?? '').split(',')[0]?.trim().toLowerCase().replace(/:\d+$/, '');
  if (name !== 'www.scholarmancy.com') return null;
  return `${SITE_URL}${url.pathname}${url.search}`;
}

/** The host a request was made to, preferring the proxy's forwarded host. */
export function requestHost(headers: { get(name: string): string | null }): string | null {
  return headers.get('x-forwarded-host') ?? headers.get('host');
}

/** robots.txt: open on the real site except signed-in areas, closed everywhere else. */
export function robotsFor(host: string | null | undefined): MetadataRoute.Robots {
  if (!isIndexableHost(host)) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/dashboard', '/admin', '/studio', '/api/', '/s/', '/magic', '/cli-auth', '/connector'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}

const LAST_MODIFIED: Record<string, string> = {
  [GUIDE_PATH]: GUIDE_PUBLISHED,
};

export function sitemapEntries(): MetadataRoute.Sitemap {
  return SITEMAP_PATHS.map((path) => ({
    url: `${SITE_URL}${path}`,
    lastModified: new Date(LAST_MODIFIED[path] ?? '2026-12-10'),
    changeFrequency: path === '' ? 'weekly' : 'monthly',
    priority: path === '' ? 1 : path === GUIDE_PATH ? 0.8 : 0.5,
  }));
}

/**
 * schema.org data for the home page. Only the free plan is offered: production does not sell paid
 * plans yet (`GET /api/billing/status` says `checkoutOpen: false`), and a price Google shows for a
 * plan nobody can buy would be wrong. Add the paid plans from PURCHASABLE_PLANS when checkout opens.
 */
export function softwareApplicationJsonLd(): Record<string, unknown> {
  const free = PRICING_PAGE_PLANS.find((plan) => plan.id === 'free');
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Scholarmancy',
    url: `${SITE_URL}/`,
    description: SEO_DESCRIPTION,
    applicationCategory: 'EducationalApplication',
    operatingSystem: 'Web',
    offers: free
      ? [
          {
            '@type': 'Offer',
            name: free.name,
            price: free.monthlyPrice.toFixed(2),
            priceCurrency: 'USD',
            description: free.description,
          },
        ]
      : [],
  };
}

export function guideArticleJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: GUIDE_TITLE,
    description: GUIDE_DESCRIPTION,
    datePublished: GUIDE_PUBLISHED,
    dateModified: GUIDE_PUBLISHED,
    mainEntityOfPage: `${SITE_URL}${GUIDE_PATH}`,
    author: { '@type': 'Organization', name: 'Scholarmancy', url: `${SITE_URL}/` },
    publisher: { '@type': 'Organization', name: 'Scholarmancy', url: `${SITE_URL}/` },
  };
}

/** JSON for a <script type="application/ld+json">, with "<" escaped so no text can close the tag. */
export function jsonLdScript(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
