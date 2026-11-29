/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.aeries.example/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('describeSignInPage on saved pages', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  afterEach(() => {
    document.documentElement.innerHTML = '<head></head><body></body>';
  });

  it('aeries username step is username-step', () => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-username-step.html');
    const state = describeSignInPage(SIGN_IN_TABLES.aeries);
    expect(state.kind).toBe('username-step');
  });

  it('aeries password step is password-form', () => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-password-step.html');
    const state = describeSignInPage(SIGN_IN_TABLES.aeries);
    expect(state.kind).toBe('password-form');
  });
});
