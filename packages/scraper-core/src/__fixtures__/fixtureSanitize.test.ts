/**
 * Synthetic fixtures must not contain known real-district markers from production captures.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const FORBIDDEN_SUBSTRINGS: readonly string[] = [
  'LAKE DALLAS',
  'KELLER ISD',
  'KELLER HIGH',
  'FRISCO ISD',
  'ALLEN ISD',
  'PLANO ISD',
];

const LOGIN_FORBIDDEN = ['keller', 'lake dallas', 'lakedallas', 'ldisd', 'kellerisd'] as const;

function walk(dir: string, acc: string[]): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(html|json|txt|csv)$/i.test(name)) acc.push(p);
  }
}

function loginViolations(text: string, file: string): string[] {
  const lower = text.toLowerCase();
  const violations: string[] = [];
  for (const bad of LOGIN_FORBIDDEN) {
    if (lower.includes(bad)) violations.push(`${file}: contains "${bad}"`);
  }
  if (lower.includes('data-captured-hidden')) {
    violations.push(`${file}: contains data-captured-hidden`);
  }
  if (/<script/i.test(text)) {
    violations.push(`${file}: contains <script`);
  }
  const hiddenValue = /<input[^>]*type\s*=\s*["']?hidden["']?[^>]*value\s*=\s*["'][^"']+["']/i;
  if (hiddenValue.test(text)) {
    violations.push(`${file}: hidden input with non-empty value`);
  }
  return violations;
}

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
      violations.push(...loginViolations(text, file));
    }
    expect(violations).toEqual([]);
  });
});
