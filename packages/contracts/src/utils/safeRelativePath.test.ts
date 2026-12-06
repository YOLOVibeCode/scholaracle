import { MAX_RELATIVE_PATH_LENGTH, isSafeRelativePath } from './safeRelativePath';

describe('isSafeRelativePath', () => {
  it.each([
    '/',
    '/dashboard',
    '/dashboard/students/abc?board=needs_attention#action-board',
    '/studio/assignments/unit%202%2Fquiz',
    '/magic?token=abc_-123&redirect=%2Fdashboard',
    '/.well-known/assetlinks.json',
  ])('accepts a path on this site: %s', (path) => {
    expect(isSafeRelativePath(path)).toBe(true);
  });

  it.each([
    ['an absolute URL', 'https://evil.example/dashboard'],
    ['an http URL', 'http://evil.example'],
    ['a protocol-relative URL', '//evil.example'],
    ['a protocol-relative URL with a path', '//evil.example/dashboard'],
    ['javascript:', 'javascript:alert(1)'],
    ['JavaScript: in mixed case', 'JaVaScRiPt:alert(1)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['a leading backslash', '/\\evil.example'],
    ['a backslash later on', '/dashboard\\..\\..\\evil'],
    ['a bare word', 'dashboard'],
    ['the empty string', ''],
    ['a tab browsers would drop', '/\t/evil.example'],
    ['a newline browsers would drop', '/\n/evil.example'],
    ['a space', '/dash board'],
    ['a NUL byte', '/dashboard\u0000'],
    ['a dot-dot segment', '/dashboard/../admin'],
    ['an encoded dot-dot segment', '/dashboard/%2e%2e/admin'],
    ['an encoded dot-dot segment in capitals', '/%2E%2E/admin'],
    ['a dot segment', '/./dashboard'],
    ['a trailing dot-dot', '/dashboard/..'],
  ])('refuses %s', (_label, path) => {
    expect(isSafeRelativePath(path)).toBe(false);
  });

  it('refuses what is not a string', () => {
    expect(isSafeRelativePath(undefined)).toBe(false);
    expect(isSafeRelativePath(null)).toBe(false);
    expect(isSafeRelativePath(42)).toBe(false);
    expect(isSafeRelativePath(['/dashboard'])).toBe(false);
  });

  it('refuses a path longer than the cap', () => {
    expect(isSafeRelativePath(`/${'a'.repeat(MAX_RELATIVE_PATH_LENGTH - 1)}`)).toBe(true);
    expect(isSafeRelativePath(`/${'a'.repeat(MAX_RELATIVE_PATH_LENGTH)}`)).toBe(false);
  });

  it('only looks for dot segments in the path, not in the query', () => {
    expect(isSafeRelativePath('/search?q=../x')).toBe(true);
  });
});
