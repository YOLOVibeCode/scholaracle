/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://district.instructure.com/login/canvas"}
 */
import { SIGN_IN_TABLES } from '../login/signInTables';
import { describeSignInPage } from '../login/signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from '../login/loginTestLayout';
import { buildFakeCanvasPasswordPage, fakeCanvasEntryKind } from './fakePortalSignIn';

describe('fake Canvas portal vs Google SSO', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('sends the portal root to Google and keeps /login/canvas as the parent form', () => {
    expect(fakeCanvasEntryKind('/')).toBe('google');
    expect(fakeCanvasEntryKind('/login')).toBe('google');
    expect(fakeCanvasEntryKind('/login/canvas')).toBe('canvas-form');
  });

  it('classifies the fake /login/canvas page as a password form', () => {
    document.documentElement.innerHTML = buildFakeCanvasPasswordPage();
    expect(describeSignInPage(SIGN_IN_TABLES.canvas).kind).toBe('password-form');
  });
});
