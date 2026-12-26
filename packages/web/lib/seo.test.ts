/**
 * What search engines see of scholarmancy.com (lib/seo.ts): titles and descriptions short enough
 * to show whole, a sitemap of public pages only, robots.txt and a noindex header that keep the
 * test, dev and Railway copies of the site out of search results, and price data that matches the
 * plan catalog.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import {
  GUIDE_DESCRIPTION,
  GUIDE_PATH,
  GUIDE_TITLE,
  SEO_DESCRIPTION,
  SEO_TITLE,
  SITE_URL,
  guideArticleJsonLd,
  isIndexableHost,
  jsonLdScript,
  requestHost,
  robotsFor,
  sitemapEntries,
  softwareApplicationJsonLd,
  wwwRedirectTarget,
} from './seo';
import { PRICING_PAGE_PLANS, PURCHASABLE_PLANS } from './billing/planCatalog';
import { middleware } from '../middleware';
import { metadata as homeMetadata } from '../app/page';
import { metadata as guideMetadata } from '../app/guides/track-grades-canvas-aeries-skyward/page';
import { metadata as pricingMetadata } from '../app/pricing/layout';
import { metadata as privacyMetadata } from '../app/privacy/page';

describe('titles and descriptions fit in a search result', () => {
  it.each([
    ['home title', SEO_TITLE, 60],
    ['home description', SEO_DESCRIPTION, 155],
    ['guide title', GUIDE_TITLE, 60],
    ['guide description', GUIDE_DESCRIPTION, 155],
  ])('%s is at most %i characters', (_name, text, max) => {
    expect(text.length).toBeLessThanOrEqual(max);
    expect(text.length).toBeGreaterThan(30);
  });

  it('names only the portals the site already says it supports', () => {
    for (const text of [SEO_DESCRIPTION, GUIDE_TITLE, GUIDE_DESCRIPTION]) {
      expect(text).not.toMatch(/PowerSchool|Schoology|Infinite Campus|Google Classroom/i);
    }
  });
});

describe('the copy says only what a new parent can do today', () => {
  // Today: an account on the web is free for one student with email alerts; a school is connected
  // only from the Android app, which is on Google Play. The iPhone app is not in the App Store,
  // no browser extension is published, the desktop tool is not packaged, and paid plans (more
  // students, text alerts) are not on sale.
  const home = readFileSync(join(__dirname, '../app/_home/HomePage.tsx'), 'utf8');
  const guide = readFileSync(join(__dirname, '../app/guides/track-grades-canvas-aeries-skyward/page.tsx'), 'utf8');

  it('says where a school is connected from, in the description', () => {
    expect(SEO_DESCRIPTION).toMatch(/Android app on Google Play/);
    expect(SEO_DESCRIPTION).toMatch(/Free for one student/);
    expect(SEO_TITLE).not.toMatch(/every child/i);
  });

  it.each([
    /Chrome extension/i,
    /iOS or Android app/i,
    /from your phone or browser/i,
    /AI generates a scraper|scraper generator/i,
    /cover most U\.S\./i,
    /local CLI/i,
    /Email and SMS notifications/i,
    /Email \+ SMS alerts/i,
    /under 2 minutes/i,
  ])('the home page no longer says %s', (claim) => {
    expect(home).not.toMatch(claim);
  });

  it('the guide says the Android app is on Google Play and the iPhone app is not out', () => {
    expect(guide).toMatch(/Android app is on Google Play/);
    expect(guide).toMatch(/iPhone app\s+is not in the App Store yet/);
    expect(guide).toMatch(/cannot connect a school by itself/);
    expect(guide).not.toMatch(/Chrome extension|browser extension/i);
  });

  it('no page still calls the Android app a closed beta: it is public on Google Play', () => {
    expect(home).not.toMatch(/closed\s+beta/i);
    expect(guide).not.toMatch(/closed\s+beta|added as a tester/i);
    expect(SEO_DESCRIPTION).not.toMatch(/beta/i);
  });
});

describe('which hosts may be indexed', () => {
  it.each([
    ['scholarmancy.com', true],
    ['www.scholarmancy.com', true],
    ['SCHOLARMANCY.COM:443', true],
    ['web-uat.scholarmancy.com', false],
    ['web-dev-8552.up.railway.app', false],
    ['web-production-f8991.up.railway.app', false],
    ['localhost:2800', false],
    ['', false],
    [null, false],
  ])('%s → %s', (host, expected) => {
    expect(isIndexableHost(host)).toBe(expected);
  });

  it('prefers the forwarded host and takes the first of a list', () => {
    const headers = new Headers({ host: 'web-production-f8991.up.railway.app', 'x-forwarded-host': 'scholarmancy.com, proxy' });
    expect(requestHost(headers)).toBe('scholarmancy.com, proxy');
    expect(isIndexableHost(requestHost(headers))).toBe(true);
  });
});

describe('robots.txt', () => {
  it('is open on the real site, points to the sitemap, and keeps signed-in areas out', () => {
    const robots = robotsFor('scholarmancy.com');
    expect(robots.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    const rules = Array.isArray(robots.rules) ? robots.rules[0] : robots.rules;
    expect(rules?.allow).toBe('/');
    expect(rules?.disallow).toEqual(expect.arrayContaining(['/dashboard', '/admin', '/studio']));
  });

  it.each(['web-uat.scholarmancy.com', 'web-dev-8552.up.railway.app', 'web-production-f8991.up.railway.app'])(
    'closes everything on %s',
    (host) => {
      const robots = robotsFor(host);
      expect(robots.rules).toEqual({ userAgent: '*', disallow: '/' });
      expect(robots.sitemap).toBeUndefined();
    }
  );
});

describe('sitemap', () => {
  const urls = sitemapEntries().map((entry) => entry.url);

  it('lists the public pages and the guide, on the real site only', () => {
    expect(urls).toEqual(
      expect.arrayContaining([
        SITE_URL,
        `${SITE_URL}/pricing`,
        `${SITE_URL}${GUIDE_PATH}`,
        `${SITE_URL}/privacy`,
        `${SITE_URL}/terms`,
        `${SITE_URL}/support`,
      ])
    );
    expect(urls.every((url) => url.startsWith(SITE_URL))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('leaves out sign-in and sign-up', () => {
    expect(urls).not.toContain(`${SITE_URL}/login`);
    expect(urls).not.toContain(`${SITE_URL}/register`);
  });
});

describe('schema.org data', () => {
  it('offers the free plan at the catalog price and no plan that cannot be bought yet', () => {
    const data = softwareApplicationJsonLd();
    const free = PRICING_PAGE_PLANS.find((plan) => plan.id === 'free');
    expect(data['@type']).toBe('SoftwareApplication');
    expect(data['offers']).toEqual([
      expect.objectContaining({ name: free?.name, price: free?.monthlyPrice.toFixed(2), priceCurrency: 'USD' }),
    ]);
    const offered = JSON.stringify(data['offers']);
    for (const plan of PURCHASABLE_PLANS) {
      expect(offered).not.toContain(plan.monthlyPrice.toFixed(2));
    }
  });

  it('describes the guide as an article at its own address', () => {
    const data = guideArticleJsonLd();
    expect(data['headline']).toBe(GUIDE_TITLE);
    expect(data['mainEntityOfPage']).toBe(`${SITE_URL}${GUIDE_PATH}`);
  });

  it('escapes "<" so the data cannot close its script tag', () => {
    expect(jsonLdScript({ name: '</script><script>alert(1)</script>' })).not.toContain('<');
  });
});

describe('page metadata', () => {
  it('gives the home page the keyword title, description and canonical address', () => {
    expect(homeMetadata.title).toEqual({ absolute: SEO_TITLE });
    expect(homeMetadata.description).toBe(SEO_DESCRIPTION);
    expect(homeMetadata.alternates?.canonical).toBe('/');
  });

  it('gives the guide and the pricing page their own canonical address', () => {
    expect(guideMetadata.alternates?.canonical).toBe(GUIDE_PATH);
    expect(guideMetadata.title).toEqual({ absolute: GUIDE_TITLE });
    expect(pricingMetadata.alternates?.canonical).toBe('/pricing');
  });

  it('names a page once; the layout adds "| Scholarmancy"', () => {
    expect(privacyMetadata.title).toBe('Privacy Policy');
    expect(String(pricingMetadata.title)).not.toContain('Scholarmancy');
  });
});

describe('www.scholarmancy.com', () => {
  function request(url: string, host: string): NextRequest {
    return new NextRequest(url, { headers: { host } });
  }

  it('is sent to scholarmancy.com with a 308, keeping the path and query', () => {
    const res = middleware(request('https://www.scholarmancy.com/pricing?coupon=ABC', 'www.scholarmancy.com'));
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://scholarmancy.com/pricing?coupon=ABC');
  });

  it('sends the home page to the apex too', () => {
    const res = middleware(request('https://www.scholarmancy.com/', 'www.scholarmancy.com'));
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://scholarmancy.com/');
  });

  it.each(['scholarmancy.com', 'web-uat.scholarmancy.com', 'web-dev-8552.up.railway.app'])(
    'leaves %s alone',
    (host) => {
      expect(wwwRedirectTarget(host, { pathname: '/pricing', search: '' })).toBeNull();
      const res = middleware(request(`https://${host}/pricing`, host));
      expect(res.status).not.toBe(308);
    }
  );
});

describe('middleware: noindex outside the real site', () => {
  function request(url: string, host: string): NextRequest {
    return new NextRequest(url, { headers: { host } });
  }

  it.each(['web-uat.scholarmancy.com', 'web-dev-8552.up.railway.app'])('marks pages on %s noindex', (host) => {
    const res = middleware(request(`https://${host}/pricing`, host));
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('leaves pages on scholarmancy.com indexable', () => {
    const res = middleware(request('https://scholarmancy.com/pricing', 'scholarmancy.com'));
    expect(res.headers.get('X-Robots-Tag')).toBeNull();
  });

  it('lets a visitor with no session read the guide', () => {
    const res = middleware(request(`https://scholarmancy.com${GUIDE_PATH}`, 'scholarmancy.com'));
    expect(res.headers.get('location')).toBeNull();
  });
});
