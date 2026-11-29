/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://accounts.google.com/signin"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';

describe('describeSignInPage google', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('is other-sign-in with google', () => {
    document.body.innerHTML = '<input type="password" id="p">';
    const state = describeSignInPage(SIGN_IN_TABLES.canvas);
    expect(state.kind).toBe('other-sign-in');
    expect(state.identityProvider).toBe('google');
  });
});
