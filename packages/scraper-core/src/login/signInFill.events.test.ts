/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.instructure.example/login/canvas"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

describe('fillSignInPage events', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('dispatches bubbling input and change on username and password', () => {
    document.documentElement.innerHTML = loadLoginFixture('canvas.html');
    const user = document.getElementById('pseudonym_session_unique_id') as HTMLInputElement;
    const pass = document.getElementById('pseudonym_session_password') as HTMLInputElement;
    const seen: string[] = [];
    for (const el of [user, pass]) {
      for (const type of ['input', 'change'] as const) {
        el.addEventListener(type, () => {
          seen.push(`${el.id}:${type}`);
        });
      }
    }
    fillSignInPage({
      table: SIGN_IN_TABLES.canvas,
      username: 'u',
      password: 'p',
      expectedOrigin: 'https://demo.instructure.example',
    });
    expect(seen).toEqual(
      expect.arrayContaining([
        'pseudonym_session_unique_id:input',
        'pseudonym_session_unique_id:change',
        'pseudonym_session_password:input',
        'pseudonym_session_password:change',
      ])
    );
  });
});
