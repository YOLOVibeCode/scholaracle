/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:2855/skyward/login"}
 */
import { SIGN_IN_TABLES } from '../login/signInTables';
import { describeSignInPage, fillSignInPage } from '../login/signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from '../login/loginTestLayout';
import { buildFakeNewPasswordPage } from './fakePortalSignIn';

const SKYWARD_ORIGIN = 'http://127.0.0.1:2855';

describe('fake portal new-password page fns', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('new-password; fill refuses with several-password-boxes', () => {
    document.documentElement.innerHTML = buildFakeNewPasswordPage({
      action: '/skyward/login',
      nextUrl: '/home',
    });
    expect(describeSignInPage(SIGN_IN_TABLES.skyward).kind).toBe('new-password');
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.skyward,
      username: 'demo',
      password: 'demo',
      expectedOrigin: SKYWARD_ORIGIN,
      allowInsecure: true,
    });
    expect(result).toEqual({ done: 'refused', refusal: 'several-password-boxes' });
  });
});
