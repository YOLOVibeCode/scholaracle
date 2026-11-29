/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.parentsquare.example/"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('fillSignInPage code refusal', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('asks-for-code when verification input is visible', () => {
    document.documentElement.innerHTML = loadLoginFixture('parent-square.html');
    const form = document.getElementById('code-verification');
    form?.removeAttribute('style');
    form?.querySelector('input[name="code"]')?.removeAttribute('style');
    const before = Array.from(document.querySelectorAll('input')).map((el) => el.value);
    const result = fillSignInPage({
      table: SIGN_IN_TABLES['parent-square'],
      username: 'u',
      password: 'p',
      expectedOrigin: 'https://demo.parentsquare.example',
    });
    expect(result).toEqual({ done: 'refused', refusal: 'asks-for-code' });
    const after = Array.from(document.querySelectorAll('input')).map((el) => el.value);
    expect(after).toEqual(before);
  });
});
