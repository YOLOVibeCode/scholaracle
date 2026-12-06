/**
 * Settings: the time of the daily text summary, shown to a person with texts on.
 *
 * @jest-environment jsdom
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

function account(sms: boolean, textSummaryTime?: string): unknown {
  return {
    profile: {
      name: 'A Parent',
      email: 'parent@example.com',
      phone: '(512) 555-0100',
      smsConsent: true,
      oauthProviders: [],
    },
    notifications: {
      push: true,
      email: true,
      sms,
      ...(textSummaryTime !== undefined ? { textSummaryTime } : {}),
    },
    alerts: { gradeDrop: 5, daysBeforeDeadline: 2, lowGradeThreshold: 80 },
    timezone: 'America/Chicago',
  };
}

async function openSettings(sms: boolean, textSummaryTime?: string): Promise<void> {
  (settingsApi.load as jest.Mock).mockResolvedValue(account(sms, textSummaryTime));
  render(<SettingsPage />);
  await waitFor(() => expect(screen.getByTestId('settings-loaded')).toBeTruthy());
}

const timeField = (): HTMLInputElement | null => screen.queryByTestId('input-text-summary-time');

async function saved(): Promise<Record<string, unknown>> {
  fireEvent.submit(screen.getByTestId('settings-form'));
  await waitFor(() => expect(settingsApi.update).toHaveBeenCalledTimes(1));
  return (settingsApi.update as jest.Mock).mock.calls[0][0].notifications as Record<string, unknown>;
}

describe('Settings: text summary time', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (settingsApi.update as jest.Mock).mockResolvedValue(true);
    (consentsApi.get as jest.Mock).mockResolvedValue({ serverAi: false });
    (consentsApi.setServerAi as jest.Mock).mockResolvedValue({ serverAi: false });
  });

  it('is shown only while texts are on', async () => {
    await openSettings(false);
    expect(timeField()).toBeNull();

    fireEvent.click(screen.getByTestId('toggle-sms'));

    expect(timeField()).not.toBeNull();
  });

  it('shows 16:00 for a person who never picked a time', async () => {
    await openSettings(true);
    expect(timeField()?.value).toBe('16:00');
  });

  it('shows and saves the time the person picks', async () => {
    await openSettings(true, '17:30');
    expect(timeField()?.value).toBe('17:30');

    fireEvent.change(timeField()!, { target: { value: '15:15' } });

    expect(await saved()).toMatchObject({ sms: true, textSummaryTime: '15:15' });
  });

  it('does not send a cleared time', async () => {
    await openSettings(true, '17:30');

    fireEvent.change(timeField()!, { target: { value: '' } });

    expect(await saved()).not.toHaveProperty('textSummaryTime');
  });
});
