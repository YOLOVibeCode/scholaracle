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
  | 'not-a-username-box'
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

  function anyVisible(selector: string): boolean {
    const list = document.querySelectorAll(selector);
    for (let i = 0; i < list.length; i++) {
      if (isVisible(list[i] as Element)) return true;
    }
    return false;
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
  const inFrame = window.self !== window.top;
  const identity = identityFromHost(host);
  const visiblePasswordBoxes = countVisiblePasswords();

  const usernameVisible = anyVisible(table.username);
  const nextVisible = table.next ? anyVisible(table.next) : false;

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
      const passAll = document.querySelectorAll(table.password);
      if (passAll.length === 1 && isVisible(passAll[0] as Element)) {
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

  function anyVisible(selector: string): boolean {
    const list = document.querySelectorAll(selector);
    for (let i = 0; i < list.length; i++) {
      if (isVisible(list[i] as Element)) return true;
    }
    return false;
  }

  function pageOrigin(): string {
    if (!window.location) return '';
    return `${window.location.protocol}//${window.location.host}`;
  }

  function isUsernameInput(el: Element): el is HTMLInputElement {
    if (el.tagName !== 'INPUT') return false;
    const type = (el as HTMLInputElement).type.toLowerCase();
    return type !== 'password' && type !== 'hidden';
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

  function setInputValueIfChanged(el: HTMLInputElement, value: string): void {
    if (el.value === value) return;
    setInputValue(el, value);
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

  if (window.self !== window.top) {
    return refuse('in-frame');
  }

  const loc = window.location;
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

  if (anyVisible(table.password)) {
    const passAll = document.querySelectorAll(table.password);
    if (passAll.length !== 1) return refuse('not-one-match');
    const passEl = passAll[0] as HTMLInputElement;
    if (passEl.tagName !== 'INPUT' || passEl.type !== 'password') {
      return refuse('not-a-password-box');
    }

    const submitAll = document.querySelectorAll(table.submit);
    if (submitAll.length !== 1) return refuse('not-one-match');
    const submitEl = submitAll[0] as Element;
    if (!isVisible(submitEl)) return refuse('not-visible');

    if (anyVisible(table.username)) {
      const userAll = document.querySelectorAll(table.username);
      if (userAll.length !== 1) return refuse('not-one-match');
      const usernameEl = userAll[0] as Element;
      if (!isUsernameInput(usernameEl)) return refuse('not-a-username-box');
      if (!usernameEl.disabled && !usernameEl.readOnly) {
        setInputValueIfChanged(usernameEl, input.username);
      }
    }

    setInputValue(passEl, input.password);
    clickOnce(submitEl);
    return { done: 'pressed-submit' };
  }

  if (table.next) {
    if (!anyVisible(table.username)) return refuse('not-a-sign-in-page');

    const userAll = document.querySelectorAll(table.username);
    if (userAll.length !== 1) return refuse('not-one-match');
    const usernameEl = userAll[0] as Element;
    if (!isUsernameInput(usernameEl)) return refuse('not-a-username-box');
    if (!isVisible(usernameEl)) return refuse('not-visible');

    const nextAll = document.querySelectorAll(table.next);
    if (nextAll.length !== 1) return refuse('not-one-match');
    const nextEl = nextAll[0] as Element;
    if (!isVisible(nextEl)) return refuse('not-visible');

    if (!usernameEl.disabled && !usernameEl.readOnly) {
      setInputValueIfChanged(usernameEl, input.username);
    }
    clickOnce(nextEl);
    return { done: 'pressed-next' };
  }

  return refuse('not-a-sign-in-page');
}
