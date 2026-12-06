import { NextResponse, type NextRequest } from 'next/server';
import {
  isSafeRelativePath,
  isShortLinkCode,
  type IShortLinkResolveResponse,
} from '@scholaracle/contracts';

export const dynamic = 'force-dynamic';

/**
 * Where a link that is unknown, past its 30 days or cannot be looked up right now lands: the
 * dashboard, which sends a signed-out visitor to sign in first. The messages page
 * (`/dashboard/messages`, the list of what was texted) takes this over when it is built.
 */
const UNKNOWN_LINK_PATH = '/dashboard';

const RESOLVE_TIMEOUT_MS = 10_000;

function apiBase(): string {
  return (process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:2801/api').replace(/\/+$/, '');
}

/**
 * The visitor's address, for the API's per-visitor rate limit. This server makes the call, so
 * without it every tap would count against this server's own address.
 */
function visitorAddress(request: NextRequest): Record<string, string> {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded ? { 'x-forwarded-for': forwarded } : {};
}

/** The path the API says this code opens, or UNKNOWN_LINK_PATH. Never another site. */
async function destinationOf(code: string, request: NextRequest): Promise<string> {
  if (!isShortLinkCode(code)) {
    return UNKNOWN_LINK_PATH;
  }
  try {
    const res = await fetch(`${apiBase()}/short-links/${code}/resolve`, {
      cache: 'no-store',
      headers: { accept: 'application/json', ...visitorAddress(request) },
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return UNKNOWN_LINK_PATH;
    }
    const body = (await res.json()) as Partial<IShortLinkResolveResponse>;
    return isSafeRelativePath(body.redirect) ? body.redirect : UNKNOWN_LINK_PATH;
  } catch {
    return UNKNOWN_LINK_PATH;
  }
}

/**
 * GET /s/<code>: a short personal link from a text. Asks the API where it goes and sends the
 * visitor there on this site: the page itself, or `/login?magic=…&redirect=<page>` on the one
 * tap that signs its recipient in. Nothing is rendered; the answer is never cached and sends no
 * referrer, since it can carry a one-time sign-in token.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ code: string }> }
): Promise<NextResponse> {
  const { code } = await context.params;
  const destination = await destinationOf(code, request);
  const res = NextResponse.redirect(new URL(destination, request.nextUrl.origin), 302);
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('Referrer-Policy', 'no-referrer');
  return res;
}
