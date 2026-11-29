/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.instructure.example/login/canvas"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

const MARKER = 'marker-PW-7f3a';

describe('fillSignInPage password marker', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('only the table password box holds the marker after fill', () => {
    document.documentElement.innerHTML = loadLoginFixture('canvas.html');
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.canvas,
      username: 'parent@example.invalid',
      password: MARKER,
      expectedOrigin: 'https://demo.instructure.example',
    });
    expect(result.done).toBe('pressed-submit');
    const holders = Array.from(document.querySelectorAll('input')).filter((el) =>
      el.value.includes(MARKER)
    );
    expect(holders).toHaveLength(1);
    expect(holders[0]?.id).toBe('pseudonym_session_password');
    expect(JSON.stringify(result).includes(MARKER)).toBe(false);
    const userLeaks = Array.from(document.querySelectorAll('input[type="hidden"]')).filter((el) =>
      (el as HTMLInputElement).value.includes(`user-${MARKER}`)
    );
    expect(userLeaks).toHaveLength(0);
  });
});
