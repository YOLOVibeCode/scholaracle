import type { ISharingPerson } from '@scholaracle/contracts';
import {
  adminChangeConfirmText,
  familyActionLabel,
  familyRows,
  familyTitle,
  isDestructiveAction,
  isViewer,
  leaveConfirmText,
  myAlertsFollowUp,
  peopleSummary,
  removePersonConfirmText,
  rowActions,
  textsChipText,
  type IFamilyViewer,
} from './familyViewModel';

const owner: ISharingPerson = {
  userId: 'u-owner',
  role: 'parent',
  status: 'accepted',
  isOwner: true,
  isAdmin: true,
};
const rupert: ISharingPerson = {
  userId: 'u-rupert',
  email: 'rupert@example.com',
  name: 'Rupert Lyons',
  role: 'parent',
  status: 'accepted',
  isOwner: false,
  isAdmin: false,
  smsStatus: 'opted_in',
  inviteGroupId: 'g1',
};
const juliana: ISharingPerson = {
  email: 'juliana@example.com',
  name: 'Juliana Lyons',
  role: 'guardian',
  status: 'pending',
  isOwner: false,
  isAdmin: true,
  smsStatus: 'invited',
  inviteGroupId: 'g2',
};
const jeanette: ISharingPerson = {
  email: 'jeanette@example.com',
  role: 'caregiver',
  status: 'declined',
  isOwner: false,
  isAdmin: false,
};
const people = [jeanette, juliana, rupert, owner];

const asOwner: IFamilyViewer = { userId: 'u-owner', email: 'owner@example.com', access: 'owner' };
const asRupert: IFamilyViewer = {
  userId: 'u-rupert',
  email: 'rupert@example.com',
  access: 'member',
};
const asAdmin: IFamilyViewer = { userId: 'u-admin', email: 'admin@example.com', access: 'admin' };

describe('rows', () => {
  it('orders owner, accepted, invited, declined and fills the chips', () => {
    const rows = familyRows(people, asOwner);
    // The owner row from an older API has no name / email: the viewer's own session fills it.
    expect(rows.map((r) => r.displayName)).toEqual([
      'owner@example.com',
      'Rupert Lyons',
      'Juliana Lyons',
      'jeanette@example.com',
    ]);
    expect(rows[0]?.secondary).toBeUndefined();
    expect(rows[0]).toMatchObject({
      isYou: true,
      roleChip: 'Owner',
      labelChip: 'Parent',
      statusChip: null,
      textsChip: null,
    });
    expect(rows[1]).toMatchObject({
      roleChip: 'Member',
      statusChip: 'Accepted',
      textsChip: 'Texts: opted in',
      secondary: 'rupert@example.com',
    });
    expect(rows[2]).toMatchObject({
      roleChip: 'Admin',
      labelChip: 'Guardian',
      statusChip: 'Invited',
      textsChip: 'Texts: invited',
    });
    expect(rows[3]).toMatchObject({
      roleChip: 'Member',
      labelChip: 'Caregiver',
      statusChip: 'Declined',
      textsChip: 'Texts: none',
    });
    expect(rows[3]?.secondary).toBeUndefined();
  });

  it('recognises the viewer by user id or by email', () => {
    expect(isViewer(owner, asOwner)).toBe(true);
    expect(isViewer(rupert, asRupert)).toBe(true);
    expect(isViewer(juliana, { userId: 'x', email: 'JULIANA@example.com' })).toBe(true);
    expect(isViewer(rupert, asOwner)).toBe(false);
  });

  it('texts chip copy', () => {
    expect(textsChipText(undefined)).toBe('Texts: none');
    expect(textsChipText('opted_out')).toBe('Texts: opted out');
  });

  it("names the owner row from the server's name and email, else the viewer's session", () => {
    const named = { ...owner, name: 'Raymond Voss', email: 'owner@example.com' };
    expect(familyRows([named], asOwner)[0]).toMatchObject({
      displayName: 'Raymond Voss',
      secondary: 'owner@example.com',
      isYou: true,
    });
    // Another adult looking at a nameless owner row still sees the email when the server has it.
    expect(familyRows([{ ...owner, email: 'owner@example.com' }], asRupert)[0]).toMatchObject({
      displayName: 'owner@example.com',
      isYou: false,
    });
    // Older API (no name / email): the viewer's own session name, then email, then "You".
    expect(familyRows([owner], { ...asOwner, name: 'Raymond' })[0]).toMatchObject({
      displayName: 'Raymond',
      secondary: 'owner@example.com',
    });
    expect(familyRows([owner], { ...asOwner, email: '' })[0]?.displayName).toBe('You');
    // Someone else's nameless owner row keeps the generic word.
    expect(familyRows([owner], asRupert)[0]?.displayName).toBe('Owner');
  });

  it('passes on the SMS opt-in link after saving My alerts, in the consent sentence', () => {
    expect(myAlertsFollowUp(undefined, rupert, 'Amy')).toBeNull();
    expect(myAlertsFollowUp({ success: true }, rupert, 'Amy')).toBeNull();
    const text = myAlertsFollowUp(
      { smsOptInUrl: 'https://scholarmancy.com/sms/optin/tok' },
      rupert,
      'Amy'
    );
    expect(text).toContain('Hi Rupert Lyons,');
    expect(text).toContain('about Amy');
    expect(text).toContain('https://scholarmancy.com/sms/optin/tok');
    expect(text).toMatch(/opt in yourself/);
    expect(myAlertsFollowUp({ smsOptInUrl: 'u' }, { name: undefined }, 'Amy')).toMatch(/^Hi, /);
  });
});

describe('actions follow the matrix', () => {
  it('owner viewer: manages everyone else; own row has My alerts only', () => {
    expect(rowActions(owner, asOwner)).toEqual(['my-alerts']);
    expect(rowActions(rupert, asOwner)).toEqual(['make-admin', 'remove']);
    expect(rowActions(juliana, asOwner)).toEqual(['resend', 'remove']);
    expect(rowActions(jeanette, asOwner)).toEqual(['reinvite', 'remove']);
  });

  it('admin viewer: manages others (demote another admin), never the owner', () => {
    expect(rowActions(owner, asAdmin)).toEqual([]);
    expect(rowActions({ ...rupert, isAdmin: true }, asAdmin)).toEqual(['remove-admin', 'remove']);
    expect(rowActions(juliana, asAdmin)).toEqual(['resend', 'remove']);
  });

  it('member viewer: only their own row, with My alerts and Leave', () => {
    expect(rowActions(owner, asRupert)).toEqual([]);
    expect(rowActions(juliana, asRupert)).toEqual([]);
    expect(rowActions(rupert, asRupert)).toEqual(['my-alerts', 'leave']);
  });

  it('an admin viewer on their own row may leave but not remove themself', () => {
    const me: ISharingPerson = { ...rupert, userId: 'u-admin', email: 'admin@example.com' };
    expect(rowActions(me, asAdmin)).toEqual(['my-alerts', 'leave']);
  });

  it('labels and destructive flags', () => {
    expect(familyActionLabel('resend')).toBe('Resend invitation');
    expect(familyActionLabel('reinvite')).toBe('Invite again');
    expect(familyActionLabel('make-admin')).toBe('Make admin');
    expect(familyActionLabel('remove-admin')).toBe('Remove admin');
    expect(isDestructiveAction('remove')).toBe(true);
    expect(isDestructiveAction('leave')).toBe(true);
    expect(isDestructiveAction('my-alerts')).toBe(false);
  });
});

describe('copy', () => {
  it('title and summary', () => {
    expect(familyTitle('Amy')).toBe('Family & guardians · Amy');
    expect(peopleSummary(people)).toBe('2 people · 1 invited');
    expect(peopleSummary([owner])).toBe('1 person');
  });

  it('confirmations name the person and the student', () => {
    expect(leaveConfirmText('Amy')).toMatch(/stop following Amy/);
    expect(removePersonConfirmText('Rupert', 'Amy')).toMatch(/Rupert will lose access to Amy/);
    expect(adminChangeConfirmText('Rupert', true)).toMatch(/Only you can remove the student/);
    expect(adminChangeConfirmText('Rupert', false)).toMatch(/can no longer edit/);
  });
});
