import {
  MESSAGES_PATH,
  SOURCES_PATH,
  planWebsiteOrigin,
  websiteOrigin,
  websiteUrl,
} from './websiteUrl';

describe('websiteOrigin', () => {
  it('is scholarmancy.com for production builds', () => {
    expect(websiteOrigin('https://api.scholarmancy.com')).toBe('https://scholarmancy.com');
  });
  it('is the UAT website for UAT builds', () => {
    expect(websiteOrigin('https://api-uat.scholarmancy.com/')).toBe(
      'https://web-uat.scholarmancy.com'
    );
  });
  it('is the local website for local builds', () => {
    expect(websiteOrigin('http://localhost:2801')).toBe('http://localhost:2800');
  });
  it('falls back to scholarmancy.com for an API it does not know', () => {
    expect(websiteOrigin('https://api.example.test')).toBe('https://scholarmancy.com');
  });
});

describe('planWebsiteOrigin', () => {
  const PRODUCTION = 'https://scholarmancy.com';
  const TEST = 'https://web-uat.scholarmancy.com';
  const savedApiUrl = process.env['EXPO_PUBLIC_API_URL'];

  afterEach(() => {
    if (savedApiUrl === undefined) delete process.env['EXPO_PUBLIC_API_URL'];
    else process.env['EXPO_PUBLIC_API_URL'] = savedApiUrl;
  });

  it.each([
    ['the production API', 'https://api.scholarmancy.com', PRODUCTION],
    ['the production API with a path', 'https://api.scholarmancy.com/api/', PRODUCTION],
    ['the test API', 'https://api-uat.scholarmancy.com', TEST],
    ['the test API with a trailing slash', 'https://api-uat.scholarmancy.com/', TEST],
    ['the test API with a path', 'https://api-uat.scholarmancy.com/api/students', TEST],
    ['the test API in other letter case', 'HTTPS://API-UAT.Scholarmancy.com', TEST],
    ['the test API under its hosting address', 'https://api-dev-c268.up.railway.app', TEST],
    ['a local API', 'http://localhost:2801', PRODUCTION],
    ['a local API by number', 'http://127.0.0.1:2801', PRODUCTION],
    ['an API it does not know', 'https://api.example.test', PRODUCTION],
    [
      'a host that only starts like the test API',
      'https://api-uat.scholarmancy.com.example.test',
      PRODUCTION,
    ],
    [
      'the test API named only in a query',
      'https://api.example.test/?to=api-uat.scholarmancy.com',
      PRODUCTION,
    ],
    ['an empty value', '', PRODUCTION],
    ['text that is not a URL', 'not a url', PRODUCTION],
  ])('%s → the right website', (_name, apiUrl, expected) => {
    expect(planWebsiteOrigin(apiUrl)).toBe(expected);
  });

  it('reads the build setting when no API is passed, and is production when none is set', () => {
    delete process.env['EXPO_PUBLIC_API_URL'];
    expect(planWebsiteOrigin()).toBe(PRODUCTION);
    process.env['EXPO_PUBLIC_API_URL'] = 'https://api-uat.scholarmancy.com';
    expect(planWebsiteOrigin()).toBe(TEST);
  });

  it('never opens a local website, unlike websiteOrigin', () => {
    expect(websiteOrigin('http://localhost:2801')).toBe('http://localhost:2800');
    expect(planWebsiteOrigin('http://localhost:2801')).toBe(PRODUCTION);
  });
});

describe('websiteUrl', () => {
  it('opens Messages on the website of a production build', () => {
    expect(websiteUrl(MESSAGES_PATH, 'https://api.scholarmancy.com')).toBe(
      'https://scholarmancy.com/dashboard/messages'
    );
  });
  it('opens the sources page on the test website for a test build', () => {
    expect(websiteUrl(SOURCES_PATH, 'https://api-uat.scholarmancy.com')).toBe(
      'https://web-uat.scholarmancy.com/dashboard/sources'
    );
  });
  it('opens the sources page on scholarmancy.com for a production build', () => {
    expect(websiteUrl(SOURCES_PATH, 'https://api.scholarmancy.com')).toBe(
      'https://scholarmancy.com/dashboard/sources'
    );
  });
  it('adds the leading slash when it is missing', () => {
    expect(websiteUrl('dashboard/messages', 'https://api-uat.scholarmancy.com')).toBe(
      'https://web-uat.scholarmancy.com/dashboard/messages'
    );
  });
});
