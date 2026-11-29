/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://skyward.example/wsDemo/web/seplog01.w"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';
import { MARKER_PW, MARKER_USER, assertFillMarkers } from './signInFill.marker.helpers';

describe('fillSignInPage markers skyward', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('marker strings stay in table boxes only', () => {
    document.documentElement.innerHTML = loadLoginFixture('skyward.html');
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.skyward,
      username: MARKER_USER,
      password: MARKER_PW,
      expectedOrigin: 'https://skyward.example',
    });
    expect(result.done).toBe('pressed-submit');
    assertFillMarkers(SIGN_IN_TABLES.skyward, result);
  });
});
