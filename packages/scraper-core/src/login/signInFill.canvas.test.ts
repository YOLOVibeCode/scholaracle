/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.instructure.example/login/canvas"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('fillSignInPage canvas', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('submits login form once and does not touch forgot flow', () => {
    document.documentElement.innerHTML = loadLoginFixture('canvas.html');
    const forgotBefore = (
      document.getElementById('pseudonym_session_unique_id_forgot') as HTMLInputElement
    )?.value;
    let loginSubmit = 0;
    let requestPassword = 0;
    const loginBtn = document.querySelector('#login_form input[type="submit"]');
    loginBtn?.addEventListener('click', () => {
      loginSubmit++;
    });
    document
      .querySelector('#forgot_password_form button[type="submit"]')
      ?.addEventListener('click', () => {
        requestPassword++;
      });
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.canvas,
      username: 'parent',
      password: 'pw',
      expectedOrigin: 'https://demo.instructure.example',
    });
    expect(result).toEqual({ done: 'pressed-submit' });
    expect(loginSubmit).toBe(1);
    expect(requestPassword).toBe(0);
    expect(
      (document.getElementById('pseudonym_session_unique_id_forgot') as HTMLInputElement).value
    ).toBe(forgotBefore ?? '');
  });
});
