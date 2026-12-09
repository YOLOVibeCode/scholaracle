import type { IMySharingView, IUserSettingsResponse } from '@scholaracle/contracts';
import {
  HOLD_FOR_DIGEST_HINT,
  HOLD_FOR_DIGEST_LABEL,
  WEEKLY_REVIEW_SWITCH_LABEL,
  alertTypeToggleLabel,
  buildUpdate,
  SMS_CONSENT_LABEL,
  smsOptInError,
  pushSectionVisible,
  deviceTimezone,
  draftFromSettings,
  formatTime12,
  isDirty,
  parseMinutes,
  pushPermissionView,
  quietHoursSummary,
  setWeeklyReviewEnabled,
  stepTime,
  timezoneMismatch,
  toHhmm,
  weeklyReviewRows,
  weeklyReviewToggleRequest,
} from './notificationSettingsModel';

const SETTINGS: IUserSettingsResponse = {
  timezone: 'America/Chicago',
  notifications: {
    push: true,
    email: true,
    sms: false,
    quietHours: { enabled: true, start: '21:30', end: '06:00', criticalOverride: false },
    digestSchedule: {
      daily: { enabled: false, time: '08:00' },
      weekly: { enabled: true, day: 'friday', time: '17:00' },
    },
  },
  alerts: {
    gradeDrop: 5,
    daysBeforeDeadline: 2,
    lowGradeThreshold: 80,
    enabledTypes: {
      grade_drop: { enabled: false, severity: 'critical' },
      custom_type: { enabled: true, severity: 'warning' },
    },
  },
};

describe('draftFromSettings', () => {
  it('maps the server settings the screen shows', () => {
    const draft = draftFromSettings(SETTINGS, 'UTC');
    expect(draft).toEqual({
      smsOn: false,
      phone: '',
      quietHours: { enabled: true, start: '21:30', end: '06:00', criticalOverride: false },
      dailyDigest: { enabled: false, time: '08:00' },
      timezone: 'America/Chicago',
    });
  });

  it('holds nothing nobody reads: no account-wide push, alert types or weekly digest', () => {
    const draft = draftFromSettings(SETTINGS, 'UTC');
    expect(draft).not.toHaveProperty('push');
    expect(draft).not.toHaveProperty('types');
    expect(draft).not.toHaveProperty('weeklyDigest');
  });

  it('uses defaults and the device timezone when the server omits fields', () => {
    const draft = draftFromSettings(
      { notifications: { push: false, email: true, sms: false }, alerts: SETTINGS.alerts },
      'Europe/Paris'
    );
    expect(draft.timezone).toBe('Europe/Paris');
    expect(draft.quietHours).toEqual({
      enabled: true,
      start: '22:00',
      end: '07:00',
      criticalOverride: true,
    });
    expect(draft.dailyDigest).toEqual({ enabled: true, time: '07:00' });
  });
});

describe('buildUpdate / dirty tracking', () => {
  it('sends only what the screen shows; the API keeps push, the weekly digest and alert types', () => {
    const saved = draftFromSettings(SETTINGS, 'UTC');
    const draft = { ...saved, dailyDigest: { ...saved.dailyDigest, enabled: true } };
    const body = buildUpdate(draft, saved);
    expect(body).toEqual({
      timezone: 'America/Chicago',
      notifications: {
        sms: false,
        quietHours: SETTINGS.notifications.quietHours,
        // "Hold alerts for my digest" on; the stored time goes back as it was loaded.
        digestSchedule: { daily: { enabled: true, time: '08:00' } },
      },
    });
    expect(body.notifications).not.toHaveProperty('push');
    expect(body.notifications?.digestSchedule).not.toHaveProperty('weekly');
    expect(body).not.toHaveProperty('alerts');
  });

  it('detects changes', () => {
    const a = draftFromSettings(SETTINGS, 'UTC');
    expect(isDirty(a, draftFromSettings(SETTINGS, 'UTC'))).toBe(false);
    expect(isDirty({ ...a, dailyDigest: { ...a.dailyDigest, enabled: true } }, a)).toBe(true);
  });

  it("labels the daily digest switch with the website's words", () => {
    expect(HOLD_FOR_DIGEST_LABEL).toBe('Hold alerts for my digest');
    expect(HOLD_FOR_DIGEST_HINT).toMatch(/texts wait for your daily text summary/);
    expect(HOLD_FOR_DIGEST_HINT).toMatch(/Off: each alert comes as it happens/);
    expect(HOLD_FOR_DIGEST_HINT).toMatch(/Push is never held/);
    // The time is not read by delivery, so the hint names none.
    expect(HOLD_FOR_DIGEST_HINT).not.toMatch(/\d:\d\d/);
  });
});

describe('time helpers', () => {
  it('parses, wraps and formats', () => {
    expect(parseMinutes('07:30')).toBe(450);
    expect(parseMinutes('bad')).toBe(0);
    expect(parseMinutes('25:00')).toBe(0);
    expect(toHhmm(-30)).toBe('23:30');
    expect(toHhmm(1440 + 60)).toBe('01:00');
    expect(stepTime('23:30', 30)).toBe('00:00');
    expect(stepTime('00:00', -30)).toBe('23:30');
    expect(formatTime12('00:00')).toBe('12:00 AM');
    expect(formatTime12('12:15')).toBe('12:15 PM');
    expect(formatTime12('22:00')).toBe('10:00 PM');
    expect(formatTime12('07:05')).toBe('7:05 AM');
  });

  it('summarizes quiet hours', () => {
    expect(
      quietHoursSummary({ enabled: false, start: '22:00', end: '07:00', criticalOverride: true })
    ).toBe('Off');
    expect(
      quietHoursSummary({ enabled: true, start: '22:00', end: '07:00', criticalOverride: true })
    ).toBe('10:00 PM to 7:00 AM');
  });
});

describe('permission + timezone', () => {
  it('maps expo permission statuses', () => {
    expect(pushPermissionView('granted')).toMatchObject({ label: 'Allowed', granted: true });
    expect(pushPermissionView('denied')).toMatchObject({ label: 'Blocked', granted: false });
    expect(pushPermissionView('undetermined')).toMatchObject({ label: 'Not asked yet' });
    expect(pushPermissionView('unknown')).toMatchObject({ label: 'Unknown', granted: false });
  });

  it('detects timezone mismatch only when the device zone is known', () => {
    expect(timezoneMismatch('America/Chicago', 'America/Chicago')).toBe(false);
    expect(timezoneMismatch('America/Chicago', 'Europe/Paris')).toBe(true);
    expect(timezoneMismatch('America/Chicago', '')).toBe(false);
  });

  it('reads the device timezone', () => {
    expect(typeof deviceTimezone()).toBe('string');
    const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('no intl');
    });
    expect(deviceTimezone()).toBe('');
    spy.mockRestore();
  });

  it('labels alert types', () => {
    expect(alertTypeToggleLabel('grade_drop')).toBe('Grade drops');
    expect(alertTypeToggleLabel('some_new_one')).toBe('some new one');
  });
});

describe('weekly review copy switches (spec §3.3 Q2)', () => {
  const MINE: IMySharingView = {
    students: [
      {
        studentId: 's-zoe',
        name: 'Zoe',
        access: 'member',
        invitedBy: { userId: 'u-owner', name: 'Ricardo' },
        contactEmail: 'me+invite@example.com',
        alerts: { receiveAlerts: true, alertChannels: ['email', 'sms'], weeklyReviewCopy: true },
      },
      {
        studentId: 's-ava',
        name: 'Ava',
        access: 'owner',
        alerts: {
          receiveAlerts: false,
          alertChannels: ['sms'],
          alertTypes: ['grade_drop'],
          weeklyReviewCopy: false,
          delivery: 'digest',
        },
      },
    ],
  };

  it('builds one row per student, by name, off unless the server says true', () => {
    const rows = weeklyReviewRows(MINE);
    expect(rows.map((r) => [r.name, r.access, r.enabled])).toEqual([
      ['Ava', 'owner', false],
      ['Zoe', 'member', true],
    ]);
    expect(WEEKLY_REVIEW_SWITCH_LABEL).toBe('Send me the weekly review');
  });

  it('owner: sends only the toggle; the patch keeps channels, types and "now"/"digest"', () => {
    const [ava] = weeklyReviewRows(MINE);
    expect(weeklyReviewToggleRequest(ava!, true)).toEqual({
      kind: 'owner',
      studentId: 's-ava',
      body: { weeklyReviewCopy: true },
    });
    expect(weeklyReviewToggleRequest(ava!, false).body).toEqual({ weeklyReviewCopy: false });
  });

  it("shared adult: sends only the toggle, addressed by the row's invite email", () => {
    const zoe = weeklyReviewRows(MINE)[1]!;
    expect(zoe.contactEmail).toBe('me+invite@example.com');
    expect(weeklyReviewToggleRequest(zoe, false)).toEqual({
      kind: 'contact',
      studentId: 's-zoe',
      email: 'me+invite@example.com',
      body: { weeklyReviewCopy: false },
    });
    // An older server that omits contactEmail: no email on the request; the screen falls back.
    const { contactEmail: _dropped, ...withoutEmail } = zoe;
    const req = weeklyReviewToggleRequest(withoutEmail, true);
    expect(req.kind).toBe('contact');
    expect('email' in req).toBe(false);
    expect(weeklyReviewRows(MINE)[0]!.contactEmail).toBeUndefined(); // owners have no row
  });

  it('flips one row and leaves the others alone', () => {
    const rows = weeklyReviewRows(MINE);
    const next = setWeeklyReviewEnabled(rows, 's-ava', true);
    expect(next.map((r) => r.enabled)).toEqual([true, true]);
    expect(setWeeklyReviewEnabled(next, 's-zoe', false).map((r) => r.enabled)).toEqual([
      true,
      false,
    ]);
    expect(rows.map((r) => r.enabled)).toEqual([false, true]); // input untouched
  });

  it('an empty household has no rows', () => {
    expect(weeklyReviewRows({ students: [] })).toEqual([]);
  });
});

describe('text message alerts (SMS stands in for push on Android)', () => {
  const withProfile = (sms: boolean, smsConsent: boolean, phone = '+15551230000') => ({
    ...SETTINGS,
    notifications: { ...SETTINGS.notifications, sms },
    profile: { phone, smsConsent },
  });

  it('is on only when the channel is on AND consent was recorded', () => {
    expect(draftFromSettings(withProfile(true, true), 'UTC').smsOn).toBe(true);
    expect(draftFromSettings(withProfile(true, false), 'UTC').smsOn).toBe(false);
    expect(draftFromSettings(withProfile(false, true), 'UTC').smsOn).toBe(false);
    expect(draftFromSettings(SETTINGS, 'UTC').smsOn).toBe(false);
    expect(draftFromSettings(SETTINGS, 'UTC').phone).toBe('');
  });

  it('opting in sends the phone and consent with the save, and turns the channel on', () => {
    const saved = draftFromSettings(SETTINGS, 'UTC');
    const draft = { ...saved, smsOn: true, phone: ' (555) 123-0000 ' };
    const body = buildUpdate(draft, saved);
    expect(body.notifications?.sms).toBe(true);
    expect(body.profile).toEqual({ phone: '(555) 123-0000', smsConsent: true });
  });

  it('does not re-send consent when the text settings did not change', () => {
    const saved = draftFromSettings(withProfile(true, true), 'UTC');
    const body = buildUpdate({ ...saved, timezone: 'Europe/Paris' }, saved);
    expect(body.profile).toBeUndefined();
    expect(body.notifications?.sms).toBe(true);
  });

  it('opting out revokes consent and turns the channel off', () => {
    const saved = draftFromSettings(withProfile(true, true), 'UTC');
    const body = buildUpdate({ ...saved, smsOn: false }, saved);
    expect(body.notifications?.sms).toBe(false);
    expect(body.profile).toEqual({ phone: '+15551230000', smsConsent: false });
  });

  it('asks for a US mobile number only when opting in', () => {
    const base = draftFromSettings(SETTINGS, 'UTC');
    expect(smsOptInError({ ...base, smsOn: false, phone: '' })).toBeNull();
    expect(smsOptInError({ ...base, smsOn: true, phone: '' })).toMatch(/mobile number/i);
    expect(smsOptInError({ ...base, smsOn: true, phone: '555-1234' })).toMatch(/mobile number/i);
    expect(smsOptInError({ ...base, smsOn: true, phone: '(555) 123-0000' })).toBeNull();
    expect(smsOptInError({ ...base, smsOn: true, phone: '+1 555 123 0000' })).toBeNull();
  });

  it('uses the same consent wording as the web opt-in box', () => {
    expect(SMS_CONSENT_LABEL).toMatch(/Reply STOP to opt out, HELP for help/);
    expect(SMS_CONSENT_LABEL).toMatch(/Message and data rates may apply/);
  });

  it('hides the push section on Android only', () => {
    expect(pushSectionVisible('android')).toBe(false);
    expect(pushSectionVisible('ios')).toBe(true);
  });
});
