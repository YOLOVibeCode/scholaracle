/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://skyward.example/wsDemo/web/seplog01.w"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('describeSignInPage skyward', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  afterEach(() => {
    document.documentElement.innerHTML = '<head></head><body></body>';
  });

  it('saved skyward page is password-form', () => {
    document.documentElement.innerHTML = loadLoginFixture('skyward.html');
    expect(describeSignInPage(SIGN_IN_TABLES.skyward).kind).toBe('password-form');
  });

  it('visible security code is code-step', () => {
    document.documentElement.innerHTML = loadLoginFixture('skyward.html');
    const code = document.getElementById('securityCode');
    expect(code).not.toBeNull();
    code?.removeAttribute('style');
    expect(describeSignInPage(SIGN_IN_TABLES.skyward).kind).toBe('code-step');
  });
});
