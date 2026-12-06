/**
 * GET /s/<code>: asks the API where a short link goes and redirects there, on this site only.
 */
import { NextRequest } from 'next/server';
import { GET } from './route';

const ORIGIN = 'https://scholarmancy.com';
const TARGET = '/dashboard/students/abc?board=needs_attention#action-board';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function tap(
  code: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; location: string; res: Response }> {
  const req = new NextRequest(`${ORIGIN}/s/${code}`, { headers });
  const res = await GET(req, { params: Promise.resolve({ code }) });
  return { status: res.status, location: res.headers.get('location') ?? '', res };
}

describe('GET /s/<code>', () => {
  const fetchMock = jest.fn<Promise<Response>, [string, RequestInit?]>();
  const realFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = realFetch;
  });

  it('redirects to the page the link opens, never cached, no referrer', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { redirect: TARGET }));
    const { status, location, res } = await tap('Ab3xK9pQ2z');

    expect(status).toBe(302);
    expect(location).toBe(`${ORIGIN}${TARGET}`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:2801/api/short-links/Ab3xK9pQ2z/resolve');
  });

  it('on the signing-in tap, goes to the web sign-in with the token and the page', async () => {
    const signIn = `/login?magic=raw-tok&redirect=${encodeURIComponent(TARGET)}`;
    fetchMock.mockResolvedValue(jsonResponse(200, { redirect: signIn }));
    const { location } = await tap('Ab3xK9pQ2z');

    const url = new URL(location);
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.get('magic')).toBe('raw-tok');
    expect(url.searchParams.get('redirect')).toBe(TARGET);
  });

  it('passes the visitor address on, for the per-visitor rate limit', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { redirect: TARGET }));
    await tap('Ab3xK9pQ2z', { 'x-forwarded-for': '203.0.113.7, 10.0.0.2' });

    const init = fetchMock.mock.calls[0]?.[1];
    expect((init?.headers as Record<string, string>)['x-forwarded-for']).toBe('203.0.113.7');
    expect(init?.cache).toBe('no-store');
  });

  it.each([
    ['unknown or expired (404)', () => jsonResponse(404, { success: false })],
    ['rate-limited (429)', () => jsonResponse(429, { success: false })],
    ['failing (500)', () => jsonResponse(500, { success: false })],
  ])('sends a link the API reports %s to the dashboard', async (_label, answer) => {
    fetchMock.mockResolvedValue(answer());
    const { status, location } = await tap('Ab3xK9pQ2z');
    expect(status).toBe(302);
    expect(location).toBe(`${ORIGIN}/dashboard`);
  });

  it('sends a link to the dashboard when the API cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect((await tap('Ab3xK9pQ2z')).location).toBe(`${ORIGIN}/dashboard`);
  });

  it('does not ask the API about a code that cannot be one', async () => {
    for (const code of ['short', 'Ab3xK9pQ2z1', '..%2F..%2Fx', 'Ab3xK9pQ2_']) {
      expect((await tap(code)).location).toBe(`${ORIGIN}/dashboard`);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['an absolute URL', 'https://evil.example/x'],
    ['a protocol-relative URL', '//evil.example/x'],
    ['javascript:', 'javascript:alert(1)'],
    ['a backslash', '/\\evil.example'],
    ['not a string', 42],
  ])('never follows an answer that is %s', async (_label, redirect) => {
    fetchMock.mockResolvedValue(jsonResponse(200, { redirect }));
    const { location } = await tap('Ab3xK9pQ2z');
    expect(location).toBe(`${ORIGIN}/dashboard`);
  });
});
