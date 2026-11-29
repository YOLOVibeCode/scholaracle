/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://login.microsoftonline.com/common/oauth2"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';

describe('describeSignInPage microsoft', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('is other-sign-in with microsoft', () => {
    document.body.innerHTML = '<input type="password" id="p">';
    const state = describeSignInPage(SIGN_IN_TABLES.canvas);
    expect(state.kind).toBe('other-sign-in');
    expect(state.identityProvider).toBe('microsoft');
  });
});
