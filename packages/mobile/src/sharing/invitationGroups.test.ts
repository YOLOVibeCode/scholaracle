import type { ISharingPendingInvite } from '@scholaracle/contracts';
import { joinNames } from './common';
import {
  acceptedMessage,
  groupPendingInvites,
  invitationBannerText,
  invitationSelection,
  invitationSubtitle,
  invitationTitle,
  labelText,
} from './invitationGroups';

function invite(
  studentId: string,
  studentName: string,
  overrides: Partial<Omit<ISharingPendingInvite, 'invite'>> & {
    readonly invite?: Partial<ISharingPendingInvite['invite']>;
  } = {}
): ISharingPendingInvite {
  const { invite: inviteOverrides, ...rest } = overrides;
  return {
    studentId,
    studentName,
    invitedBy: 'owner-1',
    invitedByName: 'Raymond',
    ...rest,
    invite: {
      email: 'juliana@example.com',
      role: 'parent',
      status: 'pending',
      invitedAt: '2026-11-09T10:00:00.000Z',
      isAdmin: false,
      ...inviteOverrides,
    },
  };
}

describe('groupPendingInvites', () => {
  it('puts every student of one inviteGroupId on one card, newest card first', () => {
    const cards = groupPendingInvites([
      invite('s1', 'Amy', { inviteGroupId: 'g1', invite: { invitedAt: '2026-11-09T10:00:00Z' } }),
      invite('s2', 'Cornelius', {
        inviteGroupId: 'g1',
        invite: { invitedAt: '2026-11-09T10:00:01Z' },
      }),
      invite('s3', 'Graham', {
        inviteGroupId: 'g2',
        invitedByName: 'Jeanette',
        invite: { invitedAt: '2026-11-10T08:00:00Z', isAdmin: true, role: 'guardian' },
      }),
    ]);
    expect(cards).toHaveLength(2);
    expect(cards[0]?.inviteGroupId).toBe('g2');
    expect(cards[0]?.inviterName).toBe('Jeanette');
    expect(cards[1]?.studentNames).toEqual(['Amy', 'Cornelius']);
    expect(cards[1]?.studentIds).toEqual(['s1', 's2']);
    expect(cards[1]?.invitedAt).toBe('2026-11-09T10:00:00Z');
  });

  it('keeps entries without a group id as single-student cards', () => {
    const cards = groupPendingInvites([invite('s1', 'Amy'), invite('s2', 'Cornelius')]);
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.key).sort()).toEqual(['student:s1', 'student:s2']);
    expect(cards[0]?.inviteGroupId).toBeUndefined();
  });

  it('falls back to "Someone" when the inviter has no name', () => {
    const [card] = groupPendingInvites([invite('s1', 'Amy', { invitedByName: undefined })]);
    expect(card?.inviterName).toBe('Someone');
  });

  it('returns no cards for no invites', () => {
    expect(groupPendingInvites([])).toEqual([]);
  });
});

describe('selection and copy', () => {
  const grouped = groupPendingInvites([
    invite('s1', 'Amy', { inviteGroupId: 'g1' }),
    invite('s2', 'Cornelius', { inviteGroupId: 'g1' }),
    invite('s3', 'Graham', { inviteGroupId: 'g1' }),
  ])[0]!;
  const single = groupPendingInvites([invite('s9', 'Zoe', { invite: { isAdmin: true } })])[0]!;

  it('selects by group when there is one, else by student ids', () => {
    expect(invitationSelection(grouped)).toEqual({ inviteGroupId: 'g1' });
    expect(invitationSelection(single)).toEqual({ studentIds: ['s9'] });
  });

  it('joins names in prose', () => {
    expect(joinNames([])).toBe('');
    expect(joinNames(['Amy'])).toBe('Amy');
    expect(joinNames(['Amy', 'Cornelius'])).toBe('Amy and Cornelius');
    expect(joinNames(['Amy', 'Cornelius', 'Graham'])).toBe('Amy, Cornelius and Graham');
  });

  it('writes the title, subtitle and accepted message', () => {
    expect(invitationTitle(grouped)).toBe(
      'Raymond invited you to follow Amy, Cornelius and Graham'
    );
    expect(invitationSubtitle(grouped)).toBe('Parent');
    expect(invitationSubtitle(single)).toBe('Parent · can manage');
    expect(acceptedMessage(grouped)).toBe(
      'Amy, Cornelius and Graham now appear in your Students list.'
    );
    expect(acceptedMessage(single)).toBe('Zoe now appears in your Students list.');
  });

  it('labels and banner text', () => {
    expect(labelText('caregiver')).toBe('Caregiver');
    expect(invitationBannerText(0)).toBeNull();
    expect(invitationBannerText(1)).toBe('You have 1 invitation');
    expect(invitationBannerText(3)).toBe('You have 3 invitations');
  });
});
