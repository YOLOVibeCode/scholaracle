import { MESSAGE_KINDS, isMessageChannel, isMessageKind } from './messages';

describe('message kinds and channels', () => {
  it('knows every kind the history records, and nothing else', () => {
    expect(MESSAGE_KINDS).toEqual([
      'alert',
      'missing_summary',
      'text_summary',
      'digest',
      'glance',
      'weekly_review',
      'reminder',
      'nudge',
      'sign_in',
      'invite',
      'sync_stale',
      'other',
    ]);
    expect(isMessageKind('nudge')).toBe(true);
    expect(isMessageKind('gossip')).toBe(false);
    expect(isMessageKind(undefined)).toBe(false);
  });

  it('knows the message channels, and not the ones staff log', () => {
    expect(['email', 'sms', 'push', 'in_app'].every(isMessageChannel)).toBe(true);
    expect(isMessageChannel('phone')).toBe(false);
    expect(isMessageChannel('support_ticket')).toBe(false);
  });
});
