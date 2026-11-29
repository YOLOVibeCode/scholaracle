/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.instructure.example/login/canvas"}
 */
import { SIGN_IN_TABLES, type ISignInTable } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { PAGE_FN_SOURCES } from '../page-fns/pageFns.generated';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

const ORIGIN = 'https://demo.instructure.example';

function snapshotValues(): string[] {
  return Array.from(document.querySelectorAll('input')).map((el) => el.value);
}

function attachClickCounters(): () => number {
  let n = 0;
  for (const el of document.querySelectorAll('button, input[type="submit"], a[role="button"]')) {
    el.addEventListener('click', () => {
      n++;
    });
  }
  return () => n;
}

describe('fillSignInPage refusals', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  beforeEach(() => {
    document.documentElement.innerHTML = loadLoginFixture('canvas.html');
  });

  function expectRefusal(refusal: string, table: ISignInTable = SIGN_IN_TABLES.canvas): void {
    const before = snapshotValues();
    const clicks = attachClickCounters();
    const result = fillSignInPage({
      table,
      username: 'u',
      password: 'p',
      expectedOrigin: ORIGIN,
    });
    expect(result).toEqual({ done: 'refused', refusal });
    expect(snapshotValues()).toEqual(before);
    expect(clicks()).toBe(0);
  }

  it('wrong-address', () => {
    const before = snapshotValues();
    const clicks = attachClickCounters();
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.canvas,
      username: 'u',
      password: 'p',
      expectedOrigin: 'https://other.example',
    });
    expect(result.refusal).toBe('wrong-address');
    expect(snapshotValues()).toEqual(before);
    expect(clicks()).toBe(0);
  });

  it('inside a frame', () => {
    // Use PAGE_FN_SOURCES (clean source), not fillSignInPage.toString().
    // Under coverage, toString() embeds cov_* counters that do not exist in the iframe realm.
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument!;
    doc.documentElement.innerHTML = loadLoginFixture('canvas.html');
    const win = iframe.contentWindow!;
    const frameFunction = (win as unknown as { Function: typeof Function }).Function;
    const source = PAGE_FN_SOURCES['login.fillSignInPage'];
    const runFill = frameFunction('input', `${source}; return fillSignInPage(input);`) as (
      input: Parameters<typeof fillSignInPage>[0]
    ) => ReturnType<typeof fillSignInPage>;
    const before = Array.from(doc.querySelectorAll('input')).map((el) => el.value);
    const result = runFill({
      table: SIGN_IN_TABLES.canvas,
      username: 'u',
      password: 'p',
      expectedOrigin: ORIGIN,
    });
    expect(result).toEqual({ done: 'refused', refusal: 'in-frame' });
    const after = Array.from(doc.querySelectorAll('input')).map((el) => el.value);
    expect(after).toEqual(before);
    iframe.remove();
  });

  it('several-password-boxes', () => {
    const extra = document.createElement('input');
    extra.type = 'password';
    extra.id = 'extra-pass';
    document.body.appendChild(extra);
    expectRefusal('several-password-boxes');
  });

  it('not-a-password-box', () => {
    const pass = document.getElementById('pseudonym_session_password')!;
    pass.setAttribute('type', 'text');
    expectRefusal('not-a-password-box');
  });

  it('not-one-match when submit missing', () => {
    document.querySelector('#login_form input[type="submit"]')?.remove();
    expectRefusal('not-one-match');
  });

  it('not-one-match when two submits', () => {
    const dup = document.querySelector('#login_form input[type="submit"]')!.cloneNode(true);
    document.getElementById('login_form')!.appendChild(dup);
    expectRefusal('not-one-match');
  });

  it('not-visible when submit hidden', () => {
    const submit = document.querySelector('#login_form input[type="submit"]') as HTMLElement;
    submit.style.display = 'none';
    expectRefusal('not-visible');
  });

  it('not-a-sign-in-page', () => {
    document.documentElement.innerHTML = '<html><body><main>Dashboard</main></body></html>';
    expectRefusal('not-a-sign-in-page');
  });
});
