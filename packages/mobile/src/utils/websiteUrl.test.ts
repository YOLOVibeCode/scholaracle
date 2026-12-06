import { MESSAGES_PATH, websiteOrigin, websiteUrl } from './websiteUrl';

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

describe('websiteUrl', () => {
  it('opens Messages on the website of a production build', () => {
    expect(websiteUrl(MESSAGES_PATH, 'https://api.scholarmancy.com')).toBe(
      'https://scholarmancy.com/dashboard/messages'
    );
  });
  it('adds the leading slash when it is missing', () => {
    expect(websiteUrl('dashboard/messages', 'https://api-uat.scholarmancy.com')).toBe(
      'https://web-uat.scholarmancy.com/dashboard/messages'
    );
  });
});
