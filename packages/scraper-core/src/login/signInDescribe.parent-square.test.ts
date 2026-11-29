/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.parentsquare.example/"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('describeSignInPage parent-square', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('saved parent-square page is password-form', () => {
    document.documentElement.innerHTML = loadLoginFixture('parent-square.html');
    expect(describeSignInPage(SIGN_IN_TABLES['parent-square']).kind).toBe('password-form');
  });

  it('visible code verification form is code-step', () => {
    document.documentElement.innerHTML = loadLoginFixture('parent-square.html');
    const form = document.getElementById('code-verification');
    expect(form).not.toBeNull();
    form?.removeAttribute('style');
    const input = form?.querySelector('input[name="code"]');
    input?.removeAttribute('style');
    expect(describeSignInPage(SIGN_IN_TABLES['parent-square']).kind).toBe('code-step');
  });
});
