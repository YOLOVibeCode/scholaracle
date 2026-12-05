/**
 * Settings shows only controls that something on the server reads. The ones nothing read (the
 * account email and push switches, alert types and severities, grade thresholds, "smart
 * behaviour", tone, the daily digest time, the weekly digest) are gone, and a save leaves what
 * was stored for them as it was: they are not sent, or sent back as loaded.
 *
 * @jest-environment jsdom
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  notifications: {
    push: false,
    email: false,
    sms: false,
    tone: 'formal',
    frequency: 'balanced',
    digestSchedule: {
      daily: { enabled: true, time: '06:30' },
      weekly: { enabled: false, day: 'friday', time: '17:00' },
    },
  },
  alerts: {
    gradeDrop: 9,
    daysBeforeDeadline: 4,
    lowGradeThreshold: 70,
    prioritizeHighImpact: false,
    emphasizeWeakSubjects: false,
    celebrateWins: false,
    enabledTypes: { grade_drop: { enabled: false, severity: 'info' } },
  },
  timezone: 'America/Chicago',
};

async function openSettings(): Promise<void> {
  render(<SettingsPage />);
  await waitFor(() => expect(screen.getByTestId('settings-loaded')).toBeTruthy());
}

async function saveAndGetBody(): Promise<Record<string, Record<string, unknown>>> {
  fireEvent.submit(screen.getByTestId('settings-form'));
  await waitFor(() => expect(settingsApi.update).toHaveBeenCalledTimes(1));
  return (settingsApi.update as jest.Mock).mock.calls[0][0] as Record<
    string,
    Record<string, unknown>
  >;
}

describe('Settings: only controls that do something', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (settingsApi.load as jest.Mock).mockResolvedValue(ACCOUNT);
    (settingsApi.update as jest.Mock).mockResolvedValue(true);
    (settingsApi.getNotificationHistory as jest.Mock).mockResolvedValue([]);
    (consentsApi.get as jest.Mock).mockResolvedValue({ serverAi: false });
    (consentsApi.setServerAi as jest.Mock).mockResolvedValue({ serverAi: false });
  });

  it('shows none of the controls that nothing reads', async () => {
    await openSettings();

    for (const testId of [
      'toggle-email',
      'toggle-push',
      'input-grade-drop-threshold',
      'low-grade-threshold',
      'threshold-settings',
      'tone-options',
    ]) {
      expect(screen.queryByTestId(testId)).toBeNull();
    }
    for (const text of [
      /Email Notifications/,
      /Push Notifications/,
      /Alert Types/,
      /Smart Behavior/,
      /Weekly Digest/,
      /Custom Daily Digest/,
      /Grade Drop Threshold/,
      /Low Grade Threshold/,
      /Communication Style/,
    ]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(document.querySelector('#daily-time')).toBeNull();
    expect(document.querySelector('#weekly-day')).toBeNull();
    expect(document.querySelector('input[name="tone"]')).toBeNull();
    expect(screen.queryByRole('combobox', { name: /alert severity/i })).toBeNull();
  });

  it('keeps the controls that work: texts, quiet hours, the digest, batching, the deadline window', async () => {
    await openSettings();

    expect(screen.getByTestId('toggle-sms')).toBeTruthy();
    expect(screen.getAllByLabelText('Do Not Disturb').length).toBeGreaterThan(0);
    expect(screen.getByTestId('holiday-mode')).toBeTruthy();
    expect(screen.getByTestId('toggle-glance')).toBeTruthy();
    expect(screen.getAllByLabelText('Auto-Send Digests').length).toBeGreaterThan(0);
    expect(screen.getByTestId('toggle-hold-for-digest')).toBeTruthy();
    expect(screen.getByTestId('frequency-options')).toBeTruthy();
    expect((screen.getByTestId('days-before-deadline') as HTMLInputElement).value).toBe('4');
  });

  it('says where each child is set, and what quiet hours hold', async () => {
    await openSettings();

    const note = screen.getByTestId('settings-per-child-note');
    expect(note.textContent).toContain("How you hear about each child is set on that child's page");
    expect(within(note).getByRole('link').getAttribute('href')).toBe('/dashboard/students');
    expect(document.getElementById('quiet-hours')).not.toBeNull();
    expect(screen.getByTestId('quiet-hours-note').textContent).toContain(
      'Texts, email and push wait until quiet hours end.'
    );
  });

  it('labels the batching switch for what it does, and shows which emails wait only when it is on', async () => {
    await openSettings();

    expect(screen.getAllByLabelText('Hold alerts for my digest').length).toBeGreaterThan(0);
    expect(screen.getByTestId('frequency-hint').textContent).toBe(
      'Urgent alerts and good news are emailed at once; the rest wait for your digest.'
    );

    fireEvent.click(screen.getByTestId('toggle-hold-for-digest'));

    expect(screen.queryByTestId('frequency-options')).toBeNull();
  });

  it('a save leaves what is stored for the hidden fields alone', async () => {
    await openSettings();
    fireEvent.change(screen.getByTestId('days-before-deadline'), { target: { value: '5' } });

    const body = await saveAndGetBody();

    expect(body.alerts).toEqual({ daysBeforeDeadline: 5 });
    const notifications = body.notifications as Record<string, unknown>;
    expect(notifications).not.toHaveProperty('email');
    expect(notifications).not.toHaveProperty('push');
    expect(notifications).not.toHaveProperty('tone');
    expect(notifications.frequency).toBe('balanced');
    const digest = notifications.digestSchedule as Record<string, unknown>;
    expect(digest).not.toHaveProperty('weekly');
    // `daily` is saved whole: its time goes back exactly as it was loaded.
    expect(digest.daily).toEqual({ enabled: true, time: '06:30' });
  });
});
