import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getTokenExp, getTokenRole } from '@/lib/jwt';
import { destinationForRole } from '@/lib/auth/destinationForRole';
import { isSafeRelativePath } from '@scholaracle/contracts';
import { isIndexableHost, requestHost, wwwRedirectTarget } from '@/lib/seo';

const publicRoutes = [
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/admin/login',
  '/privacy',
  '/terms',
  '/support',
  '/pricing',
  '/cli-auth',
  '/delete-account',
  '/magic',
  '/get-app',
  '/sms',
];

/**
 * Co-parent SMS opt-in links (/sms/optin/<token>), short links in texts (/s/<code>, which
 * decide for themselves whether to sign the visitor in or send them to sign in), and the public
 * guides for parents (/guides/...).
 */
const publicPrefixes = ['/sms/optin/', '/s/', '/guides/'];

function isPublicPath(pathname: string): boolean {
  return publicRoutes.includes(pathname) || publicPrefixes.some((p) => pathname.startsWith(p));
}

/** Where a signed-in parent lands anyway; sign-in needs no `redirect` to get there. */
const DEFAULT_LANDING = '/dashboard';

/**
 * Where a visitor sent to sign in comes back to: the page they asked for, with its query string
 * (a link from a text, a device code), or null for the dashboard. The `#fragment` never reaches
 * the server, so a page that must scroll somewhere reads it from the query too.
 */
function returnPathAfterSignIn(request: NextRequest): string | null {
  const { pathname, search } = request.nextUrl;
  const path = `${pathname}${search}`;
  if (path === DEFAULT_LANDING || !isSafeRelativePath(path)) {
    return null;
  }
  return path;
}

/**
 * `/login?magic=<token>` signs in whoever the one-time link was sent to, so it is let through
 * even when this browser is signed in already (as them, or as someone else on a shared device);
 * otherwise a signed-in parent tapping a link from a text would land on the dashboard instead.
 */
function isSignInByLink(request: NextRequest): boolean {
  return request.nextUrl.pathname === '/login' && request.nextUrl.searchParams.has('magic');
}

/** If token expires within this many seconds, client may proactively refresh. */
const PROACTIVE_REFRESH_THRESHOLD_SEC = 2 * 60; // 2 minutes

/**
 * Middleware to protect routes and handle authentication.
 * Optionally decodes JWT exp and sets header when token is near expiry (client can refresh proactively).
 *
 * @param request - Next.js request
 * @returns NextResponse
 */
export function middleware(request: NextRequest) {
  const host = requestHost(request.headers) ?? request.nextUrl.host;
  // www.scholarmancy.com served the whole site a second time; send it to the one address.
  const apex = wwwRedirectTarget(host, request.nextUrl);
  if (apex) {
    return NextResponse.redirect(apex, 308);
  }
  const res = routeRequest(request);
  // The test, dev and Railway hosts serve the same pages as scholarmancy.com; keep them out of
  // search results (robots.txt on those hosts also says Disallow: /).
  if (!isIndexableHost(host)) {
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return res;
}

function routeRequest(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get('auth_token')?.value;

  // Admin routes are protected client-side by admin auth (localStorage) and server-side by API RBAC.
  // Middleware only enforces parent auth cookie; allow /admin/* to pass through so /admin/login works.
  if (pathname.startsWith('/admin')) {
    return NextResponse.next();
  }

  const role = token ? (getTokenRole(token) ?? 'parent') : undefined;
  const dest = isSignInByLink(request) ? null : destinationForRole(role, pathname);
  if (dest) {
    return NextResponse.redirect(new URL(dest, request.url));
  }

  const isPublicRoute = isPublicPath(pathname);

  // If user is not authenticated and tries to access protected routes, redirect to login, and
  // back to the page asked for once signed in.
  if (!token && !isPublicRoute) {
    const login = new URL('/login', request.url);
    const back = returnPathAfterSignIn(request);
    if (back !== null) {
      login.searchParams.set('redirect', back);
    }
    return NextResponse.redirect(login);
  }

  const res = NextResponse.next();
  // Optional: set header when token is close to expiry so client can proactively refresh
  if (token && !isPublicRoute) {
    const exp = getTokenExp(token);
    if (exp != null) {
      const nowSec = Math.floor(Date.now() / 1000);
      if (exp - nowSec < PROACTIVE_REFRESH_THRESHOLD_SEC && exp > nowSec) {
        res.headers.set('X-Token-Expires-Soon', '1');
      }
    }
  }
  return res;
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|favicon.png|favicon-16.png|favicon-32.png|robots.txt|sitemap.xml|logo-128.png|logo.png|\\.well-known/).*)',
  ],
};
