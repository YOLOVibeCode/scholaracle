/**
 * /get-app must only offer a download that exists. On 25 Nov 2026 both of its
 * buttons led to store listings that answered 404.
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import GetAppPage from './page';
import { appDownloads } from '@/lib/app-downloads';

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

/**
 * Listings that do not exist yet. Remove a line on the day that listing is
 * live and `APP_DOWNLOADS` points at it.
 */
const LISTINGS_NOT_LIVE = ['apps.apple.com/app/scholarmancy'];

function allHrefs(): string[] {
  return Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? '');
}

const LANE_ENV = 'NEXT_PUBLIC_APP_LANE';

describe('GetAppPage', () => {
  afterEach(() => {
    delete process.env[LANE_ENV];
  });

  it.each(['production', 'tester'])(
    'on the %s site, does not link to a store listing that is not live',
    (lane) => {
      process.env[LANE_ENV] = lane;
      render(<GetAppPage />);

      for (const listing of LISTINGS_NOT_LIVE) {
        expect(allHrefs().filter((href) => href.includes(listing))).toEqual([]);
      }
    }
  );

  it('keeps the public Google Play app, which talks to the real server, off the test site', () => {
    process.env[LANE_ENV] = 'tester';
    render(<GetAppPage />);

    expect(allHrefs().filter((href) => href.includes('play.google.com'))).toEqual([]);
  });

  describe('on the real site', () => {
    it('offers no iPhone download, and never the TestFlight link of the test site', () => {
      render(<GetAppPage />);

      expect(screen.queryByTestId('link-get-app-ios')).not.toBeInTheDocument();
      expect(screen.getByTestId('notice-get-app-ios')).toHaveTextContent(
        'The iPhone app is not in the App Store yet.'
      );
      expect(allHrefs().filter((href) => href.includes('testflight.apple.com'))).toEqual([]);
    });

    it('links to the Android app on Google Play, which anyone can install', () => {
      render(<GetAppPage />);

      const android = appDownloads('production').android;
      expect(android).not.toBeNull();
      expect(screen.getByTestId('link-get-app-android')).toHaveAttribute('href', android?.url);
      expect(screen.getByTestId('link-get-app-android')).toHaveTextContent(android?.label ?? '');
      expect(screen.getByText(android?.hint ?? '')).toBeInTheDocument();
      expect(screen.queryByTestId('notice-get-app-android')).not.toBeInTheDocument();
    });
  });

  describe('on the test site', () => {
    beforeEach(() => {
      process.env[LANE_ENV] = 'tester';
    });

    it('links to the iPhone test version, and says it is one', () => {
      render(<GetAppPage />);

      const ios = appDownloads('tester').ios;
      expect(ios).not.toBeNull();
      expect(screen.getByTestId('link-get-app-ios')).toHaveAttribute('href', ios?.url);
      expect(screen.getByTestId('link-get-app-ios')).toHaveTextContent('test version');
      expect(screen.getByText(ios?.hint ?? '')).toBeInTheDocument();
    });

    it('offers no Android download before the Play test link works', () => {
      render(<GetAppPage />);

      expect(screen.queryByTestId('link-get-app-android')).not.toBeInTheDocument();
      expect(screen.getByTestId('notice-get-app-android')).toBeInTheDocument();
    });
  });

  it('keeps the way back to the website', () => {
    render(<GetAppPage />);

    expect(screen.getByTestId('link-get-app-sign-in')).toHaveAttribute('href', '/login');
  });
});
