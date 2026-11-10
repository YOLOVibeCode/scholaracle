import type { ISharingPendingInvite } from '@scholaracle/contracts';
import { groupPendingInvites, joinNames } from './inviteGroups';

function invite(
  studentId: string,
  studentName: string,
  extra: Partial<ISharingPendingInvite> & { invitedAt?: string; isAdmin?: boolean } = {}
): ISharingPendingInvite {
  return {
    studentId,
    studentName,
    invitedBy: extra.invitedBy ?? 'u-owner',
    ...(extra.invitedByName ? { invitedByName: extra.invitedByName } : {}),
    ...(extra.inviteGroupId ? { inviteGroupId: extra.inviteGroupId } : {}),
    invite: {
      email: 'juliana@example.com',
      role: 'parent',
      status: 'pending',
      invitedAt: extra.invitedAt ?? '2026-11-09T10:00:00.000Z',
      isAdmin: extra.isAdmin ?? false,
    },
  };
}

describe('groupPendingInvites', () => {
  it('turns one invitation across three students into one card', () => {
    const groups = groupPendingInvites([
      invite('s-chris', 'Cornelius', { inviteGroupId: 'grp-1', invitedByName: 'Raymond', isAdmin: true, invitedAt: '2026-11-09T10:00:01.000Z' }),
      invite('s-amy', 'Amy', { inviteGroupId: 'grp-1', invitedByName: 'Raymond', isAdmin: true }),
      invite('s-gid', 'Graham', { inviteGroupId: 'grp-1', invitedByName: 'Raymond', isAdmin: true, invitedAt: '2026-11-09T10:00:02.000Z' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      key: 'grp-1',
      inviterName: 'Raymond',
      isAdmin: true,
      label: 'parent',
      selection: { inviteGroupId: 'grp-1' },
    });
    expect(groups[0]!.students.map((s) => s.name)).toEqual(['Amy', 'Cornelius', 'Graham']);
  });

  it('keeps separate groups apart and gives each legacy entry its own card (they may differ in role or admin)', () => {
    const groups = groupPendingInvites([
      invite('s-amy', 'Amy', { inviteGroupId: 'grp-1', invitedByName: 'Raymond' }),
      invite('s-old', 'Old Entry', { invitedBy: 'u-other', isAdmin: true }),
      invite('s-old2', 'Older Entry', { invitedBy: 'u-other' }),
    ]);
    expect(groups).toHaveLength(3);
    expect(groups[1]).toMatchObject({
      key: 'student:s-old',
      inviterName: 'A parent',
      isAdmin: true,
      selection: { studentIds: ['s-old'] },
    });
    expect(groups[2]).toMatchObject({
      key: 'student:s-old2',
      isAdmin: false,
      selection: { studentIds: ['s-old2'] },
    });
  });

  it('joinNames reads naturally', () => {
    expect(joinNames([])).toBe('a student');
    expect(joinNames(['Amy'])).toBe('Amy');
    expect(joinNames(['Amy', 'Cornelius'])).toBe('Amy and Cornelius');
    expect(joinNames(['Amy', 'Cornelius', 'Graham'])).toBe('Amy, Cornelius and Graham');
  });
});
