/**
 * Sign-in logic and HTML for the local fake Aeries / Skyward portal server.
 * Consumed by `scripts/fake-portal-server.mjs` via the built dist path (not the package main entry).
 */

export const FAKE_SIGN_IN_USERNAME = 'demo';
export const FAKE_SIGN_IN_DEFAULT_PASSWORD = 'demo';
export const FAKE_SIGN_IN_CODE = '123456';
export const FAKE_SIGN_IN_ADMIN_PATH = '/__admin/sign-in';
export const FAKE_SIGN_IN_ADMIN_RESET_PATH = '/__admin/reset';

export interface IFakeSignInState {
  /** The password the portal accepts. Starts as 'demo'. */
  password: string;
  /** Aeries page only: e-mail first, Next, then the password. Starts false. */
  twoStep: boolean;
  /** After a good password, ask for a one-time code. Starts false. */
  askCode: boolean;
  /** After a good password (and code), demand a new password once. Starts false. */
  demandNewPassword: boolean;
}

export interface IFakeSignInPublicState {
  readonly twoStep: boolean;
  readonly askCode: boolean;
  readonly demandNewPassword: boolean;
}

export type FakeSignInStep = 'password' | 'code' | 'new-password';

export type FakeSignInDecision =
  | { readonly kind: 'refused'; readonly show: FakeSignInStep; readonly error: string }
  | { readonly kind: 'ask-code' }
  | { readonly kind: 'ask-new-password' }
  | { readonly kind: 'signed-in' };

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlShell(body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><title>Fake portal</title></head><body>${body}</body></html>`;
}

export function createFakeSignInState(): IFakeSignInState {
  return {
    password: FAKE_SIGN_IN_DEFAULT_PASSWORD,
    twoStep: false,
    askCode: false,
    demandNewPassword: false,
  };
}

export function resetFakeSignInState(state: IFakeSignInState): void {
  state.password = FAKE_SIGN_IN_DEFAULT_PASSWORD;
  state.twoStep = false;
  state.askCode = false;
  state.demandNewPassword = false;
}

export function toFakeSignInPublicState(state: IFakeSignInState): IFakeSignInPublicState {
  return {
    twoStep: state.twoStep,
    askCode: state.askCode,
    demandNewPassword: state.demandNewPassword,
  };
}

function parseToggle(value: string | undefined): boolean | undefined {
  if (value === 'on') return true;
  if (value === 'off') return false;
  return undefined;
}

/** Applies the fields of an admin request. Unknown fields are ignored. Returns the state without the password. */
export function applyFakeSignInAdmin(
  state: IFakeSignInState,
  form: Readonly<Record<string, string>>
): IFakeSignInPublicState {
  const pw = form['password'];
  if (typeof pw === 'string' && pw.length > 0) {
    state.password = pw;
  }
  const two = parseToggle(form['twoStep']);
  if (two !== undefined) state.twoStep = two;
  const code = parseToggle(form['askCode']);
  if (code !== undefined) state.askCode = code;
  const demand = parseToggle(form['demandNewPassword']);
  if (demand !== undefined) state.demandNewPassword = demand;
  return toFakeSignInPublicState(state);
}

export function decideFakeSignIn(
  state: IFakeSignInState,
  step: FakeSignInStep,
  form: Readonly<Record<string, string>>
): FakeSignInDecision {
  if (step === 'password') {
    const user = form['username'] ?? '';
    const pass = form['password'] ?? '';
    if (user !== FAKE_SIGN_IN_USERNAME || pass !== state.password) {
      return { kind: 'refused', show: 'password', error: 'Invalid username or password.' };
    }
    if (state.askCode) return { kind: 'ask-code' };
    if (state.demandNewPassword) return { kind: 'ask-new-password' };
    return { kind: 'signed-in' };
  }

  if (step === 'code') {
    const code = form['securityCode'] ?? '';
    if (code !== FAKE_SIGN_IN_CODE) {
      return { kind: 'refused', show: 'code', error: 'Invalid security code.' };
    }
    if (state.demandNewPassword) return { kind: 'ask-new-password' };
    return { kind: 'signed-in' };
  }

  const next = form['newPassword'] ?? '';
  const confirm = form['confirmPassword'] ?? '';
  if (next.length === 0 || confirm.length === 0 || next !== confirm) {
    return {
      kind: 'refused',
      show: 'new-password',
      error: 'Passwords must match and cannot be empty.',
    };
  }
  state.password = next;
  state.demandNewPassword = false;
  return { kind: 'signed-in' };
}

const PORTAL_TITLES: Readonly<Record<'aeries' | 'skyward', string>> = {
  aeries: 'Fake Aeries',
  skyward: 'Fake Skyward',
};

function portalFieldIds(portal: 'aeries' | 'skyward'): {
  readonly usernameId: string;
  readonly passwordId: string;
  readonly submitId: string;
} {
  if (portal === 'aeries') {
    return {
      usernameId: 'portalAccountUsername',
      passwordId: 'portalAccountPassword',
      submitId: 'LoginButton',
    };
  }
  return { usernameId: 'login', passwordId: 'password', submitId: 'bLogin' };
}

export function buildFakeSignInPage(opts: {
  readonly portal: 'aeries' | 'skyward';
  readonly action: string;
  readonly nextUrl: string;
  readonly twoStep: boolean;
  readonly error?: string;
}): string {
  const title = PORTAL_TITLES[opts.portal];
  const ids = portalFieldIds(opts.portal);
  const useTwoStep = opts.portal === 'aeries' && opts.twoStep;
  const err = opts.error
    ? `<p role="alert" data-testid="signin-error">${escapeHtml(opts.error)}</p>`
    : '';
  const nextBtn = useTwoStep ? '<button id="next" type="button">Next</button><br/>' : '';
  const passwordHidden = useTwoStep ? ' hidden' : '';
  const script = useTwoStep ? '<script src="/static/fake-sign-in.js" defer></script>' : '';
  const body =
    `<h1>${title}</h1>${err}` +
    `<form method="post" action="${escapeHtml(opts.action)}" data-testid="form-fake-login">` +
    `<input type="hidden" name="next" value="${escapeHtml(opts.nextUrl)}"/>` +
    `<label>Username <input id="${ids.usernameId}" name="username" type="text" data-testid="input-username"/></label><br/>${
      nextBtn
    }<span id="slc-fp-password-section"${passwordHidden}>` +
    `<label>Password <input id="${ids.passwordId}" name="password" type="password" data-testid="input-password"/></label><br/>` +
    `<button id="${ids.submitId}" type="submit" data-testid="btn-submit">Sign in</button>` +
    `</span></form>${script}`;
  return htmlShell(body);
}

export function buildFakeCodePage(opts: {
  readonly action: string;
  readonly nextUrl: string;
  readonly error?: string;
}): string {
  const err = opts.error
    ? `<p role="alert" data-testid="signin-error">${escapeHtml(opts.error)}</p>`
    : '';
  const body =
    `<h1>Security code</h1>${err}` +
    `<form method="post" action="${escapeHtml(opts.action)}" data-testid="form-fake-code">` +
    `<input type="hidden" name="next" value="${escapeHtml(opts.nextUrl)}"/>` +
    '<input type="hidden" name="step" value="code"/>' +
    '<label>Code <input id="securityCode" name="securityCode" type="text" autocomplete="one-time-code" data-testid="input-code"/></label><br/>' +
    '<button type="submit" data-testid="btn-submit">Continue</button></form>';
  return htmlShell(body);
}

export function buildFakeNewPasswordPage(opts: {
  readonly action: string;
  readonly nextUrl: string;
  readonly error?: string;
}): string {
  const err = opts.error
    ? `<p role="alert" data-testid="signin-error">${escapeHtml(opts.error)}</p>`
    : '';
  const body =
    `<h1>Choose a new password</h1>${err}` +
    `<form method="post" action="${escapeHtml(opts.action)}" data-testid="form-fake-new-password">` +
    `<input type="hidden" name="next" value="${escapeHtml(opts.nextUrl)}"/>` +
    '<input type="hidden" name="step" value="new-password"/>' +
    '<label>New password <input name="newPassword" type="password" data-testid="input-new-password"/></label><br/>' +
    '<label>Confirm <input name="confirmPassword" type="password" data-testid="input-confirm-password"/></label><br/>' +
    '<button type="submit" data-testid="btn-submit">Save</button></form>';
  return htmlShell(body);
}

/** Served at /static/fake-sign-in.js: on a two-step page, Next reveals the password part. */
export const FAKE_SIGN_IN_JS =
  '(function(){var btn=document.getElementById("next");var section=document.getElementById("slc-fp-password-section");if(!btn||!section)return;btn.addEventListener("click",function(){section.removeAttribute("hidden");});})();';

export const FAKE_CANVAS_LOGIN_PATH = '/login/canvas';

/** Root and /login send the browser to Google; /login/canvas is the parent form. */
export function fakeCanvasEntryKind(path: string): 'canvas-form' | 'google' {
  const cleaned = path.replace(/\/$/, '') || '/';
  if (cleaned.endsWith('/login/canvas')) return 'canvas-form';
  return 'google';
}

export function buildFakeCanvasPasswordPage(): string {
  return htmlShell(
    '<a id="coenrollment_link" href="#">Parent of a Canvas User?</a>' +
      '<form id="login_form" method="post" action="/login/canvas">' +
      '<input id="pseudonym_session_unique_id" name="username"/>' +
      '<input id="pseudonym_session_password" type="password" name="password"/>' +
      '<input type="submit" value="Log In"/>' +
      '</form>'
  );
}

export function buildFakeGoogleSignInPage(): string {
  return htmlShell(
    '<form action="https://accounts.google.com/signin">' +
      '<input type="email" name="identifier"/>' +
      '<input id="p" type="password" name="password"/>' +
      '</form>'
  );
}
