import type { ISignInTable } from './signInTables';

export type SignInPageKind =
  | 'other-sign-in'
  | 'code-step'
  | 'new-password'
  | 'password-form'
  | 'unknown-form'
  | 'username-step'
  | 'not-sign-in';

export interface ISignInPageState {
  readonly kind: SignInPageKind;
  readonly identityProvider?: 'google' | 'microsoft' | 'clever' | 'classlink';
  readonly inFrame: boolean;
  readonly https: boolean;
  readonly host: string;
  readonly visiblePasswordBoxes: number;
  readonly usernameVisible: boolean;
}

export interface IFillSignInInput {
  readonly table: ISignInTable;
  readonly username: string;
  readonly password: string;
  readonly expectedOrigin: string;
  readonly allowInsecure?: boolean;
}

export type FillSignInRefusal =
  | 'in-frame'
  | 'not-https'
  | 'wrong-address'
  | 'asks-for-code'
  | 'several-password-boxes'
  | 'not-one-match'
  | 'not-a-password-box'
  | 'not-visible'
  | 'not-a-sign-in-page';

export interface IFillSignInResult {
  readonly done: 'pressed-next' | 'pressed-submit' | 'refused';
  readonly refusal?: FillSignInRefusal;
}

/** Reads the portal sign-in page and reports what step it is on (no DOM changes). */
export function describeSignInPage(table: ISignInTable): ISignInPageState {
  function isVisible(el: Element): boolean {
    const htmlEl = el as HTMLElement;
    if ('disabled' in htmlEl && Boolean((htmlEl as HTMLInputElement).disabled)) return false;
    const rect = htmlEl.getBoundingClientRect();
    const style = window.getComputedStyle(htmlEl);
    return (
      rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
    );
  }

  function countVisiblePasswords(): number {
    let n = 0;
    const fields = document.querySelectorAll('input[type="password"]');
    for (let i = 0; i < fields.length; i++) {
      if (isVisible(fields[i] as Element)) n++;
    }
    return n;
  }

  function identityFromHost(host: string): 'google' | 'microsoft' | 'clever' | 'classlink' | null {
    const h = host.toLowerCase();
    if (h === 'accounts.google.com') return 'google';
    if (h === 'login.microsoftonline.com' || h === 'login.live.com') return 'microsoft';
    if (h === 'clever.com' || h.endsWith('.clever.com')) return 'clever';
    if (h.endsWith('.classlink.com')) return 'classlink';
    return null;
  }

  const loc = window.location;
  const host = loc && loc.host ? loc.host : '';
  const https = loc ? loc.protocol === 'https:' : false;
  const inFrame =
    typeof window.self !== 'undefined' &&
    typeof window.top !== 'undefined' &&
    window.self !== window.top;
  const identity = identityFromHost(host);
  const visiblePasswordBoxes = countVisiblePasswords();

  const usernameEl = document.querySelector(table.username);
  const usernameVisible = usernameEl !== null && isVisible(usernameEl);
  const nextEl = table.next ? document.querySelector(table.next) : null;
  const nextVisible = nextEl !== null && isVisible(nextEl);

  let kind: SignInPageKind = 'not-sign-in';
  let identityProvider: 'google' | 'microsoft' | 'clever' | 'classlink' | undefined;

  if (identity !== null) {
    kind = 'other-sign-in';
    identityProvider = identity;
  } else if (table.code) {
    const codeEl = document.querySelector(table.code);
    if (codeEl !== null && isVisible(codeEl)) {
      kind = 'code-step';
    }
  }

  if (kind === 'not-sign-in') {
    if (visiblePasswordBoxes >= 2) {
      kind = 'new-password';
    } else if (visiblePasswordBoxes === 1) {
      const passEl = document.querySelector(table.password);
      if (passEl !== null && isVisible(passEl)) {
        kind = 'password-form';
      } else {
        kind = 'unknown-form';
      }
    } else if (usernameVisible && table.next && nextVisible) {
      kind = 'username-step';
    }
  }

  return {
    kind,
    identityProvider,
    inFrame,
    https,
    host,
    visiblePasswordBoxes,
    usernameVisible,
  };
}

/** Fills username/password on a trusted sign-in page and presses Next or Submit when safe. */
export function fillSignInPage(input: IFillSignInInput): IFillSignInResult {
  const refuse = (refusal: FillSignInRefusal): IFillSignInResult => ({
    done: 'refused',
    refusal,
  });

  function isVisible(el: Element): boolean {
    const htmlEl = el as HTMLElement;
    if ('disabled' in htmlEl && Boolean((htmlEl as HTMLInputElement).disabled)) return false;
    const rect = htmlEl.getBoundingClientRect();
    const style = window.getComputedStyle(htmlEl);
    return (
      rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
    );
  }

  function matchOne(selector: string): Element | null {
    const list = document.querySelectorAll(selector);
    if (list.length !== 1) return null;
    return list[0] ?? null;
  }

  function pageOrigin(): string {
    if (!window.location) return '';
    return `${window.location.protocol}//${window.location.host}`;
  }

  function setInputValue(el: HTMLInputElement, value: string): void {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const setter = desc?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function clickOnce(el: Element): void {
    if (typeof (el as HTMLElement).click === 'function') {
      (el as HTMLElement).click();
    } else {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
  }

  function countVisiblePasswords(): number {
    let n = 0;
    const fields = document.querySelectorAll('input[type="password"]');
    for (let i = 0; i < fields.length; i++) {
      if (isVisible(fields[i] as Element)) n++;
    }
    return n;
  }

  const table = input.table;

  const loc = window.location;
  if (
    typeof window.self !== 'undefined' &&
    typeof window.top !== 'undefined' &&
    window.self !== window.top
  ) {
    return refuse('in-frame');
  }

  if (!loc) {
    return refuse('wrong-address');
  }

  const isHttps = loc.protocol === 'https:';
  if (!isHttps && input.allowInsecure !== true) {
    return refuse('not-https');
  }

  const expected = input.expectedOrigin.replace(/\/$/, '');
  if (pageOrigin() !== expected) {
    return refuse('wrong-address');
  }

  if (table.code) {
    const codeEl = document.querySelector(table.code);
    if (codeEl !== null && isVisible(codeEl)) {
      return refuse('asks-for-code');
    }
  }

  if (countVisiblePasswords() > 1) {
    return refuse('several-password-boxes');
  }

  const passEl = matchOne(table.password);
  if (passEl !== null && isVisible(passEl)) {
    const submitEl = matchOne(table.submit);
    if (submitEl === null) return refuse('not-one-match');

    const passInput = passEl as HTMLInputElement;
    if (passInput.tagName !== 'INPUT' || passInput.type !== 'password') {
      return refuse('not-a-password-box');
    }
    if (!isVisible(submitEl)) return refuse('not-visible');

    const usernameMatch = matchOne(table.username);
    const usernameEl =
      usernameMatch !== null && isVisible(usernameMatch)
        ? (usernameMatch as HTMLInputElement)
        : null;

    if (usernameEl !== null && !usernameEl.disabled && !usernameEl.readOnly) {
      setInputValue(usernameEl, input.username);
    }
    setInputValue(passInput, input.password);
    clickOnce(submitEl);
    return { done: 'pressed-submit' };
  }

  if (table.next) {
    const usernameMatch = matchOne(table.username);
    const nextMatch = matchOne(table.next);
    if (usernameMatch === null || nextMatch === null) return refuse('not-one-match');
    if (!isVisible(usernameMatch) || !isVisible(nextMatch)) return refuse('not-visible');

    const usernameEl = usernameMatch as HTMLInputElement;
    if (!usernameEl.disabled && !usernameEl.readOnly) {
      setInputValue(usernameEl, input.username);
    }
    clickOnce(nextMatch);
    return { done: 'pressed-next' };
  }

  return refuse('not-a-sign-in-page');
}
