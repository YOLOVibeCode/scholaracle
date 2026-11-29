import type { ISignInTable } from './signInTables';
import type { IFillSignInResult } from './signInPageFns';

export const MARKER_USER = 'marker-user-7f3a';
export const MARKER_PW = 'marker-PW-7f3a';

export function assertFillMarkers(
  table: ISignInTable,
  result: IFillSignInResult,
  opts?: { passwordMustAppear?: boolean }
): void {
  const mustHavePassword = opts?.passwordMustAppear !== false;
  const pwHolders = Array.from(document.querySelectorAll('input')).filter((el) =>
    el.value.includes(MARKER_PW)
  );
  if (mustHavePassword) {
    expect(pwHolders).toHaveLength(1);
    expect(document.querySelector(table.password)).toBe(pwHolders[0] ?? null);
  } else {
    expect(pwHolders).toHaveLength(0);
  }
  const userHolders = Array.from(document.querySelectorAll('input')).filter((el) =>
    el.value.includes(MARKER_USER)
  );
  if (mustHavePassword) {
    expect(userHolders).toHaveLength(1);
    expect(document.querySelector(table.username)).toBe(userHolders[0] ?? null);
  } else {
    expect(userHolders.length).toBeLessThanOrEqual(1);
    if (userHolders.length === 1) {
      expect(document.querySelector(table.username)).toBe(userHolders[0] ?? null);
    }
  }
  expect(JSON.stringify(result).includes(MARKER_PW)).toBe(false);
  expect(JSON.stringify(result).includes(MARKER_USER)).toBe(false);
}
