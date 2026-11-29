/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://demo.aeries.example/student/LoginParent.aspx"}
 */
import { SIGN_IN_TABLES } from './signInTables';
import { fillSignInPage } from './signInPageFns';
import { installLoginTestLayout, restoreLoginTestLayout } from './loginTestLayout';
import { loadLoginFixture } from './loadLoginFixture';

const ORIGIN = 'https://demo.aeries.example';
const USER = 'parent@example.invalid';
const PASS = 'secret-pass';

function trackClicks(): Map<Element, number> {
  const counts = new Map<Element, number>();
  for (const el of document.querySelectorAll('button, a[role="button"], input[type="submit"]')) {
    const node = el as HTMLElement;
    const prior = node.onclick;
    node.addEventListener('click', () => {
      counts.set(el, (counts.get(el) ?? 0) + 1);
    });
    if (prior) void prior;
  }
  return counts;
}

describe('fillSignInPage aeries', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  afterEach(() => {
    document.documentElement.innerHTML = '<head></head><body></body>';
  });

  it('username step presses Next once and never writes password', () => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-username-step.html');
    const clicks = trackClicks();
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: USER,
      password: PASS,
      expectedOrigin: ORIGIN,
    });
    expect(result).toEqual({ done: 'pressed-next' });
    expect((document.getElementById('portalAccountUsername') as HTMLInputElement).value).toBe(USER);
    expect(clicks.get(document.getElementById('next')!) ?? 0).toBe(1);
    expect(clicks.get(document.getElementById('LoginButton')!) ?? 0).toBe(0);
    const markerInDoc = Array.from(document.querySelectorAll('input')).some((el) =>
      el.value.includes(PASS)
    );
    expect(markerInDoc).toBe(false);
  });

  it('password step presses LoginButton once', () => {
    document.documentElement.innerHTML = loadLoginFixture('aeries-password-step.html');
    const clicks = trackClicks();
    const result = fillSignInPage({
      table: SIGN_IN_TABLES.aeries,
      username: USER,
      password: PASS,
      expectedOrigin: ORIGIN,
    });
    expect(result).toEqual({ done: 'pressed-submit' });
    expect(clicks.get(document.getElementById('LoginButton')!) ?? 0).toBe(1);
    expect(clicks.get(document.getElementById('next')!) ?? 0).toBe(0);
    expect((document.getElementById('portalAccountPassword') as HTMLInputElement).value).toBe(PASS);
  });
});
