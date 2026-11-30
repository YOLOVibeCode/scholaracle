/** Stable sign-in failure codes (spec list). Server sees these as a prefixed error string. */
export type SignInFailureCode = 'LOGIN_FAILED' | 'MFA_REQUIRED' | 'SSO_UNSUPPORTED';

export function formatSignInFailureMessage(code: SignInFailureCode, detail: string): string {
  return `${code}: ${detail}`;
}

export function signInFailureCodeForPage(kind: string): SignInFailureCode {
  if (kind === 'code-step') return 'MFA_REQUIRED';
  if (kind === 'other-sign-in') return 'SSO_UNSUPPORTED';
  return 'LOGIN_FAILED';
}
