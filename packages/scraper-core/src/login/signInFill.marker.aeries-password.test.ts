/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.aeries.example/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';
import { MARKER_PW, MARKER_USER, assertFillMarkers } from './signInFill.marker.helpers';

describe('fillSignInPage markers aeries password step', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('marker strings stay in table boxes only', () => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-password-step.html');
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: MARKER_USER,
      password: MARKER_PW,
      expectedOrigin: 'https://demo.aeries.example',
    });
    expect(result.done).toBe('pressed-submit');
    assertFillMarkers(SIGN_IN_TABLES.aeries, result);
  });
});
