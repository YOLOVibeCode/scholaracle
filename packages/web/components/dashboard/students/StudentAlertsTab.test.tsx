/**
 * A child's Alerts tab: how the signed-in adult hears about this child, then the recent alerts.
 * The old per-student "custom settings" (thresholds, frequency) are gone: nothing read them.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { StudentAlertsTab } from './StudentAlertsTab';
import { studentsApi } from '@/lib/api/students';

jest.mock('@/lib/api/students');
jest.mock('./MyChildAlertsCard', () => ({
  MyChildAlertsCard: ({ studentName, access }: { studentName: string; access: string }) => (
    <div data-testid="my-child-alerts-card">
      {studentName} · {access}
    </div>
  ),
}));

describe('StudentAlertsTab', () => {
  beforeEach(() => {
    (studentsApi.getAlerts as jest.Mock).mockResolvedValue([]);
  });

  it('puts "How you hear" first, then the recent alerts, and no per-student overrides', async () => {
    render(
      <StudentAlertsTab
        studentId="s-maya"
        studentName="Maya"
        access="member"
        viewer={{ userId: 'u-1', email: 'a@example.com' }}
      />
    );

    expect(screen.getByTestId('my-child-alerts-card')).toHaveTextContent('Maya · member');
    expect(await screen.findByTestId('empty-alerts')).toBeInTheDocument();
    expect(screen.queryByTestId('alert-overrides-card')).not.toBeInTheDocument();
    expect(screen.queryByText(/custom settings/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/threshold/i)).not.toBeInTheDocument();
  });

  it('waits for the viewer’s access before showing their alert settings', async () => {
    render(<StudentAlertsTab studentId="s-maya" studentName="Maya" viewer={null} />);

    expect(screen.queryByTestId('my-child-alerts-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-alerts')).toBeInTheDocument();
    expect(await screen.findByTestId('empty-alerts')).toBeInTheDocument();
  });
});
