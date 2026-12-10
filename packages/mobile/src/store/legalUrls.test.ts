import { readFileSync } from 'fs';
import { join } from 'path';
import { STORE_LEGAL_URLS, planWebLinks } from './legalUrls';

describe('planWebLinks', () => {
  it('opens scholarmancy.com for a production build', () => {
    expect(planWebLinks('https://api.scholarmancy.com')).toEqual({
      host: 'scholarmancy.com',
      pricing: 'https://scholarmancy.com/pricing',
      billing: 'https://scholarmancy.com/dashboard/billing',
    });
  });

  it('opens the test website for a build on the test server', () => {
    expect(planWebLinks('https://api-uat.scholarmancy.com')).toEqual({
      host: 'web-uat.scholarmancy.com',
      pricing: 'https://web-uat.scholarmancy.com/pricing',
      billing: 'https://web-uat.scholarmancy.com/dashboard/billing',
    });
  });

  it.each([
    ['a local API', 'http://localhost:2801'],
    ['an API it does not know', 'https://api.example.test'],
    ['an empty value', ''],
  ])('opens scholarmancy.com for %s', (_name, apiUrl) => {
    expect(planWebLinks(apiUrl).host).toBe('scholarmancy.com');
    expect(planWebLinks(apiUrl).pricing).toBe('https://scholarmancy.com/pricing');
  });

  it('names the host both pages are really on', () => {
    for (const apiUrl of ['https://api.scholarmancy.com', 'https://api-uat.scholarmancy.com']) {
      const web = planWebLinks(apiUrl);
      expect(web.pricing.startsWith(`https://${web.host}/`)).toBe(true);
      expect(web.billing.startsWith(`https://${web.host}/`)).toBe(true);
    }
  });

  it('carries no amount in either address', () => {
    const web = planWebLinks('https://api.scholarmancy.com');
    expect(`${web.pricing}${web.billing}`).not.toMatch(/\d/);
  });
});

/**
 * The screens pass `apiClient.baseUrlValue`: the base URL the app sends its requests to, set at
 * build time by EXPO_PUBLIC_API_URL. Loading the client makes no request.
 */
describe('planWebLinks for the API the app is really using', () => {
  const savedApiUrl = process.env['EXPO_PUBLIC_API_URL'];

  afterEach(() => {
    if (savedApiUrl === undefined) delete process.env['EXPO_PUBLIC_API_URL'];
    else process.env['EXPO_PUBLIC_API_URL'] = savedApiUrl;
  });

  function linksForBuild(apiUrl: string | undefined): ReturnType<typeof planWebLinks> {
    if (apiUrl === undefined) delete process.env['EXPO_PUBLIC_API_URL'];
    else process.env['EXPO_PUBLIC_API_URL'] = apiUrl;
    let baseUrl = '';
    jest.isolateModules(() => {
      const { apiClient } = jest.requireActual<typeof import('../api/client')>('../api/client');
      baseUrl = apiClient.baseUrlValue;
    });
    return planWebLinks(baseUrl);
  }

  it('a build made for the test server opens the test website', () => {
    expect(linksForBuild('https://api-uat.scholarmancy.com')).toEqual({
      host: 'web-uat.scholarmancy.com',
      pricing: 'https://web-uat.scholarmancy.com/pricing',
      billing: 'https://web-uat.scholarmancy.com/dashboard/billing',
    });
  });

  it('a production build opens scholarmancy.com', () => {
    expect(linksForBuild('https://api.scholarmancy.com').host).toBe('scholarmancy.com');
  });

  it('a build with no API set opens scholarmancy.com', () => {
    expect(linksForBuild(undefined).billing).toBe('https://scholarmancy.com/dashboard/billing');
  });

  it('a build with an empty API setting opens scholarmancy.com', () => {
    expect(linksForBuild('').pricing).toBe('https://scholarmancy.com/pricing');
  });
});

describe('STORE_LEGAL_URLS', () => {
  it('keeps the legal pages on the production website, whatever API the build uses', () => {
    expect(STORE_LEGAL_URLS).toEqual({
      privacy: 'https://scholarmancy.com/privacy',
      terms: 'https://scholarmancy.com/terms',
      support: 'https://scholarmancy.com/support',
      deleteAccount: 'https://scholarmancy.com/delete-account',
      marketing: 'https://scholarmancy.com',
    });
  });

  it('no longer holds a fixed plans or billing address', () => {
    expect(Object.keys(STORE_LEGAL_URLS)).not.toContain('pricing');
    expect(Object.keys(STORE_LEGAL_URLS)).not.toContain('billing');
  });
});

describe('plan link sources', () => {
  it('do not use the URL API, which React Native only half implements', () => {
    for (const file of ['legalUrls.ts', '../utils/websiteUrl.ts', '../plan/studentLimit.ts']) {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/new URL\(|URL\.(canParse|parse)\(|URLSearchParams/);
    }
  });
});
