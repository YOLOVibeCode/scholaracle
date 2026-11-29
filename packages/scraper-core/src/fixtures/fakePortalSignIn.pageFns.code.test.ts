/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:2855/skyward/login"}
 */
import { SIGN_IN_TABLES } from '../login/signInTables';
import { describeSignInPage, fillSignInPage } from '../login/signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from '../login/loginTestLayout';
import { buildFakeCodePage } from './fakePortalSignIn';

const SKYWARD_ORIGIN = 'http://127.0.0.1:2855';

describe('fake portal code page fns', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('code-step; fill refuses with asks-for-code', () => {
    document.documentElement.innerHTML = buildFakeCodePage({
      action: '/skyward/login',
      nextUrl: '/home',
    });
    expect(describeSignInPage(SIGN_IN_TABLES.skyward).kind).toBe('code-step');
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.skyward,
      username: 'demo',
      password: 'demo',
      expectedOrigin: SKYWARD_ORIGIN,
      allowInsecure: true,
    });
    expect(result).toEqual({ done: 'refused', refusal: 'asks-for-code' });
  });
});
