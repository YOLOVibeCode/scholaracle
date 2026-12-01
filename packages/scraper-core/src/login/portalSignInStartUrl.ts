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

/** Student Account → Settings, opened in Safari so Google sign-in works. */
export function canvasObserverPairingSettingsUrl(baseUrl: string): string {
  return `${portalOrigin(baseUrl)}/profile/settings`;
}

export function canvasPairingSafariHint(): string {
  return (
    'Google sign-in only works in Safari. Sign in as the student, then Account → Settings → ' +
    'Pair with Observer. Copy the short code there. This app does not ask you for the code. ' +
    'If Pair with Observer is missing, use a Canvas access token instead.'
  );
}

export function canvasPairingHaveCodeHint(baseUrl: string): string {
  const login = canvasPasswordLoginUrl(baseUrl);
  return (
    `Canvas asks for the code on its own Parent of a Canvas User page at ${login}. ` +
    'After the parent account exists, save the parent email and password here — not the code.'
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
