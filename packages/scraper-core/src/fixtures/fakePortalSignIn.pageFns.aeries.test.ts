/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:2855/fake-aeries/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES } from '../login/signInTables';
import { describeSignInPage, fillSignInPage } from '../login/signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from '../login/loginTestLayout';
import { buildFakeSignInPage } from './fakePortalSignIn';

const AERIES_ORIGIN = 'http://127.0.0.1:2855';

describe('fake portal aeries one-step page fns', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('password-form; fill presses #LoginButton once', () => {
    document.documentElement.innerHTML = buildFakeSignInPage({
      portal: 'aeries',
      action: '/fake-aeries/student/LoginParent.aspx',
      nextUrl: '/fake-aeries/student/Dashboard.aspx',
      twoStep: false,
    });
    expect(describeSignInPage(SIGN_IN_TABLES.aeries).kind).toBe('password-form');
    let clicks = 0;
    document.getElementById('LoginButton')?.addEventListener('click', (e) => {
      e.preventDefault();
      clicks++;
    });
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: 'demo',
      password: 'demo',
      expectedOrigin: AERIES_ORIGIN,
      allowInsecure: true,
    });
    expect(result).toEqual({ done: 'pressed-submit' });
    expect(clicks).toBe(1);
  });
});
