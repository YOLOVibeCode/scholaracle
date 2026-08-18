/**
 * SOURCE_INVITE.md §8.1
 */

import { isInstallSourceDeepLink, parseInstallSourceToken } from './installSourceDeepLink';

const AMY_TOKEN = 'ab'.repeat(32);

describe('installSourceDeepLink', () => {
  it.each([
    [`scholarmancy://install-source?t=${AMY_TOKEN}`, AMY_TOKEN],
    [`scholarmancy:install-source?t=${AMY_TOKEN}`, AMY_TOKEN],
    [`scholarmancy:///install-source?t=${AMY_TOKEN}`, AMY_TOKEN],
    [`  SCHOLARMANCY://install-source?t=${AMY_TOKEN}  `, AMY_TOKEN],
    [`scholarmancy://install-source/?t=${AMY_TOKEN}`, AMY_TOKEN],
  ])('parses token from %s', (url, expected) => {
    expect(isInstallSourceDeepLink(url)).toBe(true);
    expect(parseInstallSourceToken(url)).toBe(expected);
  });

  it.each([
    ['scholarmancy://demo', null],
    ['scholarmancy://diag', null],
    [`https://api.example/install-source?t=${AMY_TOKEN}`, null],
    ['scholarmancy://install-source', null],
    ['scholarmancy://install-source?t=abc', null],
    [`scholarmancy://install-source?t=${AMY_TOKEN}&password=x`, AMY_TOKEN],
    [null, null],
    [undefined, null],
    ['not a url', null],
  ])('%s -> token %s', (url, expected) => {
    if (expected === null) {
      if (typeof url === 'string' && url.startsWith('scholarmancy://install-source')) {
        expect(isInstallSourceDeepLink(url)).toBe(true);
      }
      expect(parseInstallSourceToken(url)).toBeNull();
    } else {
      expect(parseInstallSourceToken(url)).toBe(expected);
    }
  });

  it('does not throw on garbage', () => {
    expect(parseInstallSourceToken('::::')).toBeNull();
  });
});
