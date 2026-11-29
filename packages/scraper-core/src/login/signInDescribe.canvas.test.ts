/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.instructure.example/login/canvas"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('describeSignInPage canvas', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('saved canvas page is password-form', () => {
    document.documentElement.innerHTML = loadLoginFixture('canvas.html');
    expect(describeSignInPage(SIGN_IN_TABLES.canvas).kind).toBe('password-form');
  });
});
