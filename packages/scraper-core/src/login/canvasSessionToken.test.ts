/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://district.instructure.com/login/canvas"}
 */
import { startCanvasSessionFromToken } from './canvasSessionToken';

describe('startCanvasSessionFromToken', () => {
  const origin = 'https://district.instructure.com';
  let previousFetch: typeof fetch;

  beforeEach(() => {
    previousFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = previousFetch;
  });

  it('returns the session URL on the same origin', async () => {
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      expect(url).toBe('/login/session_token');
      expect(JSON.stringify(init?.headers ?? {})).toContain('Bearer');
      return {
        ok: true,
        status: 200,
        json: async () => ({ session_url: `${origin}/login/session/abc` }),
      };
    }) as unknown as typeof fetch;
    await expect(
      startCanvasSessionFromToken({ token: 'tok-1', expectedOrigin: origin })
    ).resolves.toEqual({
      done: 'ok',
      sessionUrl: `${origin}/login/session/abc`,
    });
  });

  it('refuses a 401 without echoing the token', async () => {
    global.fetch = (async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'invalid' }),
    })) as unknown as typeof fetch;
    const result = await startCanvasSessionFromToken({
      token: 'secret-token-xyz',
      expectedOrigin: origin,
    });
    expect(result).toEqual({ done: 'refused', refusal: 'rejected' });
    expect(JSON.stringify(result)).not.toContain('secret-token-xyz');
  });

  it('refuses a session URL on another host', async () => {
    global.fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ session_url: 'https://evil.example/steal' }),
    })) as unknown as typeof fetch;
    await expect(
      startCanvasSessionFromToken({ token: 'tok-1', expectedOrigin: origin })
    ).resolves.toEqual({ done: 'refused', refusal: 'wrong-address' });
  });
});
