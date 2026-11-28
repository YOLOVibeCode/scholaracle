/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { StudentDataSourcesTab } from './StudentDataSourcesTab';
import type { ISharingPerson } from '@scholaracle/contracts';
import { sourcesApi } from '@/lib/api/sources';
import { sharingApi } from '@/lib/api/sharing';

jest.mock('@/lib/api/sources', () => ({
  sourcesApi: {
    listForStudent: jest.fn(),
  },
}));

jest.mock('@/lib/api/sharing', () => ({
  sharingApi: {
    listPeople: jest.fn(),
  },
}));

const listMock = sourcesApi.listForStudent as jest.MockedFunction<typeof sourcesApi.listForStudent>;
const peopleMock = sharingApi.listPeople as jest.MockedFunction<typeof sharingApi.listPeople>;

describe('StudentDataSourcesTab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    peopleMock.mockResolvedValue([
      {
        role: 'parent',
        status: 'accepted',
        isOwner: true,
        isAdmin: true,
        name: 'Priya',
      } as ISharingPerson,
    ]);
  });

  it('shows Last sync from lastSuccessAt when present', async () => {
    const iso = '2026-03-10T15:30:00.000Z';
    listMock.mockResolvedValue([
      {
        id: 'src-1',
        pluginId: 'p',
        provider: 'canvas',
        displayName: 'Canvas',
        enabled: true,
        schedule: 'manual',
        dataTypes: ['grades'],
        status: 'active',
        lastSuccessAt: iso,
      },
    ]);

    render(<StudentDataSourcesTab studentId="stu-1" />);

    await waitFor(() => {
      expect(screen.getByTestId('source-desc-src-1')).toHaveTextContent('Last sync:');
    });
    expect(screen.getByTestId('source-desc-src-1').textContent).toContain(
      new Date(iso).toLocaleString()
    );
  });

  describe('members (sharing-spec §4.2: connect / credentials are owner and admin only)', () => {
    const source = {
      id: 'src-1',
      pluginId: 'p',
      provider: 'canvas',
      displayName: 'Canvas',
      enabled: true,
      schedule: 'manual',
      dataTypes: ['grades'],
      status: 'active',
      hasCredentials: true,
    } as const;

    it('hides connect, credentials and the integration management link for a member', async () => {
      listMock.mockResolvedValue([source]);
      render(<StudentDataSourcesTab studentId="stu-1" canManageSources={false} />);
      await screen.findByTestId('source-src-1');
      expect(screen.queryByTestId('link-integration-src-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('button-credentials-src-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('button-connect-source')).not.toBeInTheDocument();
      expect(screen.queryByTestId('button-connect-to-integration')).not.toBeInTheDocument();
      // Looking is fine: runs stay visible.
      expect(screen.getByTestId('button-view-runs-src-1')).toBeInTheDocument();
    });

    it('shows all of them by default (owner / admin)', async () => {
      listMock.mockResolvedValue([source]);
      render(<StudentDataSourcesTab studentId="stu-1" />);
      await screen.findByTestId('source-src-1');
      expect(screen.getByTestId('link-integration-src-1')).toHaveAttribute('href', '/dashboard/integrations/src-1');
      expect(screen.getByTestId('button-credentials-src-1')).toBeInTheDocument();
      expect(screen.getByTestId('button-connect-source')).toBeInTheDocument();
    });
  });

  // The two buttons side by side are wider than a phone screen.
  it('lets the two connect buttons wrap on a narrow screen', async () => {
    listMock.mockResolvedValue([]);
    render(<StudentDataSourcesTab studentId="stu-1" />);

    const actions = await screen.findByTestId('sources-actions');
    expect(actions).toHaveClass('flex-wrap');
    expect(actions).toContainElement(screen.getByTestId('button-connect-to-integration'));
    expect(actions).toContainElement(screen.getAllByTestId('button-connect-source')[0]);
  });

  it('lists each kind of data with its source, age, and who sees the child', async () => {
    const iso = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
    listMock.mockResolvedValue([
      {
        id: 'src-1',
        pluginId: 'p',
        provider: 'aeries',
        displayName: 'Aeries',
        enabled: true,
        schedule: 'manual',
        dataTypes: ['grades', 'assignments'],
        status: 'active',
        lastSuccessAt: iso,
      },
    ]);
    render(<StudentDataSourcesTab studentId="stu-1" />);
    expect(await screen.findByTestId('where-this-comes-from')).toBeInTheDocument();
    expect(screen.getByTestId('provenance-grades')).toHaveTextContent('Aeries');
    expect(screen.getByTestId('provenance-viewers')).toHaveTextContent('Priya');
  });
});
