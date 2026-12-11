import type { ISharingPerson } from '@scholaracle/contracts';
import {
  canChangeAdmin,
  canEditOwnAlerts,
  canEditStudent,
  canLeave,
  canManagePeople,
  canManageSources,
  canRemovePerson,
  canRemoveStudent,
  canResend,
  isViewerRow,
  roleChipLabel,
  statusChipLabel,
  textsChipLabel,
} from './access';

const owner: ISharingPerson = {
  userId: 'u-owner',
  role: 'parent',
  status: 'accepted',
  isOwner: true,
  isAdmin: true,
};
const juliana: ISharingPerson = {
  userId: 'u-jess',
  email: 'juliana@example.com',
  role: 'parent',
  status: 'accepted',
  isOwner: false,
  isAdmin: true,
  smsStatus: 'opted_in',
};
const rupert: ISharingPerson = {
  userId: 'u-rob',
  email: 'rupert@example.com',
  role: 'guardian',
  status: 'accepted',
  isOwner: false,
  isAdmin: false,
  smsStatus: 'none',
};
const pending: ISharingPerson = {
  email: 'jeanette@example.com',
  role: 'caregiver',
  status: 'pending',
  isOwner: false,
  isAdmin: false,
  inviteGroupId: 'grp-1',
  smsStatus: 'invited',
};
const declined: ISharingPerson = { ...pending, email: 'no@example.com', status: 'declined' };

const asOwner = { userId: 'u-owner', email: 'owner@example.com' };
const asJuliana = { userId: 'u-jess', email: 'juliana@example.com' };
const asRupert = { userId: 'u-rob', email: 'rupert@example.com' };

describe('sharing access matrix (spec 4.2)', () => {
  it('student-level rights follow owner > admin > member', () => {
    expect([canEditStudent('owner'), canEditStudent('admin'), canEditStudent('member')]).toEqual([
      true,
      true,
      false,
    ]);
    expect([canRemoveStudent('owner'), canRemoveStudent('admin'), canRemoveStudent('member')]).toEqual(
      [true, false, false]
    );
    expect([canManageSources('owner'), canManageSources('admin'), canManageSources('member')]).toEqual(
      [true, true, false]
    );
    expect([canManagePeople('owner'), canManagePeople('admin'), canManagePeople('member')]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('finds the viewer row by user id once accepted and by email while pending', () => {
    expect(isViewerRow(juliana, asJuliana)).toBe(true);
    expect(isViewerRow(rupert, asJuliana)).toBe(false);
    expect(isViewerRow(pending, { userId: 'u-new', email: 'JEANETTE@example.com' })).toBe(true);
    expect(isViewerRow(owner, null)).toBe(false);
  });

  it('owner and admin promote/demote accepted adults, never the owner or themself', () => {
    expect(canChangeAdmin('owner', rupert, asOwner)).toBe(true);
    expect(canChangeAdmin('admin', rupert, asJuliana)).toBe(true);
    expect(canChangeAdmin('admin', juliana, asJuliana)).toBe(false);
    expect(canChangeAdmin('owner', owner, asOwner)).toBe(false);
    expect(canChangeAdmin('owner', pending, asOwner)).toBe(false);
    expect(canChangeAdmin('member', juliana, asRupert)).toBe(false);
  });

  it('remove and resend are for managers on other people; declined rows get no resend', () => {
    expect(canRemovePerson('owner', pending, asOwner)).toBe(true);
    expect(canRemovePerson('admin', rupert, asJuliana)).toBe(true);
    expect(canRemovePerson('admin', juliana, asJuliana)).toBe(false);
    expect(canRemovePerson('member', pending, asRupert)).toBe(false);
    expect(canResend('owner', pending, asOwner)).toBe(true);
    expect(canResend('owner', rupert, asOwner)).toBe(true);
    expect(canResend('owner', declined, asOwner)).toBe(false);
    expect(canResend('member', pending, asRupert)).toBe(false);
  });

  it('leave belongs to an accepted adult on their own row; My alerts to them and the owner on theirs', () => {
    expect(canLeave(rupert, asRupert)).toBe(true);
    expect(canLeave(juliana, asJuliana)).toBe(true);
    expect(canLeave(rupert, asJuliana)).toBe(false);
    expect(canLeave(owner, asOwner)).toBe(false);
    expect(canLeave(pending, { userId: 'x', email: 'jeanette@example.com' })).toBe(false);
    expect(canEditOwnAlerts(rupert, asRupert)).toBe(true);
    expect(canEditOwnAlerts(owner, asOwner)).toBe(true);
    expect(canEditOwnAlerts(owner, asRupert)).toBe(false);
    expect(canEditOwnAlerts(rupert, asOwner)).toBe(false);
    expect(canEditOwnAlerts(pending, { userId: 'x', email: 'jeanette@example.com' })).toBe(false);
  });

  it('chip labels', () => {
    expect(roleChipLabel(owner)).toBe('Owner');
    expect(roleChipLabel(juliana)).toBe('Admin');
    expect(roleChipLabel(rupert)).toBe('Member');
    expect(statusChipLabel(pending)).toBe('Invited');
    expect(statusChipLabel(rupert)).toBe('Accepted');
    expect(statusChipLabel(declined)).toBe('Declined');
    expect(textsChipLabel(juliana)).toBe('Texts: opted in');
    expect(textsChipLabel(pending)).toBe('Texts: invited');
    expect(textsChipLabel(rupert)).toBe('Texts: none');
    expect(textsChipLabel({ ...rupert, smsStatus: 'opted_out' })).toBe('Texts: opted out');
  });
});
