/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://skyward.example/wsDemo/web/seplog01.w"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

const ORIGIN = 'https://skyward.example';

describe('fillSignInPage skyward', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('clicks bLogin once and leaves cUserRole alone', () => {
    document.documentElement.innerHTML = loadLoginFixture('skyward.html');
    const role = (document.getElementById('cUserRole') as HTMLSelectElement).value;
    let bLoginClicks = 0;
    let ssoClicks = 0;
    let mfaClicks = 0;
    document.getElementById('bLogin')?.addEventListener('click', () => {
      bLoginClicks++;
    });
    document.getElementById('bSSOLogin')?.addEventListener('click', () => {
      ssoClicks++;
    });
    document.getElementById('bLoginMFA')?.addEventListener('click', () => {
      mfaClicks++;
    });
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.skyward,
      username: 'user',
      password: 'pass',
      expectedOrigin: ORIGIN,
    });
    expect(result).toEqual({ done: 'pressed-submit' });
    expect(bLoginClicks).toBe(1);
    expect(ssoClicks).toBe(0);
    expect(mfaClicks).toBe(0);
    expect((document.getElementById('cUserRole') as HTMLSelectElement).value).toBe(role);
  });
});
