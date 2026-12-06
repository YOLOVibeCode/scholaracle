/**
 * Settings keeps no second history of what was sent: one line points to Messages, where every
 * email, text and app notification sent to this adult is listed.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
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
  notifications: { push: true, email: true, sms: false, tone: 'casual', frequency: 'minimal' },
  alerts: { gradeDrop: 5, daysBeforeDeadline: 2, lowGradeThreshold: 80 },
  timezone: 'America/Chicago',
};

describe('Settings and the history of what was sent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (settingsApi.load as jest.Mock).mockResolvedValue(ACCOUNT);
    (consentsApi.get as jest.Mock).mockResolvedValue({ serverAi: false });
  });

  it('links to Messages instead of listing notifications itself', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByTestId('settings-loaded')).toBeTruthy());

    expect(screen.getByTestId('link-messages')).toHaveAttribute('href', '/dashboard/messages');
    expect(screen.getByTestId('messages-link-card')).toHaveTextContent(
      'Every email, text and app notification we sent you is in Messages.'
    );
    expect(screen.queryByTestId('notification-history')).not.toBeInTheDocument();
    expect(screen.queryByText('Notification History')).not.toBeInTheDocument();
  });
});
