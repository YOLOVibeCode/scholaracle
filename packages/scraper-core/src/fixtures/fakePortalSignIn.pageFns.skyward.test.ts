/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:2855/skyward/login"}
 */
import { SIGN_IN_TABLES } from '../login/signInTables';
import { describeSignInPage, fillSignInPage } from '../login/signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from '../login/loginTestLayout';
import { buildFakeSignInPage } from './fakePortalSignIn';

const SKYWARD_ORIGIN = 'http://127.0.0.1:2855';

describe('fake portal skyward one-step page fns', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('password-form; fill uses #login #password and #bLogin once', () => {
    document.documentElement.innerHTML = buildFakeSignInPage({
      portal: 'skyward',
      action: '/skyward/login',
      nextUrl: '/skyward/home',
      twoStep: false,
    });
    expect(describeSignInPage(SIGN_IN_TABLES.skyward).kind).toBe('password-form');
    let submitClicks = 0;
    document.getElementById('bLogin')?.addEventListener('click', (e) => {
      e.preventDefault();
      submitClicks++;
    });
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.skyward,
      username: 'demo',
      password: 'demo',
      expectedOrigin: SKYWARD_ORIGIN,
      allowInsecure: true,
    });
    expect(result).toEqual({ done: 'pressed-submit' });
    expect(submitClicks).toBe(1);
  });
});
