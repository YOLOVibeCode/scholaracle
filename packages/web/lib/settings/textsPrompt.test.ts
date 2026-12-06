import type { IUserSettingsResponse } from '@/lib/api/settings';
import { settingsTextsOn, shouldShowTextsPrompt, textsPromptSnoozed } from './textsPrompt';

const NOW = new Date('2026-12-06T18:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY_MS).toISOString();

interface ISaved {
  readonly phone?: string;
  readonly smsConsent?: boolean;
  readonly sms?: boolean;
  readonly dismissedAt?: string | null;
  readonly noProfile?: boolean;
}

/** What GET /api/settings returns for an account with these text settings. */
function settings(saved: ISaved = {}): IUserSettingsResponse {
  return {
    dashboard: {
      gradeDisplay: 'letter',
      ...(saved.dismissedAt !== undefined ? { textsPromptDismissedAt: saved.dismissedAt } : {}),
    },
    notifications: { push: true, email: true, sms: saved.sms ?? false },
    alerts: { gradeDrop: 5, daysBeforeDeadline: 2, lowGradeThreshold: 80 },
    ...(saved.noProfile
      ? {}
      : {
          profile: {
            name: 'A Parent',
            email: 'parent@example.com',
            phone: saved.phone ?? '',
            smsConsent: saved.smsConsent ?? false,
            oauthProviders: [],
          },
        }),
  };
}

const TEXTS_ON: ISaved = { phone: '+15125550100', smsConsent: true, sms: true };

describe('settingsTextsOn', () => {
  it('is on only with a number, the opt-in and the SMS switch', () => {
    expect(settingsTextsOn(settings(TEXTS_ON))).toBe(true);
    expect(settingsTextsOn(settings({ ...TEXTS_ON, phone: '  ' }))).toBe(false);
    expect(settingsTextsOn(settings({ ...TEXTS_ON, smsConsent: false }))).toBe(false);
    expect(settingsTextsOn(settings({ ...TEXTS_ON, sms: false }))).toBe(false);
  });

  it('says nothing when the settings did not load (no profile)', () => {
    expect(settingsTextsOn(settings({ noProfile: true }))).toBeUndefined();
  });
});

describe('textsPromptSnoozed', () => {
  it('holds for 14 days after "Not now", then lets go', () => {
    expect(textsPromptSnoozed(daysAgo(0), NOW)).toBe(true);
    expect(textsPromptSnoozed(daysAgo(13.9), NOW)).toBe(true);
    expect(textsPromptSnoozed(daysAgo(14), NOW)).toBe(false);
    expect(textsPromptSnoozed(daysAgo(30), NOW)).toBe(false);
  });

  it('does not hold without a time it can read', () => {
    expect(textsPromptSnoozed(undefined, NOW)).toBe(false);
    expect(textsPromptSnoozed(null, NOW)).toBe(false);
    expect(textsPromptSnoozed('not a time', NOW)).toBe(false);
  });
});

describe('shouldShowTextsPrompt', () => {
  const show = (saved: ISaved, followsChildren = true): boolean =>
    shouldShowTextsPrompt({ settings: settings(saved), followsChildren, now: NOW });

  it('shows to a parent who follows a child and has no number', () => {
    expect(show({})).toBe(true);
  });

  it('shows when the number is there but the opt-in or the switch is not', () => {
    expect(show({ phone: '+15125550100' })).toBe(true);
    expect(show({ ...TEXTS_ON, sms: false })).toBe(true);
  });

  it('goes away once texts are on', () => {
    expect(show(TEXTS_ON)).toBe(false);
  });

  it('is hidden for 14 days after "Not now", and back after that', () => {
    expect(show({ dismissedAt: daysAgo(3) })).toBe(false);
    expect(show({ dismissedAt: daysAgo(15) })).toBe(true);
    expect(show({ dismissedAt: null })).toBe(true);
  });

  it('is not shown to an account that follows no child yet', () => {
    expect(show({}, false)).toBe(false);
  });

  it('is not shown while the settings load or when they could not be read', () => {
    expect(shouldShowTextsPrompt({ settings: null, followsChildren: true, now: NOW })).toBe(false);
    expect(show({ noProfile: true })).toBe(false);
  });
});
