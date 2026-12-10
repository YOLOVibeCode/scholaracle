/**
 * /magic on a phone tries the app, then tells the parent what to do if the app
 * is not installed. It must not send them to a store listing that is not live.
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import MagicPage from './page';
import { appDownloads } from '@/lib/app-downloads';

const replace = jest.fn();
let params: Record<string, string> = {};

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace }),
  useSearchParams: () => ({
    get: (key: string) => params[key] ?? null,
  }),
}));
jest.mock('next/link', () => {
  return function MockLink({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [k: string]: unknown;
  }) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  };
});

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

const LISTINGS_NOT_LIVE = [
  'apps.apple.com/app/scholarmancy',
  'play.google.com/store/apps/details?id=com.scholarmancy.app',
];

function setUserAgent(userAgent: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
}

function allHrefs(): string[] {
  return Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? '');
}

/** Renders the page and lets the "is the app installed?" wait run out. */
function renderAndWaitForFallback(): void {
  render(<MagicPage />);
  act(() => {
    jest.advanceTimersByTime(1600);
  });
}

describe('MagicPage', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    replace.mockClear();
    params = { token: 'tok-123' };
    // jsdom logs "Not implemented: navigation" when the page tries scholarmancy://
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
    jest.useRealTimers();
  });

  it('sends a computer straight to the web sign-in', () => {
    setUserAgent(MAC);
    render(<MagicPage />);

    expect(replace).toHaveBeenCalledWith('/login?magic=tok-123');
  });

  describe('a link that opens a page (a short link from a text)', () => {
    const target = '/dashboard/students/abc?board=needs_attention#action-board';

    it.each([
      ['a computer', MAC],
      ['an iPhone', IPHONE],
      ['an Android phone', ANDROID],
    ])('on %s, signs in on the web and keeps the page to open', (_label, userAgent) => {
      setUserAgent(userAgent);
      params = { token: 'tok-123', redirect: target };
      renderAndWaitForFallback();

      expect(replace).toHaveBeenCalledWith(
        `/login?magic=tok-123&redirect=${encodeURIComponent(target)}`
      );
      // The app is never handed the token: it cannot open the page.
      expect(screen.queryByTestId('button-magic-open-app')).toBeNull();
    });

    it.each([
      ['an absolute URL', 'https://evil.example/x'],
      ['a protocol-relative URL', '//evil.example'],
      ['javascript:', 'javascript:alert(1)'],
      ['a backslash', '/\\evil.example'],
    ])('ignores a redirect that is %s', (_label, redirect) => {
      setUserAgent(MAC);
      params = { token: 'tok-123', redirect };
      render(<MagicPage />);

      expect(replace).toHaveBeenCalledWith('/login?magic=tok-123');
    });

    it('without a token, still goes on to sign in and back to the page', () => {
      setUserAgent(MAC);
      params = { redirect: '/dashboard/students/abc' };
      render(<MagicPage />);

      expect(replace).toHaveBeenCalledWith(
        `/login?redirect=${encodeURIComponent('/dashboard/students/abc')}`
      );
    });
  });

  it('on an iPhone on the real site, offers the web sign-in and no test download', () => {
    setUserAgent(IPHONE);
    renderAndWaitForFallback();

    expect(screen.queryByTestId('link-magic-get-app')).toBeNull();
    expect(allHrefs().filter((href) => href.includes('testflight.apple.com'))).toEqual([]);
    expect(screen.getByTestId('link-magic-continue-web')).toHaveAttribute(
      'href',
      '/login?magic=tok-123'
    );
  });

  it('on an iPhone on the test site, offers the test version', () => {
    process.env['NEXT_PUBLIC_APP_LANE'] = 'tester';
    try {
      setUserAgent(IPHONE);
      renderAndWaitForFallback();

      expect(screen.getByTestId('link-magic-get-app')).toHaveAttribute(
        'href',
        appDownloads('tester').ios?.url
      );
      expect(screen.getByTestId('link-magic-continue-web')).toHaveAttribute(
        'href',
        '/login?magic=tok-123'
      );
    } finally {
      delete process.env['NEXT_PUBLIC_APP_LANE'];
    }
  });

  it('on an Android phone without the app, offers the Play beta and the web sign-in', () => {
    setUserAgent(ANDROID);
    renderAndWaitForFallback();

    expect(screen.getByTestId('link-magic-get-app')).toHaveAttribute(
      'href',
      appDownloads('production').android?.url
    );
    expect(screen.getByTestId('link-magic-continue-web')).toHaveAttribute(
      'href',
      '/login?magic=tok-123'
    );
    // The link is single-use. Signing in on the web by itself could spend it
    // while the app, if it did open, is also using it.
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    ['iPhone', IPHONE],
    ['Android', ANDROID],
  ])('on %s, does not link to a store listing that is not live', (_name, userAgent) => {
    setUserAgent(userAgent);
    renderAndWaitForFallback();

    for (const listing of LISTINGS_NOT_LIVE) {
      expect(allHrefs().filter((href) => href.includes(listing))).toEqual([]);
    }
  });
});
