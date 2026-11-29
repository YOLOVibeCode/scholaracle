/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.aeries.example/"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { describeSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';

describe('describeSignInPage other states', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('two visible password boxes is new-password', () => {
    document.body.innerHTML =
      '<input type="password" id="a"><input type="password" id="b" class="extra">';
    expect(describeSignInPage(SIGN_IN_TABLES.canvas).kind).toBe('new-password');
  });

  it('one visible password not in the table is unknown-form', () => {
    document.body.innerHTML = '<input type="password" id="not-canvas">';
    expect(describeSignInPage(SIGN_IN_TABLES.canvas).kind).toBe('unknown-form');
  });

  it('password selector matches two nodes with one visible is unknown-form', () => {
    document.body.innerHTML =
      '<input type="password" id="pseudonym_session_password"><input type="password" id="pseudonym_session_password" style="display:none">';
    expect(describeSignInPage(SIGN_IN_TABLES.canvas).kind).toBe('unknown-form');
  });

  it('no sign-in controls is not-sign-in', () => {
    document.body.innerHTML = '<nav>Gradebook</nav>';
    expect(describeSignInPage(SIGN_IN_TABLES.canvas).kind).toBe('not-sign-in');
  });
});
