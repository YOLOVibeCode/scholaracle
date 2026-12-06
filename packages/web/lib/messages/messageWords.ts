/**
 * The words the Messages pages use for what the API stores as codes: a message's kind,
 * channel and status, why it did not arrive, and the day it was sent.
 */
import type {
  IMessageChild,
  IMessageSummary,
  MessageChannel,
  MessageKind,
  MessageStatus,
} from '@scholaracle/contracts';

const KIND_LABELS: Readonly<Record<MessageKind, string>> = {
  alert: 'Alert',
  missing_summary: 'Missing-work summary',
  text_summary: 'Daily text summary',
  digest: 'Digest',
  // The "Student at a Glance" email. Its hour is each adult's own (7 am unless changed).
  glance: 'Morning summary',
  weekly_review: 'Weekly review',
  reminder: 'Reminder',
  nudge: 'Nudge',
  sign_in: 'Sign-in link',
  invite: 'Invitation',
  sync_stale: 'Out-of-date school data',
  other: 'Message',
};

/** What a message was, in plain words ("Missing-work summary"). */
export function kindLabel(kind: MessageKind): string {
  return KIND_LABELS[kind] ?? 'Message';
}

const CHANNEL_LABELS: Readonly<Record<MessageChannel, string>> = {
  email: 'Email',
  sms: 'Text',
  push: 'App notification',
  in_app: 'In the app',
};

/** How it went out ("Email", "Text", "App notification"). */
export function channelLabel(channel: MessageChannel): string {
  return CHANNEL_LABELS[channel] ?? 'Message';
}

/** The channels the list can be narrowed to, in the order the filter shows them. */
export const FILTER_CHANNELS: readonly MessageChannel[] = ['email', 'sms', 'push'];

/** How a status is drawn: the word and its tone. */
export interface IStatusWords {
  readonly label: string;
  readonly tone: 'good' | 'bad' | 'waiting' | 'neutral';
}

/** Where a message stands, in plain words ("Delivered", "Not sent"). */
export function statusWords(status: MessageStatus): IStatusWords {
  switch (status) {
    case 'delivered':
      return { label: 'Delivered', tone: 'good' };
    case 'opened':
      return { label: 'Opened', tone: 'good' };
    case 'clicked':
      return { label: 'Link opened', tone: 'good' };
    case 'sent':
      return { label: 'Sent', tone: 'good' };
    case 'failed':
      return { label: 'Not sent', tone: 'bad' };
    case 'bounced':
      return { label: 'Did not arrive', tone: 'bad' };
    case 'pending':
      return { label: 'Sending', tone: 'waiting' };
    case 'preview':
      return { label: 'Test only', tone: 'neutral' };
    default:
      return { label: String(status), tone: 'neutral' };
  }
}

/** Whether a status means the message did not reach the person. */
export function didNotArrive(status: MessageStatus): boolean {
  return status === 'failed' || status === 'bounced';
}

const TEXT_STOPPED =
  'Your number replied STOP. Text START to Scholarmancy to get texts again.';
const NOT_A_MOBILE = 'That number cannot get texts (it may be a landline).';
const BAD_NUMBER = 'The phone number on your account is not a valid mobile number.';
const SERVICE_DOWN = 'Our text service could not be reached. Later messages will try again.';

/**
 * Why a message did not arrive, in plain words, by the code the server stored
 * (`no_consent`, `relay_21610`, `twilio_30003`, …).
 */
const FAILURE_WORDS: Readonly<Record<string, string>> = {
  no_consent: 'You have not agreed to get texts. Turn texts on in Settings.',
  opted_out: TEXT_STOPPED,
  relay_21610: TEXT_STOPPED,
  twilio_21610: TEXT_STOPPED,
  invalid_phone: BAD_NUMBER,
  relay_21211: BAD_NUMBER,
  twilio_21211: BAD_NUMBER,
  relay_21408: 'Texts are not sent to that phone number’s country or region.',
  twilio_21408: 'Texts are not sent to that phone number’s country or region.',
  relay_21614: NOT_A_MOBILE,
  relay_21635: NOT_A_MOBILE,
  twilio_21614: NOT_A_MOBILE,
  twilio_30006: NOT_A_MOBILE,
  rate_limited: 'Too many texts went out at once, so this one was held back.',
  relay_20429: 'Too many texts went out at once, so this one was held back.',
  relay_unreachable: SERVICE_DOWN,
  twilio_30003: 'The phone was off or out of range, and the carrier gave up.',
  twilio_30004: 'The phone or its carrier blocked the text.',
  twilio_30005: 'The carrier does not know that number, or it is no longer in service.',
  twilio_30007: 'The carrier filtered the text as unwanted.',
  twilio_30008: 'The carrier could not deliver the text.',
};

/**
 * Error sentences some senders store instead of a code. They name no address, but they are
 * written for engineers: each gets its own plain words.
 */
const FAILURE_SENTENCES: readonly (readonly [RegExp, string])[] = [
  [/no push subscriptions/i, 'No phone or browser was set up to get app notifications.'],
  [/push delivery not configured/i, 'App notifications were not working on our side.'],
];

/** A stored reason that is a code (`twilio_30003`), not a sentence that could name anyone. */
const CODE = /^[a-z0-9_]{1,40}$/i;

/**
 * Why a message did not arrive, in plain words. Unknown codes get a general sentence with the
 * code after it (for support); a stored sentence is never shown as it is, since it can carry
 * an address.
 */
export function failureWords(
  status: MessageStatus,
  reason: string | undefined,
  channel: MessageChannel
): string {
  const code = reason?.trim() ?? '';
  const known = FAILURE_WORDS[code.toLowerCase()];
  if (known !== undefined) return known;
  if (/^relay_http_5\d\d$/i.test(code) || /^relay_http_408$/i.test(code)) return SERVICE_DOWN;
  for (const [pattern, words] of FAILURE_SENTENCES) {
    if (pattern.test(code)) return words;
  }
  const general =
    status === 'bounced'
      ? channel === 'email'
        ? 'Your email provider did not accept it.'
        : 'It did not arrive.'
      : 'It could not be sent.';
  const isShowableCode =
    CODE.test(code) && code !== 'not_delivered' && code !== 'send_failed';
  return isShowableCode ? `${general} (code ${code})` : general;
}

/** When a message happened: when it was sent, else when it failed, else when it was made. */
export function messageTime(message: Pick<IMessageSummary, 'sentAt' | 'failedAt' | 'createdAt'>): Date {
  return new Date(message.sentAt ?? message.failedAt ?? message.createdAt);
}

/** The local calendar day of a moment, as `YYYY-MM-DD`. */
export function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** "Today", "Yesterday", "Friday, December 4", or with the year when it is not this year. */
export function dayHeading(date: Date, now: Date = new Date()): string {
  const today = localDayKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const key = localDayKey(date);
  if (key === today) return 'Today';
  if (key === localDayKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}

/** The time of day, "7:02 AM". */
export function timeOfDay(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** A moment in a list with no day headings: "Today, 7:02 AM", "Dec 4, 7:02 AM". */
export function dayAndTime(date: Date, now: Date = new Date()): string {
  const heading = dayHeading(date, now);
  const day =
    heading === 'Today' || heading === 'Yesterday'
      ? heading
      : date.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
        });
  return `${day}, ${timeOfDay(date)}`;
}

/** A full moment, "Fri, Dec 4, 2026, 7:02 AM". */
export function fullTime(date: Date): string {
  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** One day of the list: its heading and its messages, newest first. */
export interface IMessageDay<T> {
  readonly key: string;
  readonly heading: string;
  readonly messages: readonly T[];
}

/**
 * Messages (already newest first) grouped by the local day they were sent, in the same order.
 */
export function groupByDay<T extends Pick<IMessageSummary, 'sentAt' | 'failedAt' | 'createdAt'>>(
  messages: readonly T[],
  now: Date = new Date()
): IMessageDay<T>[] {
  const days: { key: string; heading: string; messages: T[] }[] = [];
  for (const message of messages) {
    const at = messageTime(message);
    const key = localDayKey(at);
    const last = days[days.length - 1];
    if (last !== undefined && last.key === key) {
      last.messages.push(message);
    } else {
      days.push({ key, heading: dayHeading(at, now), messages: [message] });
    }
  }
  return days;
}

/** "Maya", "Maya and Leo", "Maya, Leo and Amy"; empty when the message names no child. */
export function childNames(students: readonly IMessageChild[]): string {
  const names = students.map((s) => s.firstName);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The line a list row leads with: the subject, else the first line, else what it was. */
export function messageTitle(message: Pick<IMessageSummary, 'subject' | 'preview' | 'kind'>): string {
  const subject = message.subject?.trim();
  if (subject) return subject;
  const preview = message.preview.trim();
  return preview || kindLabel(message.kind);
}

/** The board of a child, opened on what needs attention (the `board` param is read by #265). */
export function childBoardHref(studentId: string): string {
  return `/dashboard/students/${encodeURIComponent(studentId)}?board=needs_attention`;
}

/** The Messages page, optionally narrowed to one child. */
export function messagesHref(studentId?: string): string {
  return studentId
    ? `/dashboard/messages?studentId=${encodeURIComponent(studentId)}`
    : '/dashboard/messages';
}
