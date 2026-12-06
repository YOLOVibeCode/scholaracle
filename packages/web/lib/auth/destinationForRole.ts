import { isSafeRelativePath } from '@scholaracle/contracts';

export type AuthRole = 'parent' | 'student';

const AUTH_ROUTES = ['/login', '/register', '/forgot-password', '/reset-password'];

function isStudioPath(pathname: string): boolean {
  return pathname === '/studio' || pathname.startsWith('/studio/');
}

function isDashboardPath(pathname: string): boolean {
  return pathname === '/dashboard' || pathname.startsWith('/dashboard/');
}

/**
 * Where middleware should send this request, or null to continue.
 * `role` is undefined when the request is unauthenticated.
 */
export function destinationForRole(role: AuthRole | undefined, pathname: string): string | null {
  if (role === 'student') {
    if (AUTH_ROUTES.includes(pathname) || isDashboardPath(pathname)) {
      return '/studio';
    }
    return null;
  }
  if (role === 'parent') {
    if (AUTH_ROUTES.includes(pathname) || isStudioPath(pathname)) {
      return '/dashboard';
    }
    return null;
  }
  if (isStudioPath(pathname)) {
    return `/login?redirect=${encodeURIComponent(pathname)}`;
  }
  return null;
}

/**
 * Post-login navigation: honor safe redirects that match the user's role. A redirect is used only
 * when it is a path on this site (`isSafeRelativePath`: no other host, scheme, backslash, control
 * character or dot segment); anything else lands on the role's home.
 */
export function postLoginDestination(
  role: AuthRole | undefined,
  redirectTo: string | null
): string {
  if (role === 'student') {
    if (redirectTo && isSafeRelativePath(redirectTo) && isStudioPath(redirectTo)) {
      return redirectTo;
    }
    return '/studio';
  }
  if (
    redirectTo &&
    isSafeRelativePath(redirectTo) &&
    !isStudioPath(redirectTo) &&
    !AUTH_ROUTES.includes(redirectTo)
  ) {
    return redirectTo;
  }
  return '/dashboard';
}
