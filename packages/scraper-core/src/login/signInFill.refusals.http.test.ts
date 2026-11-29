/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://demo.instructure.example/login/canvas"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('fillSignInPage http refusals', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  beforeEach(() => {
    document.documentElement.innerHTML = loadLoginFixture('canvas.html');
  });

  it('not-https without allowInsecure', () => {
    const before = Array.from(document.querySelectorAll('input')).map((el) => el.value);
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.canvas,
      username: 'u',
      password: 'p',
      expectedOrigin: 'http://demo.instructure.example',
    });
    expect(result).toEqual({ done: 'refused', refusal: 'not-https' });
    const after = Array.from(document.querySelectorAll('input')).map((el) => el.value);
    expect(after).toEqual(before);
  });

  it('fills when allowInsecure is true', () => {
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.canvas,
      username: 'u',
      password: 'p',
      expectedOrigin: 'http://demo.instructure.example',
      allowInsecure: true,
    });
    expect(result.done).toBe('pressed-submit');
  });
});
