/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.instructure.example/login/canvas"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

function expectRefusalNoChanges(refusal: string, extra?: () => void): void {
  const before = Array.from(document.querySelectorAll('input')).map((el) => el.value);
  let clicks = 0;
  for (const el of document.querySelectorAll('button, input[type="submit"], a[role="button"]')) {
    el.addEventListener('click', () => {
      clicks++;
    });
  }
  extra?.();
  const result = fillSignInPage({
    table: SIGN_IN_TABLES.canvas,
    username: 'user@example.invalid',
    password: 'pw',
    expectedOrigin: 'https://demo.instructure.example',
  });
  expect(result).toEqual({ done: 'refused', refusal });
  const after = Array.from(document.querySelectorAll('input')).map((el) => el.value);
  expect(after).toEqual(before);
  expect(clicks).toBe(0);
}

describe('fillSignInPage selector matching canvas', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  beforeEach(() => {
    document.documentElement.innerHTML = loadLoginFixture('canvas.html');
  });

  it('refuses not-one-match when password selector matches two (one hidden)', () => {
    const pass = document.getElementById('pseudonym_session_password')!;
    const hidden = pass.cloneNode(true) as HTMLElement;
    hidden.setAttribute('style', 'display:none');
    pass.parentElement?.appendChild(hidden);
    expectRefusalNoChanges('not-one-match');
  });

  it('refuses not-one-match when username visible but selector matches two; password stays empty', () => {
    const user = document.getElementById('pseudonym_session_unique_id')!;
    const dup = user.cloneNode(true) as HTMLElement;
    dup.setAttribute('style', 'display:none');
    user.parentElement?.appendChild(dup);
    const beforePass = (document.getElementById('pseudonym_session_password') as HTMLInputElement)
      .value;
    expectRefusalNoChanges('not-one-match');
    expect((document.getElementById('pseudonym_session_password') as HTMLInputElement).value).toBe(
      beforePass
    );
  });

  it('refuses not-a-username-box when username selector points at a label', () => {
    const table = {
      ...SIGN_IN_TABLES.canvas,
      username: 'label[for="pseudonym_session_unique_id"]',
    };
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
      expectedOrigin: 'https://demo.instructure.example',
    });
    expect(result).toEqual({ done: 'refused', refusal: 'not-a-username-box' });
    expect(Array.from(document.querySelectorAll('input')).map((el) => el.value)).toEqual(before);
    expect(clicks).toBe(0);
  });
});
