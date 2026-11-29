/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:2855/fake-aeries/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES } from '../login/signInTables';
import { describeSignInPage, fillSignInPage } from '../login/signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from '../login/loginTestLayout';
import { buildFakeSignInPage, FAKE_SIGN_IN_JS } from './fakePortalSignIn';

const AERIES_ORIGIN = 'http://127.0.0.1:2855';

describe('fake portal aeries two-step page fns', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('username-step, next without password, then password-form after reveal', () => {
    document.documentElement.innerHTML = buildFakeSignInPage({
      portal: 'aeries',
      action: '/fake-aeries/student/LoginParent.aspx',
      nextUrl: '/fake-aeries/student/Dashboard.aspx',
      twoStep: true,
    });
    expect(describeSignInPage(SIGN_IN_TABLES.aeries).kind).toBe('username-step');
    let nextClicks = 0;
    document.getElementById('next')?.addEventListener('click', () => {
      nextClicks++;
    });
    const nextResult = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: 'demo',
      password: 'demo',
      expectedOrigin: AERIES_ORIGIN,
      allowInsecure: true,
    });
    expect(nextResult).toEqual({ done: 'pressed-next' });
    expect(nextClicks).toBe(1);
    expect(
      (document.getElementById('portalAccountPassword') as HTMLInputElement | null)?.value
    ).toBe('');
    const script = document.createElement('script');
    script.textContent = FAKE_SIGN_IN_JS;
    document.body.appendChild(script);
    document.getElementById('next')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(describeSignInPage(SIGN_IN_TABLES.aeries).kind).toBe('password-form');
    let loginClicks = 0;
    document.getElementById('LoginButton')?.addEventListener('click', (e) => {
      e.preventDefault();
      loginClicks++;
    });
    const submitResult = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: 'demo',
      password: 'demo',
      expectedOrigin: AERIES_ORIGIN,
      allowInsecure: true,
    });
    expect(submitResult).toEqual({ done: 'pressed-submit' });
    expect(loginClicks).toBe(1);
  });
});
