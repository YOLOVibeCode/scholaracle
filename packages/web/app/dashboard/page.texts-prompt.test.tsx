/**
 * The first page after sign-in asks a parent without texts on for a mobile number: one calm
 * card under the header, for the owner of a child and for an adult a child is shared with.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import DashboardPage from './page';
import { dashboardApi } from '@/lib/api/dashboard';
import { studentsApi } from '@/lib/api/students';
import { settingsApi } from '@/lib/api/settings';

jest.mock('@/lib/api/dashboard', () => ({ dashboardApi: { getStats: jest.fn() } }));
jest.mock('@/lib/api/students', () => ({
  studentsApi: { getAll: jest.fn(), getGrades: jest.fn() },
}));
jest.mock('@/lib/api/settings', () => ({
  settingsApi: { get: jest.fn(), update: jest.fn().mockResolvedValue(true) },
}));
jest.mock('@/components/dashboard/StudentGradeStripRow', () => ({
  StudentGradeStripRow: () => null,
}));
jest.mock('@/components/dashboard/HouseholdActionBoards', () => ({
  HouseholdActionBoards: () => null,
}));
jest.mock('@/components/dashboard/AddStudentWizard', () => ({ AddStudentWizard: () => null }));
jest.mock('@/components/dashboard/SetPasswordBanner', () => ({ SetPasswordBanner: () => null }));
jest.mock('@/components/dashboard/sharing/PendingInvitesBanner', () => ({
  PendingInvitesBanner: () => null,
}));
jest.mock('@/components/dashboard/sharing/ShareDialog', () => ({ ShareDialog: () => null }));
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

function child(id: string, access: 'owner' | 'member') {
  return { id, userId: 'u-owner', name: `Child ${id}`, grade: '8', access, peopleCount: 2 };
}

function account(texts: { phone?: string; smsConsent?: boolean; sms?: boolean }) {
  return {
    dashboard: { gradeDisplay: 'letter' },
    notifications: { push: true, email: true, sms: texts.sms ?? false },
    alerts: { gradeDrop: 5, daysBeforeDeadline: 2, lowGradeThreshold: 80 },
    profile: {
      name: 'A Parent',
      email: 'parent@example.com',
      phone: texts.phone ?? '',
      smsConsent: texts.smsConsent ?? false,
      oauthProviders: [],
    },
  };
}

async function openDashboard(): Promise<void> {
  render(<DashboardPage />);
  await waitFor(() => expect(screen.getByTestId('dashboard-grade-summary')).toBeInTheDocument());
  await waitFor(() => expect(settingsApi.get).toHaveBeenCalled());
}

describe('Dashboard: "Get a text each school day"', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (dashboardApi.getStats as jest.Mock).mockResolvedValue({ recentAlerts: [] });
    (studentsApi.getGrades as jest.Mock).mockResolvedValue(null);
  });

  it('asks the owner of a child who has no number, under the header', async () => {
    (studentsApi.getAll as jest.Mock).mockResolvedValue([child('a', 'owner')]);
    (settingsApi.get as jest.Mock).mockResolvedValue(account({}));
    await openDashboard();

    const card = await screen.findByTestId('texts-prompt-card');
    expect(screen.getByTestId('texts-prompt-add-number')).toHaveAttribute(
      'href',
      '/dashboard/settings#phone'
    );
    // Before the grade summary, not in a dialog.
    const summary = screen.getByTestId('dashboard-grade-summary');
    expect(card.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks an adult a child is shared with, whose texts are not on', async () => {
    (studentsApi.getAll as jest.Mock).mockResolvedValue([child('b', 'member')]);
    (settingsApi.get as jest.Mock).mockResolvedValue(account({ phone: '+15125550100' }));
    await openDashboard();

    expect(await screen.findByTestId('texts-prompt-card')).toBeInTheDocument();
  });

  it('does not ask a parent whose texts are on', async () => {
    (studentsApi.getAll as jest.Mock).mockResolvedValue([child('a', 'owner')]);
    (settingsApi.get as jest.Mock).mockResolvedValue(
      account({ phone: '+15125550100', smsConsent: true, sms: true })
    );
    await openDashboard();

    expect(screen.queryByTestId('texts-prompt-card')).toBeNull();
  });

  it('does not ask an account with no child yet (the welcome card is there instead)', async () => {
    (studentsApi.getAll as jest.Mock).mockResolvedValue([]);
    (settingsApi.get as jest.Mock).mockResolvedValue(account({}));
    await openDashboard();

    await waitFor(() => expect(screen.getByTestId('onboarding-banner')).toBeInTheDocument());
    expect(screen.queryByTestId('texts-prompt-card')).toBeNull();
  });
});
