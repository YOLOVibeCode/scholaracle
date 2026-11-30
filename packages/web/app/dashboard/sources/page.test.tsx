/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import SourcesPage from './page';
import { householdApi } from '@/lib/api/household';
import type { IHouseholdSourcesResponse } from '@scholaracle/contracts';

jest.mock('@/lib/api/household', () => ({
  householdApi: { getSources: jest.fn() },
}));

jest.mock('@/components/dashboard/students/ConnectSourceWizard', () => ({
  ConnectSourceWizard: ({ open, studentId }: { open: boolean; studentId: string }) =>
    open ? <div data-testid="connect-wizard">{studentId}</div> : null,
}));

jest.mock('@/components/dashboard/integrations/ReconciliationCard', () => ({
  ReconciliationCard: () => <div data-testid="reconciliation-card" />,
}));

jest.mock('@/components/dashboard/integrations/SelfHostedScraperCard', () => ({
  SelfHostedScraperCard: () => <div data-testid="self-hosted-card" />,
}));

const getSources = householdApi.getSources as jest.MockedFunction<typeof householdApi.getSources>;

const BODY: IHouseholdSourcesResponse = {
  children: [
    {
      studentId: 'kai-id',
      name: 'Kai',
      canManage: true,
      viewers: [{ userId: 'p', name: 'Priya', access: 'owner' }],
      sources: [
        {
          sourceId: 'src-aeries',
          provider: 'aeries',
          displayName: 'Aeries (district)',
          kind: 'gradebook',
          status: 'active',
          needsSignIn: false,
          lastSuccessAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
          lastSyncedByName: 'Priya',
          dataTypes: ['grades'],
        },
      ],
    },
    {
      studentId: 'noor-id',
      name: 'Noor',
      canManage: false,
      viewers: [{ userId: 'p', name: 'Priya', access: 'owner' }],
      sources: [
        {
          sourceId: 'src-skyward',
          provider: 'skyward',
          displayName: 'Skyward (district)',
          kind: 'gradebook',
          status: 'error',
          needsSignIn: true,
          dataTypes: ['grades'],
        },
      ],
    },
  ],
  logins: [
    {
      portalAccountId: 'pa-aeries',
      provider: 'aeries',
      displayName: 'Aeries login',
      children: [{ studentId: 'kai-id', name: 'Kai' }],
    },
  ],
};

describe('Sources page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getSources.mockResolvedValue(BODY);
  });

  it('lists children down the side and gradebook across, with connect only for admins', async () => {
    render(<SourcesPage />);
    expect(await screen.findByTestId('sources-grid')).toHaveTextContent('Gradebook');
    expect(screen.getByTestId('sources-grid')).toHaveTextContent('School messages');
    expect(screen.getByTestId('sources-child-kai-id')).toHaveTextContent('Aeries (district)');
    expect(screen.getByTestId('button-connect-kai-id')).toBeInTheDocument();
    expect(screen.queryByTestId('button-connect-noor-id')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-pa-aeries')).toHaveTextContent('Kai');
    expect(screen.queryByText('Noor')).toBeInTheDocument();
  });

  it('shows needs sign-in on a phone when the API says so', async () => {
    render(<SourcesPage />);
    expect(await screen.findByTestId('sources-grid')).toBeInTheDocument();
    expect(screen.getByTestId('source-cell-src-skyward')).toHaveTextContent(
      'Needs sign-in on a phone'
    );
    expect(screen.getByTestId('source-cell-src-aeries')).not.toHaveTextContent(
      'Needs sign-in on a phone'
    );
  });
});
