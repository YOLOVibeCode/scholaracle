import { ObjectId, type Db } from 'mongodb';
import {
  readMissingSummary,
  type ITextSummaryItem,
  type ITextSummaryPayload,
} from '@scholaracle/contracts';
import { StudentRepository, type ICreateShortLinkInput } from '@scholaracle/database';
import { buildMissingSyncSmsBody } from './textSummaryText';
import {
  isNewMissingWork,
  loadChildMissingWork,
  missingWorkKey,
  summaryChildOf,
  type INewMissingWork,
} from './textSummaryPayload';

/** A summary text ready to send, with the id its record must be written under. */
export interface IComposedSummaryText {
  readonly body: string;
  /** The id of the message record the text's short link opens (`/dashboard/messages/<id>`). */
  readonly logId: string;
  readonly summary: ITextSummaryPayload;
}

/** What the composers need from `ShortLinkService`. */
export interface IShortLinkMaker {
  createShortLink(input: ICreateShortLinkInput): Promise<{ readonly url: string }>;
}

/** The path a summary's short link opens: the text's own message record. */
export function messageRecordPath(logId: string): string {
  return `/dashboard/messages/${logId}`;
}

/** What the after-sync text is about: the child, the person, and the alert's data. */
export interface IMissingSyncTextInput {
  readonly recipientUserId: string;
  readonly studentId: string;
  /** The notify job's `relatedData` (`buildMissingSummaryData`). */
  readonly triggerData: unknown;
}

/** Builds the after-sync missing-work text; null when it cannot be built here. */
export interface IMissingSyncTextComposer {
  compose(input: IMissingSyncTextInput): Promise<IComposedSummaryText | null>;
}

interface INewWork {
  readonly count: number;
  readonly fresh: INewMissingWork;
  /** The new work as the alert lists it, to show what the board does not list yet. */
  readonly items: readonly INewWorkItem[];
}

interface INewWorkItem {
  readonly item: ITextSummaryItem;
  readonly key: string;
  /** The assignment's id, when the alert names it (a single-assignment alert does). */
  readonly externalId?: string;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

/** The work this sync found newly missing, from the alert (one item, or a summary of several). */
function newWorkOf(triggerData: unknown): INewWork {
  const data = recordOf(triggerData);
  const summary = readMissingSummary(data);
  const externalIds = new Set<string>();
  const keys = new Set<string>();
  const items: INewWorkItem[] = [];
  const add = (
    title: string,
    course: string,
    dueAt: unknown,
    daysAgo: unknown,
    externalId?: string
  ): void => {
    const key = missingWorkKey(title, dueAt);
    keys.add(key);
    if (externalId !== undefined) externalIds.add(externalId);
    items.push({
      item: {
        title,
        course,
        ...(typeof dueAt === 'string' && dueAt !== '' ? { dueAt } : {}),
        ...(typeof daysAgo === 'number' && daysAgo >= 0 ? { daysAgo } : {}),
        isNew: true,
      },
      key,
      ...(externalId !== undefined ? { externalId } : {}),
    });
  };
  if (summary !== null) {
    for (const item of summary.items) add(item.title, item.course, item.dueAt, item.daysAgo);
    return { count: summary.count, fresh: { externalIds, keys }, items };
  }
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  add(
    text(data['assignment']) || text(data['title']) || 'an assignment',
    text(data['course']) || 'a course',
    data['dueAt'],
    data['daysAgo'],
    text(data['externalId']) || undefined
  );
  return { count: 1, fresh: { externalIds, keys }, items };
}

/**
 * The text after a sync that found new missing work for a child, for one person:
 * "Christian 2 new missing (5 total)." with a short link to its own record, whose page lists
 * the work. The total is counted at send time by the action board's rule.
 */
export class MissingSummaryTextComposer implements IMissingSyncTextComposer {
  private readonly _students: StudentRepository;

  constructor(
    private readonly _database: Db,
    private readonly _links: IShortLinkMaker,
    private readonly _clock: () => Date = (): Date => new Date()
  ) {
    this._students = new StudentRepository(_database);
  }

  public async compose(input: IMissingSyncTextInput): Promise<IComposedSummaryText | null> {
    if (!ObjectId.isValid(input.studentId) || !ObjectId.isValid(input.recipientUserId)) {
      return null;
    }
    const student = await this._students.findById(input.studentId);
    // Only for a person who can still see the child: the page would show them nothing else.
    if (!student || !student.hasAccess(input.recipientUserId)) return null;

    const now = this._clock();
    const found = newWorkOf(input.triggerData);
    const missing = await loadChildMissingWork(this._database, student, now);
    // New work the board does not list (yet) is still shown and counted.
    const listedKeys = new Set(
      missing
        .filter((work) => isNewMissingWork(work, found.fresh))
        .map((work) => missingWorkKey(work.title, work.rawDueAt))
    );
    const listedIds = new Set(missing.map((work) => work.assignmentExternalId));
    const extra = found.items
      .filter(
        (entry) =>
          !listedKeys.has(entry.key) &&
          (entry.externalId === undefined || !listedIds.has(entry.externalId))
      )
      .map((entry) => entry.item);
    const child = summaryChildOf(student, missing, found.fresh, extra, found.count);

    const logId = new ObjectId().toHexString();
    const link = await this._links.createShortLink({
      recipientUserId: input.recipientUserId,
      targetPath: messageRecordPath(logId),
      kind: 'missing_summary',
      signIn: true,
    });
    return {
      body: buildMissingSyncSmsBody(
        { name: student.name, missingTotal: child.missingTotal, missingNew: child.missingNew },
        link.url
      ),
      logId,
      summary: { generatedAt: now.toISOString(), children: [child] },
    };
  }
}
