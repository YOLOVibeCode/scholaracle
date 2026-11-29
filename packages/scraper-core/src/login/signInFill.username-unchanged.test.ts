/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.aeries.example/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

const USER = 'parent@example.invalid';

describe('fillSignInPage skips username write when unchanged', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('does not dispatch input/change on username when value already matches', () => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-password-step.html');
    const user = document.getElementById('portalAccountUsername') as HTMLInputElement;
    const pass = document.getElementById('portalAccountPassword') as HTMLInputElement;
    user.value = USER;
    const userEvents: string[] = [];
    const passEvents: string[] = [];
    for (const type of ['input', 'change'] as const) {
      user.addEventListener(type, () => {
        userEvents.push(type);
      });
      pass.addEventListener(type, () => {
        passEvents.push(type);
      });
    }
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: USER,
      password: 'new-password',
      expectedOrigin: 'https://demo.aeries.example',
    });
    expect(result).toEqual({ done: 'pressed-submit' });
    expect(userEvents).toEqual([]);
    expect(passEvents).toEqual(expect.arrayContaining(['input', 'change']));
  });
});
