/**
 * Settings, #phone: the sign-in and invitation emails and the dashboard's "Get a text each
 * school day" card link to /dashboard/settings#phone. That section holds the mobile number and
 * the text opt-in, and the page brings it into view once the settings are shown.
 *
 * @jest-environment jsdom
 */

import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { TEXTS_SETTINGS_ANCHOR, TEXTS_SETTINGS_PATH } from '@scholaracle/contracts';
import SettingsPage from './page';
import { settingsApi } from '@/lib/api/settings';
import { consentsApi } from '@/lib/api/consents';

jest.mock('@/lib/api/settings');
jest.mock('@/lib/api/consents');
jest.mock('@/components/settings/StudentLoginsSection', () => ({
  StudentLoginsSection: () => null,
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

const ACCOUNT = {
  profile: {
    name: 'A Parent',
    email: 'parent@example.com',
    phone: '',
    smsConsent: false,
    oauthProviders: [],
  },
  notifications: { push: true, email: true, sms: false },
  alerts: { gradeDrop: 5, daysBeforeDeadline: 2, lowGradeThreshold: 80 },
  timezone: 'America/Chicago',
};

async function openSettings(hash: string): Promise<void> {
  window.history.replaceState(null, '', `/dashboard/settings${hash}`);
  render(<SettingsPage />);
  await waitFor(() => expect(screen.getByTestId('settings-loaded')).toBeTruthy());
}

describe('Settings #phone', () => {
  const scrollIntoView = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    Element.prototype.scrollIntoView = scrollIntoView;
    (consentsApi.get as jest.Mock).mockResolvedValue({ serverAi: false });
  });

  afterAll(() => {
    window.history.replaceState(null, '', '/');
  });

  it('is the section with the mobile number and the text opt-in', async () => {
    (settingsApi.load as jest.Mock).mockResolvedValue(ACCOUNT);
    await openSettings('');

    expect(TEXTS_SETTINGS_PATH).toBe(`/dashboard/settings#${TEXTS_SETTINGS_ANCHOR}`);
    const section = document.getElementById(TEXTS_SETTINGS_ANCHOR);
    expect(section).not.toBeNull();
    expect(section).toBe(screen.getByTestId('settings-phone-section'));
    expect(section!.contains(screen.getByTestId('settings-profile-phone'))).toBe(true);
    expect(section!.contains(screen.getByTestId('sms-consent-checkbox'))).toBe(true);
    // Clear of the header when scrolled to.
    expect(section!.className.split(/\s+/)).toContain('scroll-mt-20');
  });

  it('says plainly what the number and the box are for, and that Save keeps them', async () => {
    (settingsApi.load as jest.Mock).mockResolvedValue(ACCOUNT);
    await openSettings('');

    const field = screen.getByLabelText('Mobile number');
    expect(field).toBe(screen.getByTestId('settings-profile-phone'));
    const hintId = field.getAttribute('aria-describedby');
    expect(hintId).toBe('profile-phone-hint');
    expect(document.getElementById(hintId!)).toHaveTextContent(
      "For a short text each school day with what's missing: add your mobile number, tick the box below, then press Save at the bottom of the page."
    );
  });

  it('brings the section into view once the settings are shown, when the link says #phone', async () => {
    (settingsApi.load as jest.Mock).mockResolvedValue(ACCOUNT);
    await openSettings('#phone');

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById(TEXTS_SETTINGS_ANCHOR));
  });

  it('does not scroll without the #phone link', async () => {
    (settingsApi.load as jest.Mock).mockResolvedValue(ACCOUNT);
    await openSettings('');

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('does not scroll to a section it is not showing (the load failed)', async () => {
    (settingsApi.load as jest.Mock).mockRejectedValue(new Error('offline'));
    await openSettings('#phone');

    expect(screen.getByTestId('settings-load-failed')).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
