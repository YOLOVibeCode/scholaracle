/**
 * @jest-environment jsdom
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { SIGN_IN_TABLES, type ISignInTable } from './signInTables';

const FIXTURE_DIR = join(__dirname, '..', '__fixtures__', 'login');

function selectorsFor(table: ISignInTable): string[] {
  const keys: (keyof ISignInTable)[] = ['username', 'password', 'submit', 'next', 'code'];
  return keys
    .filter((k) => k !== 'provider')
    .map((k) => table[k as 'username'])
    .filter((s): s is string => typeof s === 'string');
}

const fixtureByProvider: Record<string, string[]> = {
  aeries: ['aeries-username-step.html', 'aeries-password-step.html'],
  skyward: ['skyward.html'],
  canvas: ['canvas.html'],
  'parent-square': ['parent-square.html'],
};

describe('SIGN_IN_TABLES vs login fixtures', () => {
  for (const [provider, table] of Object.entries(SIGN_IN_TABLES)) {
    for (const file of fixtureByProvider[provider] ?? []) {
      it(`${provider} ${file}: each table selector matches exactly one element`, () => {
        const html = readFileSync(join(FIXTURE_DIR, file), 'utf8');
        document.documentElement.innerHTML = html;
        for (const sel of selectorsFor(table)) {
          expect(document.querySelectorAll(sel).length).toBe(1);
        }
      });
    }
  }
});
