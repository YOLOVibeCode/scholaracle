import { MESSAGE_KINDS } from '@scholaracle/contracts';
import {
  channelLabel,
  childBoardHref,
  childNames,
  dayAndTime,
  dayHeading,
  didNotArrive,
  failureWords,
  groupByDay,
  kindLabel,
  localDayKey,
  messageTime,
  messageTitle,
  messagesHref,
  statusWords,
} from './messageWords';

/** A local moment, so the tests read the same in every time zone. */
const at = (y: number, m: number, d: number, h = 9, min = 0): Date => new Date(y, m - 1, d, h, min);
const NOW = at(2026, 12, 6, 12);

describe('kindLabel', () => {
  it('names every kind the API stores in plain words', () => {
    for (const kind of MESSAGE_KINDS) {
      expect(kindLabel(kind)).toMatch(/^[A-Z][a-z -]+$/);
    }
  });

  it.each([
    ['missing_summary', 'Missing-work summary'],
    ['text_summary', 'Daily text summary'],
    ['glance', 'Morning summary'],
    ['digest', 'Digest'],
    ['reminder', 'Reminder'],
    ['sign_in', 'Sign-in link'],
    ['other', 'Message'],
  ] as const)('%s is "%s"', (kind, label) => {
    expect(kindLabel(kind)).toBe(label);
  });
});

describe('channelLabel', () => {
  it('says text, not SMS, and app notification, not push', () => {
    expect(channelLabel('email')).toBe('Email');
    expect(channelLabel('sms')).toBe('Text');
    expect(channelLabel('push')).toBe('App notification');
  });
});

describe('statusWords', () => {
  it.each([
    ['sent', 'Sent', 'good'],
    ['delivered', 'Delivered', 'good'],
    ['opened', 'Opened', 'good'],
    ['failed', 'Not sent', 'bad'],
    ['bounced', 'Did not arrive', 'bad'],
    ['pending', 'Sending', 'waiting'],
    ['preview', 'Test only', 'neutral'],
  ] as const)('%s reads "%s"', (status, label, tone) => {
    expect(statusWords(status)).toEqual({ label, tone });
  });

  it('counts only failed and bounced as not arrived', () => {
    expect(didNotArrive('failed')).toBe(true);
    expect(didNotArrive('bounced')).toBe(true);
    expect(didNotArrive('sent')).toBe(false);
    expect(didNotArrive('preview')).toBe(false);
  });
});

describe('failureWords', () => {
  it('explains the stored codes in plain words', () => {
    expect(failureWords('failed', 'no_consent', 'sms')).toMatch(/not agreed to get texts/);
    expect(failureWords('failed', 'opted_out', 'sms')).toMatch(/replied STOP/);
    expect(failureWords('failed', 'relay_21610', 'sms')).toMatch(/replied STOP/);
    expect(failureWords('failed', 'twilio_30003', 'sms')).toMatch(/phone was off/);
    expect(failureWords('failed', 'twilio_30006', 'sms')).toMatch(/landline/);
    expect(failureWords('failed', 'rate_limited', 'sms')).toMatch(/Too many texts/);
    expect(failureWords('failed', 'relay_http_502', 'sms')).toMatch(/could not be reached/);
    expect(failureWords('failed', 'relay_unreachable', 'sms')).toMatch(/could not be reached/);
  });

  it('reads codes in any case', () => {
    expect(failureWords('failed', 'NO_CONSENT', 'sms')).toMatch(/not agreed/);
  });

  it('turns engineer sentences about push into plain words', () => {
    expect(failureWords('failed', 'No push subscriptions found for user', 'push')).toBe(
      'No phone or browser was set up to get app notifications.'
    );
  });

  it('gives an unknown code a general sentence and the code, for support', () => {
    expect(failureWords('failed', 'twilio_39999', 'sms')).toBe(
      'It could not be sent. (code twilio_39999)'
    );
  });

  it('never shows a stored sentence, which can carry an address', () => {
    const words = failureWords('failed', 'Mailbox j.doe@example.com is full', 'email');
    expect(words).toBe('It could not be sent.');
    expect(words).not.toContain('@');
  });

  it('says a bounced email was not accepted, and leaves out the generic codes', () => {
    expect(failureWords('bounced', undefined, 'email')).toBe(
      'Your email provider did not accept it.'
    );
    expect(failureWords('failed', 'not_delivered', 'push')).toBe('It could not be sent.');
    expect(failureWords('failed', 'send_failed', 'email')).toBe('It could not be sent.');
  });
});

describe('days and times', () => {
  it('takes when it was sent, else when it failed, else when it was made', () => {
    const created = '2026-12-01T10:00:00.000Z';
    expect(messageTime({ createdAt: created, sentAt: '2026-12-02T10:00:00.000Z' }).toISOString()).toBe(
      '2026-12-02T10:00:00.000Z'
    );
    expect(messageTime({ createdAt: created, failedAt: '2026-12-03T10:00:00.000Z' }).toISOString()).toBe(
      '2026-12-03T10:00:00.000Z'
    );
    expect(messageTime({ createdAt: created }).toISOString()).toBe(created);
  });

  it('heads days Today, Yesterday, then by name, with the year only when it differs', () => {
    expect(dayHeading(at(2026, 12, 6, 7), NOW)).toBe('Today');
    expect(dayHeading(at(2026, 12, 5, 23, 59), NOW)).toBe('Yesterday');
    expect(dayHeading(at(2026, 12, 4), NOW)).toBe('Friday, December 4');
    expect(dayHeading(at(2025, 12, 31), NOW)).toBe('Wednesday, December 31, 2025');
  });

  it('crosses a month boundary for Yesterday', () => {
    expect(dayHeading(at(2026, 11, 30, 22), at(2026, 12, 1, 8))).toBe('Yesterday');
  });

  it('gives day and time together where there are no headings', () => {
    expect(dayAndTime(at(2026, 12, 6, 7, 2), NOW)).toBe('Today, 7:02 AM');
    expect(dayAndTime(at(2026, 12, 2, 16, 30), NOW)).toBe('Dec 2, 4:30 PM');
  });

  it('groups newest-first messages by local day, keeping their order', () => {
    const msgs = [
      { id: 'a', createdAt: at(2026, 12, 6, 9).toISOString() },
      { id: 'b', createdAt: at(2026, 12, 6, 7).toISOString() },
      { id: 'c', createdAt: at(2026, 12, 5, 20).toISOString() },
      { id: 'd', createdAt: at(2026, 12, 1, 8).toISOString() },
    ];

    const days = groupByDay(msgs, NOW);

    expect(days.map((d) => d.heading)).toEqual(['Today', 'Yesterday', 'Tuesday, December 1']);
    expect(days.map((d) => d.messages.map((m) => m.id))).toEqual([['a', 'b'], ['c'], ['d']]);
    expect(days[0]?.key).toBe(localDayKey(at(2026, 12, 6)));
  });
});

describe('names, titles and links', () => {
  it('joins child names the way a person would', () => {
    expect(childNames([])).toBe('');
    expect(childNames([{ id: '1', firstName: 'Maya' }])).toBe('Maya');
    expect(
      childNames([
        { id: '1', firstName: 'Maya' },
        { id: '2', firstName: 'Leo' },
      ])
    ).toBe('Maya and Leo');
    expect(
      childNames([
        { id: '1', firstName: 'Maya' },
        { id: '2', firstName: 'Leo' },
        { id: '3', firstName: 'Amy' },
      ])
    ).toBe('Maya, Leo and Amy');
  });

  it('leads with the subject, else the first line, else what it was', () => {
    expect(messageTitle({ subject: 'Your digest', preview: 'Hi', kind: 'digest' })).toBe('Your digest');
    expect(messageTitle({ subject: '  ', preview: 'Maya: 2 missing', kind: 'text_summary' })).toBe(
      'Maya: 2 missing'
    );
    expect(messageTitle({ preview: '', kind: 'sign_in' })).toBe('Sign-in link');
  });

  it('links a child’s board on what needs attention, and Messages narrowed to a child', () => {
    expect(childBoardHref('65b000000000000000000001')).toBe(
      '/dashboard/students/65b000000000000000000001?board=needs_attention'
    );
    expect(messagesHref()).toBe('/dashboard/messages');
    expect(messagesHref('65b000000000000000000001')).toBe(
      '/dashboard/messages?studentId=65b000000000000000000001'
    );
  });
});
