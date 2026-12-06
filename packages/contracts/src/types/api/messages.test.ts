import {
  MESSAGE_KINDS,
  TEXT_SUMMARY_MAX_ITEMS,
  isMessageChannel,
  isMessageKind,
  readTextSummaryPayload,
} from './messages';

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

describe('readTextSummaryPayload', () => {
  const child = {
    studentId: '65b000000000000000000001',
    name: 'Kit',
    missingTotal: 2,
    missingNew: 1,
    items: [
      {
        title: 'Lab report',
        course: 'Biology',
        dueAt: '2026-12-02T18:00:00.000Z',
        daysAgo: 2,
        isNew: true,
      },
      { title: 'Cell diagram', course: 'Biology', isNew: false },
    ],
  };

  it('reads a stored summary back as it was written', () => {
    const stored = { generatedAt: '2026-12-04T22:00:00.000Z', children: [child] };
    expect(readTextSummaryPayload(stored)).toEqual(stored);
  });

  it('is null for anything that is not a summary', () => {
    expect(readTextSummaryPayload(undefined)).toBeNull();
    expect(readTextSummaryPayload('summary')).toBeNull();
    expect(readTextSummaryPayload({ children: 'none' })).toBeNull();
  });

  it('leaves out what does not have the shape, and keeps no more items than the cap', () => {
    const many = Array.from({ length: TEXT_SUMMARY_MAX_ITEMS + 5 }, (_, i) => ({
      title: `Item ${i}`,
      course: 'Math',
      isNew: false,
    }));
    const read = readTextSummaryPayload({
      generatedAt: 7,
      children: [
        { ...child, items: [...many, { title: 3 }], extra: '<script>' },
        { studentId: 'x', name: 'No counts' },
        null,
      ],
    });

    expect(read?.generatedAt).toBe('');
    expect(read?.children).toHaveLength(1);
    expect(read?.children[0]?.items).toHaveLength(TEXT_SUMMARY_MAX_ITEMS);
    expect(read?.children[0]).not.toHaveProperty('extra');
  });
});
