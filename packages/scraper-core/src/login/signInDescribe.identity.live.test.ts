/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://login.live.com/login"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';

describe('describeSignInPage live.com', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('is other-sign-in with microsoft', () => {
    document.body.innerHTML = '<input type="password" id="p">';
    expect(describeSignInPage(SIGN_IN_TABLES.canvas).identityProvider).toBe('microsoft');
  });
});
