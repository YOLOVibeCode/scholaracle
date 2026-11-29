/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.aeries.example/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES, type ISignInTable } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

function expectRefusalNoChanges(table: ISignInTable, origin: string, refusal: string): void {
  const before = Array.from(document.querySelectorAll('input')).map((el) => el.value);
  let clicks = 0;
  for (const el of document.querySelectorAll('button, input[type="submit"], a[role="button"]')) {
    el.addEventListener('click', () => {
      clicks++;
    });
  }
  const result = fillSignInPage({
    table,
    username: 'user@example.invalid',
    password: 'pw',
    expectedOrigin: origin,
  });
  expect(result).toEqual({ done: 'refused', refusal });
  const after = Array.from(document.querySelectorAll('input')).map((el) => el.value);
  expect(after).toEqual(before);
  expect(clicks).toBe(0);
}

describe('fillSignInPage selector matching aeries', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  beforeEach(() => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-password-step.html');
  });

  it('refuses not-one-match when password selector matches two (one hidden) and does not click Next', () => {
    const pass = document.getElementById('portalAccountPassword')!;
    const hidden = pass.cloneNode(true) as HTMLElement;
    hidden.setAttribute('style', 'display:none');
    pass.parentElement?.appendChild(hidden);
    let nextClicks = 0;
    document.getElementById('next')?.addEventListener('click', () => {
      nextClicks++;
    });
    expectRefusalNoChanges(SIGN_IN_TABLES.aeries, 'https://demo.aeries.example', 'not-one-match');
    expect(nextClicks).toBe(0);
  });

  it('refuses not-a-sign-in-page on a non-sign-in body', () => {
    document.documentElement.innerHTML = '<html><body><main>Dashboard</main></body></html>';
    expectRefusalNoChanges(
      SIGN_IN_TABLES.aeries,
      'https://demo.aeries.example',
      'not-a-sign-in-page'
    );
  });
});
