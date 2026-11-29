import { PAGE_FN_SOURCES } from '../page-fns/pageFns.generated';

const FORBIDDEN = [
  'console.',
  'fetch(',
  'XMLHttpRequest',
  'sendBeacon',
  'localStorage',
  'sessionStorage',
  'document.cookie',
  'postMessage',
] as const;

describe('login page function sources', () => {
  it.each(['login.describeSignInPage', 'login.fillSignInPage'] as const)(
    '%s has no forbidden APIs in PAGE_FN_SOURCES',
    (id) => {
      const src = PAGE_FN_SOURCES[id];
      expect(src).toBeDefined();
      for (const token of FORBIDDEN) {
        expect(src).not.toContain(token);
      }
    }
  );
});
