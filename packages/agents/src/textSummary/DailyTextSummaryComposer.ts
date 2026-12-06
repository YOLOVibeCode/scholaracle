import { ObjectId, type Db } from 'mongodb';
import {
  AlertType,
  TEXT_SUMMARY_MAX_CHILDREN,
  type ITextSummaryChild,
} from '@scholaracle/contracts';
import { StudentRepository, type Student } from '@scholaracle/database';
import { resolveAllAlertRecipients } from '../recipient-resolver';
import { buildDailySummarySmsBody, summaryTextOrder } from './textSummaryText';
import { loadChildMissingWork, newMissingWorkSince, summaryChildOf } from './textSummaryPayload';
import {
  messageRecordPath,
  type IComposedSummaryText,
  type IShortLinkMaker,
} from './MissingSummaryTextComposer';

/** A child whose missing work this person gets by text, and the number it goes to. */
export interface ITextSummaryChildRecipient {
  readonly student: Student;
  readonly phone: string;
}

/**
 * The children this person can see and gets alerts about by text, as the alert resolver
 * decides it for each child (`resolveAllAlertRecipients`): the owner by their account's
 * texts and the child's preferences, an adult the child is shared with by their own row
 * (text chosen, alerts on). How they chose to hear (`now`, `digest`, unset) does not matter
 * here: the daily summary covers each of them. A person who left missing work out of the
 * alert types they want for a child does not get that child.
 */
export async function textSummaryChildrenOf(
  database: Db,
  userId: string
): Promise<ITextSummaryChildRecipient[]> {
  if (!ObjectId.isValid(userId)) return [];
  const students = await new StudentRepository(database).findByUserId(userId);
  const out: ITextSummaryChildRecipient[] = [];
  for (const student of students) {
    const studentId = student._id?.toString();
    if (studentId === undefined) continue;
    const people = await resolveAllAlertRecipients(studentId, database);
    const me = people.find(
      (person) =>
        person.userId === userId &&
        person.recipientType !== 'student' &&
        typeof person.parentPhone === 'string' &&
        person.parentPhone !== ''
    );
    if (me?.parentPhone === undefined) continue;
    const types = me.alertTypes;
    if (types && types.length > 0 && !types.includes(AlertType.MISSING_ASSIGNMENT)) continue;
    out.push({ student, phone: me.parentPhone });
  }
  return out;
}

export type DailyTextSummary =
  /** The person gets no child's alerts by text. */
  | { readonly outcome: 'no_texts' }
  /** Nothing is missing for any of their children: no text today. */
  | { readonly outcome: 'nothing_missing' }
  | {
      readonly outcome: 'ready';
      readonly phone: string;
      readonly studentIds: readonly string[];
      readonly text: IComposedSummaryText;
    };

/**
 * One person's daily text summary: for each child they get texts about, everything missing
 * now (the action board's count) and how much of it is new since `since` (their previous
 * summary). Children with nothing missing are left out; with none left there is no text.
 * The short link is made only for a text that will be sent.
 */
export class DailyTextSummaryComposer {
  constructor(
    private readonly _database: Db,
    private readonly _links: IShortLinkMaker
  ) {}

  public async compose(userId: string, since: Date, now: Date): Promise<DailyTextSummary> {
    const children = await textSummaryChildrenOf(this._database, userId);
    if (children.length === 0) return { outcome: 'no_texts' };

    const lines: ITextSummaryChild[] = [];
    for (const { student } of children) {
      const missing = await loadChildMissingWork(this._database, student, now);
      if (missing.length === 0) continue;
      const fresh = await newMissingWorkSince(this._database, student, since);
      lines.push(summaryChildOf(student, missing, fresh));
    }
    if (lines.length === 0) return { outcome: 'nothing_missing' };

    const ordered = summaryTextOrder(lines).slice(0, TEXT_SUMMARY_MAX_CHILDREN);
    const logId = new ObjectId().toHexString();
    const link = await this._links.createShortLink({
      recipientUserId: userId,
      targetPath: messageRecordPath(logId),
      kind: 'text_summary',
      signIn: true,
    });
    return {
      outcome: 'ready',
      // Every child's row names the same person's number; the first one stands for all.
      phone: children[0]!.phone,
      studentIds: ordered.map((child) => child.studentId),
      text: {
        body: buildDailySummarySmsBody(summaryTextOrder(lines), link.url),
        logId,
        summary: { generatedAt: now.toISOString(), children: ordered },
      },
    };
  }
}
