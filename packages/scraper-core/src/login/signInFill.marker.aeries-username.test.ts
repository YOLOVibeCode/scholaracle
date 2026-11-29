/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.aeries.example/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';
import { MARKER_PW, MARKER_USER } from './signInFill.marker.helpers';

describe('fillSignInPage markers aeries username step', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('username only in table username box; no password in any input', () => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-username-step.html');
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: MARKER_USER,
      password: MARKER_PW,
      expectedOrigin: 'https://demo.aeries.example',
    });
    expect(result.done).toBe('pressed-next');
    const pwHolders = Array.from(document.querySelectorAll('input')).filter((el) =>
      el.value.includes(MARKER_PW)
    );
    expect(pwHolders).toHaveLength(0);
    const userHolders = Array.from(document.querySelectorAll('input')).filter((el) =>
      el.value.includes(MARKER_USER)
    );
    expect(userHolders).toHaveLength(1);
    expect(document.querySelector(SIGN_IN_TABLES.aeries.username)).toBe(userHolders[0] ?? null);
    expect(JSON.stringify(result).includes(MARKER_PW)).toBe(false);
    expect(JSON.stringify(result).includes(MARKER_USER)).toBe(false);
  });
});
