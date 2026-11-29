/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.parentsquare.example/"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('fillSignInPage parent-square', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('Sign In submit clicked once; registration fields untouched', () => {
    document.documentElement.innerHTML = loadLoginFixture('parent-square.html');
    const emailBefore = (document.getElementById('email') as HTMLInputElement).value;
    let signInClicks = 0;
    let getStartedClicks = 0;
    document
      .querySelector('form[action="/sessions"] input[type="submit"]')
      ?.addEventListener('click', () => {
        signInClicks++;
      });
    document
      .querySelector('form[action="/password_resets"] input[value="Get Started"]')
      ?.addEventListener('click', () => {
        getStartedClicks++;
      });
    const result = fillSignInPage({
      table: SIGN_IN_TABLES['parent-square'],
      username: 'user@example.invalid',
      password: 'pw',
      expectedOrigin: 'https://demo.parentsquare.example',
    });
    expect(result).toEqual({ done: 'pressed-submit' });
    expect(signInClicks).toBe(1);
    expect(getStartedClicks).toBe(0);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe(emailBefore);
  });
});
