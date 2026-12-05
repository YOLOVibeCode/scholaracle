/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ISharingPerson } from '@scholaracle/contracts';
import { FamilyCard } from './FamilyCard';
import { sharingApi } from '@/lib/api/sharing';

jest.mock('@/lib/api/sharing', () => ({
  sharingApi: {
    listPeople: jest.fn(),
    resend: jest.fn(),
    resendContact: jest.fn(),
    sendLoginLink: jest.fn(),
    setAdmin: jest.fn(),
    removePerson: jest.fn(),
    invite: jest.fn(),
    updatePerson: jest.fn(),
    leave: jest.fn(),
  },
}));

const api = sharingApi as jest.Mocked<typeof sharingApi>;

const OWNER: ISharingPerson = {
  userId: 'u-owner',
  role: 'parent',
  status: 'accepted',
  isOwner: true,
  isAdmin: true,
  alertChannels: ['email'],
};
const JULIANA: ISharingPerson = {
  userId: 'u-jess',
  email: 'juliana@example.com',
  name: 'Juliana',
  role: 'parent',
  status: 'accepted',
  isOwner: false,
  isAdmin: true,
  smsStatus: 'opted_in',
  alertChannels: ['email', 'push'],
  receiveAlerts: true,
};
const RUPERT: ISharingPerson = {
  userId: 'u-rob',
  email: 'rupert@example.com',
  name: 'Rupert',
  role: 'guardian',
  status: 'accepted',
  isOwner: false,
  isAdmin: false,
  smsStatus: 'none',
  alertChannels: ['email', 'push'],
  receiveAlerts: true,
};
const PENDING: ISharingPerson = {
  email: 'jeanette@example.com',
  name: 'Jeanette',
  role: 'caregiver',
  status: 'pending',
  isOwner: false,
  isAdmin: false,
  inviteGroupId: 'grp-1',
  smsStatus: 'invited',
};
const LEGACY_PENDING: ISharingPerson = {
  email: 'legacy@example.com',
  role: 'parent',
  status: 'pending',
  isOwner: false,
  isAdmin: false,
};
const DECLINED: ISharingPerson = {
  email: 'declined@example.com',
  role: 'parent',
  status: 'declined',
  isOwner: false,
  isAdmin: false,
};

const PEOPLE = [OWNER, JULIANA, RUPERT, PENDING, LEGACY_PENDING, DECLINED];

const asOwner = { userId: 'u-owner', email: 'owner@example.com' };
const asJuliana = { userId: 'u-jess', email: 'juliana@example.com' };
const asRupert = { userId: 'u-rob', email: 'rupert@example.com' };

describe('FamilyCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.listPeople.mockResolvedValue(PEOPLE);
  });

  it('owner: chips for every row and every management control; My alerts on her own row only, no Leave', async () => {
    const onShare = jest.fn();
    const onOpenMyAlerts = jest.fn();
    render(
      <FamilyCard
        studentId="s-amy"
        studentName="Amy"
        access="owner"
        viewer={asOwner}
        onShare={onShare}
        onOpenMyAlerts={onOpenMyAlerts}
      />
    );
    await screen.findByTestId('family-row-owner');

    expect(screen.getByTestId('family-name-owner')).toHaveTextContent('Account owner (you)');
    expect(screen.getByTestId('family-chip-role-owner')).toHaveTextContent('Owner');
    expect(screen.getByTestId('family-chip-role-juliana@example.com')).toHaveTextContent('Admin');
    expect(screen.getByTestId('family-chip-role-rupert@example.com')).toHaveTextContent('Member');
    expect(screen.getByTestId('family-chip-status-jeanette@example.com')).toHaveTextContent('Invited');
    expect(screen.getByTestId('family-chip-status-rupert@example.com')).toHaveTextContent('Accepted');
    expect(screen.getByTestId('family-chip-status-declined@example.com')).toHaveTextContent('Declined');
    expect(screen.getByTestId('family-chip-texts-juliana@example.com')).toHaveTextContent('Texts: opted in');
    expect(screen.getByTestId('family-chip-texts-jeanette@example.com')).toHaveTextContent('Texts: invited');
    expect(screen.getByTestId('family-chip-texts-rupert@example.com')).toHaveTextContent('Texts: none');

    expect(screen.getByTestId('family-share')).toBeInTheDocument();
    expect(screen.getByTestId('family-toggle-admin-juliana@example.com')).toHaveTextContent('Remove admin');
    expect(screen.getByTestId('family-toggle-admin-rupert@example.com')).toHaveTextContent('Make admin');
    expect(screen.queryByTestId('family-toggle-admin-jeanette@example.com')).not.toBeInTheDocument();
    expect(screen.getByTestId('family-remove-jeanette@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('family-remove-declined@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('family-reinvite-declined@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('family-resend-jeanette@example.com')).toHaveTextContent('Resend');
    expect(screen.getByTestId('family-resend-rupert@example.com')).toHaveTextContent('Send sign-in link');
    expect(screen.queryByTestId('family-resend-declined@example.com')).not.toBeInTheDocument();
    expect(screen.queryByTestId(/^family-leave-/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^family-my-alerts-/)).toHaveLength(1);
    expect(screen.queryByTestId('family-member-note')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('family-share'));
    expect(onShare).toHaveBeenCalled();
    // How she hears about the student is on its Alerts tab: the button goes there.
    fireEvent.click(screen.getByTestId('family-my-alerts-owner'));
    expect(onOpenMyAlerts).toHaveBeenCalled();
  });

  it('shows no My alerts button when there is nowhere to open it', async () => {
    render(<FamilyCard studentId="s-amy" studentName="Amy" access="member" viewer={asRupert} />);
    await screen.findByTestId('family-row-owner');

    expect(screen.queryByTestId(/^family-my-alerts-/)).not.toBeInTheDocument();
    expect(screen.getByTestId('family-leave-rupert@example.com')).toBeInTheDocument();
  });

  it('owner: pending rows re-send the invitation (by group, or re-issued for a legacy row); accepted rows get a sign-in link', async () => {
    api.resend.mockResolvedValue({ success: true, studentIds: ['s-amy'], expiresAt: '2026-11-16T00:00:00.000Z' });
    api.resendContact.mockResolvedValue({ success: true, studentIds: ['s-amy'], expiresAt: '2026-11-16T00:00:00.000Z' });
    api.sendLoginLink.mockResolvedValue({ success: true });
    api.setAdmin.mockResolvedValue(true);
    api.removePerson.mockResolvedValue(true);
    render(<FamilyCard studentId="s-amy" studentName="Amy" access="owner" viewer={asOwner} />);
    await screen.findByTestId('family-row-owner');

    fireEvent.click(screen.getByTestId('family-resend-jeanette@example.com'));
    await waitFor(() => expect(api.resend).toHaveBeenCalledWith('grp-1'));
    expect(await screen.findByTestId('family-notice-jeanette@example.com')).toHaveTextContent('Invitation re-sent');

    const listCalls = api.listPeople.mock.calls.length;
    fireEvent.click(screen.getByTestId('family-resend-legacy@example.com'));
    await waitFor(() => expect(api.resendContact).toHaveBeenCalledWith('s-amy', 'legacy@example.com'));
    expect(await screen.findByTestId('family-notice-legacy@example.com')).toHaveTextContent('Invitation re-sent');
    await waitFor(() => expect(api.listPeople.mock.calls.length).toBeGreaterThan(listCalls));
    expect(api.sendLoginLink).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('family-resend-rupert@example.com'));
    await waitFor(() => expect(api.sendLoginLink).toHaveBeenCalledWith('s-amy', 'rupert@example.com', 'email'));
    expect(await screen.findByTestId('family-notice-rupert@example.com')).toHaveTextContent('Sign-in link sent');

    fireEvent.click(screen.getByTestId('family-toggle-admin-rupert@example.com'));
    await waitFor(() => expect(api.setAdmin).toHaveBeenCalledWith('s-amy', 'rupert@example.com', true));

    fireEvent.click(screen.getByTestId('family-remove-jeanette@example.com'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('Remove this person?');
    fireEvent.click(within(dialog).getByTestId('button-confirm-dialog'));
    await waitFor(() => expect(api.removePerson).toHaveBeenCalledWith('s-amy', 'jeanette@example.com'));
    expect(api.listPeople.mock.calls.length).toBeGreaterThan(1);
  });

  it('admin: manages others but gets My alerts and Leave on her own row, nothing on the owner row', async () => {
    render(
      <FamilyCard
        studentId="s-amy"
        studentName="Amy"
        access="admin"
        viewer={asJuliana}
        onShare={jest.fn()}
        onOpenMyAlerts={jest.fn()}
      />
    );
    await screen.findByTestId('family-row-owner');

    expect(screen.getByTestId('family-share')).toBeInTheDocument();
    expect(screen.getByTestId('family-name-juliana@example.com')).toHaveTextContent('Juliana (you)');
    expect(screen.queryByTestId('family-toggle-admin-juliana@example.com')).not.toBeInTheDocument();
    expect(screen.queryByTestId('family-remove-juliana@example.com')).not.toBeInTheDocument();
    expect(screen.getByTestId('family-my-alerts-juliana@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('family-leave-juliana@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('family-toggle-admin-rupert@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('family-remove-rupert@example.com')).toBeInTheDocument();
    const ownerRow = screen.getByTestId('family-row-owner');
    expect(within(ownerRow).queryAllByRole('button')).toHaveLength(0);
  });

  it('member: no management controls; My alerts opens her alert settings, Leave confirms', async () => {
    api.leave.mockResolvedValue(true);
    const onLeft = jest.fn();
    const onOpenMyAlerts = jest.fn();
    render(
      <FamilyCard
        studentId="s-amy"
        studentName="Amy"
        access="member"
        viewer={asRupert}
        onShare={jest.fn()}
        onOpenMyAlerts={onOpenMyAlerts}
        onLeft={onLeft}
      />
    );
    await screen.findByTestId('family-row-owner');

    expect(screen.queryByTestId('family-share')).not.toBeInTheDocument();
    expect(screen.queryByTestId(/^family-toggle-admin-/)).not.toBeInTheDocument();
    expect(screen.queryByTestId(/^family-remove-/)).not.toBeInTheDocument();
    expect(screen.queryByTestId(/^family-resend-/)).not.toBeInTheDocument();
    expect(screen.getByTestId('family-member-note')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('family-my-alerts-rupert@example.com'));
    expect(onOpenMyAlerts).toHaveBeenCalled();
    expect(screen.queryByTestId('family-my-alerts-panel')).not.toBeInTheDocument();
    expect(api.updatePerson).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('family-leave-rupert@example.com'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('Stop following Amy?');
    fireEvent.click(within(dialog).getByTestId('button-confirm-dialog'));
    await waitFor(() => expect(api.leave).toHaveBeenCalledWith('s-amy'));
    expect(onLeft).toHaveBeenCalled();
  });

  it('reloads the list when refreshToken is bumped (the Share dialog just sent an invitation)', async () => {
    api.listPeople.mockResolvedValueOnce([OWNER]).mockResolvedValueOnce([OWNER, PENDING]);
    const { rerender } = render(
      <FamilyCard studentId="s-amy" studentName="Amy" access="owner" viewer={asOwner} refreshToken={0} />
    );
    await screen.findByTestId('family-row-owner');
    expect(api.listPeople).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('family-row-jeanette@example.com')).not.toBeInTheDocument();

    rerender(
      <FamilyCard studentId="s-amy" studentName="Amy" access="owner" viewer={asOwner} refreshToken={1} />
    );
    expect(await screen.findByTestId('family-row-jeanette@example.com')).toBeInTheDocument();
    expect(api.listPeople).toHaveBeenCalledTimes(2);
  });

  it('reports a remove failure under the same row even when the row has neither email nor user id', async () => {
    const malformed: ISharingPerson = { role: 'parent', status: 'pending', isOwner: false, isAdmin: false };
    api.listPeople.mockResolvedValue([OWNER, malformed]);
    api.removePerson.mockRejectedValue(new Error('Contact not found'));
    render(<FamilyCard studentId="s-amy" studentName="Amy" access="owner" viewer={asOwner} />);
    await screen.findByTestId('family-row-1');

    fireEvent.click(screen.getByTestId('family-remove-1'));
    const dialog = await screen.findByTestId('confirm-dialog');
    fireEvent.click(within(dialog).getByTestId('button-confirm-dialog'));
    await waitFor(() => expect(api.removePerson).toHaveBeenCalledWith('s-amy', ''));
    expect(await screen.findByTestId('family-notice-1')).toHaveTextContent('Contact not found');
  });

  it('shows the owner by name for a shared viewer and reports load errors', async () => {
    api.listPeople.mockResolvedValueOnce([OWNER, RUPERT]);
    const { unmount } = render(
      <FamilyCard studentId="s-amy" studentName="Amy" access="member" viewer={asRupert} ownerName="Raymond" />
    );
    expect(await screen.findByTestId('family-name-owner')).toHaveTextContent('Raymond');
    unmount();

    api.listPeople.mockRejectedValue(new Error('Student not found'));
    render(<FamilyCard studentId="s-x" studentName="X" access="member" viewer={asRupert} />);
    expect(await screen.findByText('Failed to load people')).toBeInTheDocument();
  });
});
