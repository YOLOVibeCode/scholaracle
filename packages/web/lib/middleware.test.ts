/**
 * Tests for ../middleware.ts. They live under lib/ because jest only looks in lib/, app/ and
 * components/: at the package root, where this file used to be, it was never run.
 */
import { NextRequest } from 'next/server';
import { config, middleware } from '../middleware';

/** Ensures brand static assets are not gated by auth middleware so next/image can fetch them. */
describe('middleware config', () => {
  it('excludes logo assets from the auth matcher', () => {
    const [matcher] = config.matcher;
    expect(matcher).toContain('logo-128.png');
    expect(matcher).toContain('logo.png');
    expect(matcher).toContain('favicon.png');
    expect(matcher).toContain('favicon-16.png');
    expect(matcher).toContain('favicon-32.png');
  });
});

describe('middleware: a visitor with no session', () => {
  function locationFor(url: string): string | null {
    const res = middleware(new NextRequest(url));
    const location = res.headers.get('location');
    if (location === null) return null;
    const target = new URL(location);
    return `${target.pathname}${target.search}`;
  }

  /**
   * The connector prints a link with a one-time code (issue #3). Someone who has to sign in
   * first must land back on that page with the code, not on the dashboard without it.
   */
  it('is sent to sign in and back to the device link, code included', () => {
    expect(locationFor('https://scholarmancy.com/connector/activate?code=ABCD-EFGH')).toBe(
      `/login?redirect=${encodeURIComponent('/connector/activate?code=ABCD-EFGH')}`
    );
  });

  it('is sent to sign in and back to the device page when the link has no code', () => {
    expect(locationFor('https://scholarmancy.com/connector/activate')).toBe(
      `/login?redirect=${encodeURIComponent('/connector/activate')}`
    );
  });

  it('is sent to plain sign-in from the dashboard, where sign-in lands anyway', () => {
    expect(locationFor('https://scholarmancy.com/dashboard')).toBe('/login');
  });

  /** A link from a text opens a page; signing in first must not lose it. */
  it('is sent to sign in and back to any other protected page, query included', () => {
    expect(locationFor('https://scholarmancy.com/dashboard/billing?tab=plan')).toBe(
      `/login?redirect=${encodeURIComponent('/dashboard/billing?tab=plan')}`
    );
    expect(
      locationFor('https://scholarmancy.com/dashboard/students/abc?board=needs_attention')
    ).toBe(
      `/login?redirect=${encodeURIComponent('/dashboard/students/abc?board=needs_attention')}`
    );
  });

  it('never carries a path that is not safe to return to', () => {
    // The browser keeps "//evil.example" as a path on this site; sign-in must not echo it.
    expect(locationFor('https://scholarmancy.com//evil.example/x')).toBe('/login');
  });

  it('is let through to public pages', () => {
    expect(locationFor('https://scholarmancy.com/')).toBeNull();
    expect(locationFor('https://scholarmancy.com/login')).toBeNull();
  });

  it('is let through to a short link, which decides about signing in itself', () => {
    expect(locationFor('https://scholarmancy.com/s/Ab3xK9pQ2z')).toBeNull();
    expect(locationFor('https://scholarmancy.com/magic?token=abc&redirect=%2Fdashboard')).toBeNull();
  });
});

describe('middleware: a signed-in visitor', () => {
  /** An unsigned JWT-shaped cookie: middleware only reads the claims, the API verifies. */
  function cookieFor(claims: Record<string, unknown>): string {
    const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${part({ alg: 'HS256' })}.${part(claims)}.sig`;
  }

  function locationFor(url: string, claims: Record<string, unknown>): string | null {
    const req = new NextRequest(url, { headers: { cookie: `auth_token=${cookieFor(claims)}` } });
    const location = middleware(req).headers.get('location');
    if (location === null) return null;
    const target = new URL(location);
    return `${target.pathname}${target.search}`;
  }

  const parent = { userId: 'u1', role: 'parent' };
  const student = { userId: 'u2', role: 'student' };

  it('is still sent from /login to their home', () => {
    expect(locationFor('https://scholarmancy.com/login', parent)).toBe('/dashboard');
    expect(locationFor('https://scholarmancy.com/login', student)).toBe('/studio');
  });

  it('is let through to a one-time sign-in link, which signs in the person it was sent to', () => {
    expect(locationFor('https://scholarmancy.com/login?magic=tok&redirect=%2Fdashboard', parent)).toBeNull();
    expect(locationFor('https://scholarmancy.com/login?magic=tok', student)).toBeNull();
  });
});
