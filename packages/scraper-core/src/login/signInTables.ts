export type SignInProvider = 'aeries' | 'skyward' | 'canvas' | 'parent-square';

/** Where one portal's sign-in form keeps its boxes and buttons. Plain JSON: it is sent into the page. */
export interface ISignInTable {
  readonly provider: SignInProvider;
  /** CSS selector of the username or e-mail box. */
  readonly username: string;
  /** CSS selector of the password box. */
  readonly password: string;
  /** CSS selector of the button that signs in. */
  readonly submit: string;
  /** Two-step forms only: the button that reveals the password box. */
  readonly next?: string;
  /** When this box is visible, the page is asking for a one-time code. */
  readonly code?: string;
}

export const SIGN_IN_TABLES: Readonly<Record<SignInProvider, ISignInTable>> = Object.freeze({
  aeries: {
    provider: 'aeries',
    username: '#portalAccountUsername',
    password: '#portalAccountPassword',
    submit: '#LoginButton',
    next: '#next',
  },
  skyward: {
    provider: 'skyward',
    username: '#login',
    password: '#password',
    submit: '#bLogin',
    code: '#securityCode',
  },
  canvas: {
    provider: 'canvas',
    username: '#pseudonym_session_unique_id',
    password: '#pseudonym_session_password',
    submit: '#login_form input[type="submit"]',
  },
  'parent-square': {
    provider: 'parent-square',
    username: '#session_email',
    password: '#session_password',
    submit: 'form[action="/sessions"] input[type="submit"]',
    code: '#code-verification input[name="code"]',
  },
});

export function signInTableFor(provider: string): ISignInTable | null {
  if (
    provider === 'aeries' ||
    provider === 'skyward' ||
    provider === 'canvas' ||
    provider === 'parent-square'
  ) {
    return SIGN_IN_TABLES[provider];
  }
  return null;
}
