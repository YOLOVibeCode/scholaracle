/**
 * "Messages to you": every email, text and push sent to one person, as their own history.
 *
 * Each send is kept as one row (`communication_logs`) for the account that received it
 * (`recipientUserId`), with the children it was about (`studentIds`) and what it was (`kind`).
 * `GET /api/me/messages` lists a person's own rows; `GET /api/me/messages/:id` opens one.
 */

/** What a message was. Stored on each row; the website groups and labels by it. */
export const MESSAGE_KINDS = [
  /** One alert as it happened (a grade drop, a deadline, a child asking for help). */
  'alert',
  /** One message for several newly missing assignments of a child. */
  'missing_summary',
  /** The daily text summary. */
  'text_summary',
  /** The emailed digest. */
  'digest',
  /** The morning snapshot email. */
  'glance',
  /** The Sunday weekly review. */
  'weekly_review',
  /** An assignment reminder (the reminder ladder, or one asked for from the agenda). */
  'reminder',
  /** A parent's nudge to a child. */
  'nudge',
  /** A sign-in link. */
  'sign_in',
  /** An invitation to follow a child. */
  'invite',
  /** A data source has not synced for a while. */
  'sync_stale',
  'other',
] as const;

export type MessageKind = (typeof MESSAGE_KINDS)[number];

export function isMessageKind(value: unknown): value is MessageKind {
  return typeof value === 'string' && (MESSAGE_KINDS as readonly string[]).includes(value);
}

/** The channels a person can be messaged on. */
export const MESSAGE_CHANNELS = ['email', 'sms', 'push', 'in_app'] as const;

export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export function isMessageChannel(value: unknown): value is MessageChannel {
  return typeof value === 'string' && (MESSAGE_CHANNELS as readonly string[]).includes(value);
}

/**
 * Where a message stands. `preview` reached nobody (a test send that was captured);
 * `failed` and `bounced` did not arrive, and `failureReason` says why, as a code.
 */
export type MessageStatus =
  'pending' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'opened' | 'clicked' | 'preview';

/** How long a message row is kept. The database removes it after that (TTL on `expiresAt`). */
export const MESSAGE_RECORD_RETENTION_DAYS = 365;

/** Page size of `GET /api/me/messages` when none is asked for, and the most it gives. */
export const MESSAGES_PAGE_DEFAULT_LIMIT = 25;
export const MESSAGES_PAGE_MAX_LIMIT = 100;

/** A child a message was about, as the reader may see them: id and first name only. */
export interface IMessageChild {
  readonly id: string;
  readonly firstName: string;
}

/** One message in the list. Never the full body: `preview` is its first line. */
export interface IMessageSummary {
  readonly id: string;
  readonly channel: MessageChannel;
  readonly kind: MessageKind;
  readonly subject?: string;
  readonly preview: string;
  /** The children it was about that the reader can see now (others are left out). */
  readonly students: readonly IMessageChild[];
  readonly status: MessageStatus;
  readonly createdAt: string;
  readonly sentAt?: string;
  readonly deliveredAt?: string;
  readonly failedAt?: string;
  /** Why it did not go out or arrive, as a code (`no_consent`, `twilio_30003`, …). */
  readonly failureReason?: string;
}

/** `GET /api/me/messages?cursor&limit&studentId&channel&kind` */
export interface IMessageListResponse {
  readonly success: true;
  readonly data: readonly IMessageSummary[];
  /** Pass as `cursor` for the next (older) page; null when this is the last. */
  readonly nextCursor: string | null;
}

/** `GET /api/me/messages/:id` */
export interface IMessageDetail extends IMessageSummary {
  /** The text that was sent (the plain-text part, for an email). */
  readonly content: string;
  /** An email's HTML with scripts, frames, forms and event handlers removed. */
  readonly html?: string;
  /** Where it went, masked: `j***@example.com`, `+1***0100`. */
  readonly to?: string;
}

export interface IMessageDetailResponse {
  readonly success: true;
  readonly data: IMessageDetail;
}
