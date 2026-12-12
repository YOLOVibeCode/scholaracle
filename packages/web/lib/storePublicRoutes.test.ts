import { readFileSync } from 'fs';
import { join } from 'path';

describe('middleware public App Store routes', () => {
  const src = readFileSync(join(__dirname, '../middleware.ts'), 'utf8');

  it.each(['/privacy', '/terms', '/support', '/delete-account', '/pricing'])(
    'treats %s as public so App Review can load it without a session',
    (route) => {
      expect(src).toContain(`'${route}'`);
    }
  );

  it('lets the SMS program page and co-parent opt-in links load without a session', () => {
    expect(src).toContain(`'/sms'`);
    expect(src).toContain(`'/sms/optin/'`);
  });

  it('does not send robots.txt or sitemap.xml through the auth matcher', () => {
    expect(src).toMatch(/robots\.txt/);
    expect(src).toMatch(/sitemap\.xml/);
  });

  it('does not send brand logo assets through the auth matcher', () => {
    expect(src).toMatch(/logo-128\.png/);
    expect(src).toMatch(/logo\.png/);
    expect(src).toMatch(/favicon\.png/);
  });
});
