/** Origin of a saved portal URL (scheme + host, no path). */
export function portalOrigin(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  const match = trimmed.match(/^(https?:\/\/[^/]+)/i);
  const origin = match?.[1] ?? trimmed;
  return origin.replace(/\/$/, '');
}

/** Canvas's own email-and-password form (not the district Google SSO page). */
export function canvasPasswordLoginUrl(baseUrl: string): string {
  return `${portalOrigin(baseUrl)}/login/canvas`;
}

export function canvasParentAccountHint(baseUrl: string): string {
  const login = canvasPasswordLoginUrl(baseUrl);
  return (
    'Google sign-in does not work inside this app. Create a Canvas parent account ' +
    `with a pairing code from the student, then sign in with email and password at ${login}.`
  );
}

/**
 * First URL the in-app browser should open for this saved sign-in.
 * Canvas password and token logins start at /login/canvas so the page is not
 * sent to accounts.google.com before the parent form appears.
 */
export function portalSignInStartUrl(input: {
  readonly provider: string;
  readonly baseUrl: string;
  readonly loginMethod: 'password' | 'other' | 'token';
}): string {
  if (input.provider === 'canvas' && input.loginMethod !== 'other') {
    return canvasPasswordLoginUrl(input.baseUrl);
  }
  return input.baseUrl.replace(/\/$/, '');
}
