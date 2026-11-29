/**
 * Synthetic fixtures must not contain known real-district markers from production captures.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { hiddenInputNonemptyViolations, loginFixtureViolations } from './loginFixtureViolations';

const FORBIDDEN_SUBSTRINGS: readonly string[] = [
  'LAKE DALLAS',
  'KELLER ISD',
  'KELLER HIGH',
  'FRISCO ISD',
  'ALLEN ISD',
  'PLANO ISD',
];

function walk(dir: string, acc: string[]): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(html|json|txt|csv)$/i.test(name)) acc.push(p);
  }
}

describe('hidden input value check', () => {
  it('flags non-empty hidden values regardless of attribute order', () => {
    expect(hiddenInputNonemptyViolations('<input type="hidden" value="x">')).toEqual([
      'hidden input with non-empty value',
    ]);
    expect(hiddenInputNonemptyViolations('<input value="y" type="hidden">')).toEqual([
      'hidden input with non-empty value',
    ]);
    expect(hiddenInputNonemptyViolations('<input type="hidden" value="">')).toEqual([]);
    expect(hiddenInputNonemptyViolations('<input value="" type="hidden">')).toEqual([]);
  });
});

describe('fixture replay sanitization', () => {
  it('fixtures under __fixtures__ contain no forbidden district markers', () => {
    const root = join(__dirname);
    const files: string[] = [];
    for (const sub of ['aeries', 'skyward', 'canvas']) {
      walk(join(root, sub), files);
    }
    expect(files.length).toBeGreaterThan(0);
    const violations: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const bad of FORBIDDEN_SUBSTRINGS) {
        if (text.includes(bad)) violations.push(`${file}: contains "${bad}"`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('login fixtures are trimmed and anonymized', () => {
    const loginDir = join(__dirname, 'login');
    const files: string[] = [];
    walk(loginDir, files);
    expect(files.length).toBeGreaterThan(0);
    const violations: string[] = [];
    for (const file of files) {
      if (!file.endsWith('.html')) continue;
      const text = readFileSync(file, 'utf8');
      violations.push(...loginFixtureViolations(text, file));
    }
    expect(violations).toEqual([]);
  });
});
