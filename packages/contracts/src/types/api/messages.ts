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

/** The most children a summary keeps on its record; a family rarely has more. */
export const TEXT_SUMMARY_MAX_CHILDREN = 10;

/** The most missing assignments a summary keeps per child; the counts still cover every one. */
export const TEXT_SUMMARY_MAX_ITEMS = 25;

/** One missing assignment on a texted summary's page. */
export interface ITextSummaryItem {
  readonly title: string;
  readonly course: string;
  /** When it was due (ISO), by the shared due-date rule; absent when the portal gave none. */
  readonly dueAt?: string;
  /** Whole days late on the family's calendar. */
  readonly daysAgo?: number;
  /** New in this text: missing since the previous daily summary, or found by this sync. */
  readonly isNew: boolean;
}

/** One child on a texted summary's page. */
export interface ITextSummaryChild {
  readonly studentId: string;
  /** First name, as the text named them. */
  readonly name: string;
  /** Everything missing for the child when the text was made (the action board's count). */
  readonly missingTotal: number;
  /** How many of those are new (see `ITextSummaryItem.isNew`). */
  readonly missingNew: number;
  /** New ones first, then the most overdue; at most TEXT_SUMMARY_MAX_ITEMS. */
  readonly items: readonly ITextSummaryItem[];
}

/**
 * What a texted summary (`text_summary`, `missing_summary`) said, per child, kept on its
 * record so the page its short link opens can show the detail a text has no room for.
 */
export interface ITextSummaryPayload {
  /** When the counts were taken (ISO). */
  readonly generatedAt: string;
  readonly children: readonly ITextSummaryChild[];
}

function nonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function readSummaryItem(raw: unknown): ITextSummaryItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['title'] !== 'string' || typeof r['course'] !== 'string') return null;
  const daysAgo = nonNegativeInt(r['daysAgo']);
  return {
    title: r['title'],
    course: r['course'],
    ...(typeof r['dueAt'] === 'string' && r['dueAt'] !== '' ? { dueAt: r['dueAt'] } : {}),
    ...(daysAgo !== null ? { daysAgo } : {}),
    isNew: r['isNew'] === true,
  };
}

function readSummaryChild(raw: unknown): ITextSummaryChild | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const total = nonNegativeInt(r['missingTotal']);
  const fresh = nonNegativeInt(r['missingNew']);
  if (typeof r['studentId'] !== 'string' || total === null || fresh === null) return null;
  const items = Array.isArray(r['items']) ? r['items'] : [];
  return {
    studentId: r['studentId'],
    name: typeof r['name'] === 'string' ? r['name'] : '',
    missingTotal: total,
    missingNew: fresh,
    items: items
      .slice(0, TEXT_SUMMARY_MAX_ITEMS)
      .map(readSummaryItem)
      .filter((item): item is ITextSummaryItem => item !== null),
  };
}

/**
 * A stored summary as the wire may carry it, or null when it is not one. Rows are read
 * back for a year: whatever does not have the shape is left out, never passed through.
 */
export function readTextSummaryPayload(value: unknown): ITextSummaryPayload | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (!Array.isArray(r['children'])) return null;
  return {
    generatedAt: typeof r['generatedAt'] === 'string' ? r['generatedAt'] : '',
    children: r['children']
      .slice(0, TEXT_SUMMARY_MAX_CHILDREN)
      .map(readSummaryChild)
      .filter((child): child is ITextSummaryChild => child !== null),
  };
}

/** `GET /api/me/messages/:id` */
export interface IMessageDetail extends IMessageSummary {
  /** The text that was sent (the plain-text part, for an email). */
  readonly content: string;
  /** An email's HTML with scripts, frames, forms and event handlers removed. */
  readonly html?: string;
  /** Where it went, masked: `j***@example.com`, `+1***0100`. */
  readonly to?: string;
  /**
   * A texted summary's detail, per child (`text_summary`, `missing_summary`). Only the
   * children the reader can see now are in it.
   */
  readonly summary?: ITextSummaryPayload;
}

export interface IMessageDetailResponse {
  readonly success: true;
  readonly data: IMessageDetail;
}

/**
 * When missing work is serious enough to text a parent at once, even one who keeps their
 * texts for the daily summary. Either rule is enough; both are adjustable here.
 *
 * - at least this many items newly missing for one child in one react after a sync;
 * - or an item still missing this many school days after it first went missing.
 */
export const ESCALATION_MIN_NEW = 3;
export const ESCALATION_STILL_MISSING_SCHOOL_DAYS = 2;

/** The most new items an escalation event keeps (to mark them on the record); counts are exact. */
export const ESCALATION_MAX_EVENT_ITEMS = 25;
