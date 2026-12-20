import type { Db, Document } from 'mongodb';
import { AlertType } from '@scholaracle/contracts';
import { AlertRepository, StudentRepository, type Student } from '@scholaracle/database';
import {
  composeClosedTermSummary,
  composeMarksSummary,
  slcQueryForChild,
  type ITermSummaryClass,
  type ITermSummaryData,
  type ITermSummaryMark,
} from '@scholaracle/agents';
import type { MongoQueue } from '@scholaracle/agents';
import { MIN_GRADED_FOR_LOW_GRADE_ALERT } from '../../students/thinGrade';

const SIS_PROVIDERS = ['skyward', 'aeries'];
const SENT = 'slc_term_summary_sent';

interface ITermRow {
  readonly rawCourseId: string;
  readonly termName: string;
  readonly termStart?: string;
  readonly termEnd?: string;
  readonly percent: number;
}

/** The newest grading period of each class that has ended, and the period before it. */
function closedTermClasses(
  rows: readonly ITermRow[],
  today: string
): {
  termName: string;
  termStart?: string;
  termEnd?: string;
  classes: Map<string, ITermRow[]>;
} | null {
  const ended = rows.filter((r) => r.termEnd !== undefined && r.termEnd < today);
  if (ended.length === 0) return null;
  const newest = ended.reduce((a, b) => ((b.termEnd ?? '') > (a.termEnd ?? '') ? b : a));
  const classes = new Map<string, ITermRow[]>();
  for (const r of rows) {
    const list = classes.get(r.rawCourseId) ?? [];
    list.push(r);
    classes.set(r.rawCourseId, list);
  }
  return {
    termName: newest.termName,
    ...(newest.termStart !== undefined ? { termStart: newest.termStart } : {}),
    ...(newest.termEnd !== undefined ? { termEnd: newest.termEnd } : {}),
    classes,
  };
}

/** Tells once: true the first time `key` is claimed for this child, false after. */
async function claim(database: Db, key: Record<string, unknown>): Promise<boolean> {
  const res = await database
    .collection(SENT)
    .updateOne(key, { $setOnInsert: { ...key, at: new Date() } }, { upsert: true });
  return res.upsertedCount === 1;
}

async function courseNames(
  database: Db,
  userId: string,
  ids: readonly string[]
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const docs = await database
    .collection('slc_courses')
    .find({ userId, deletedAt: null, externalId: { $in: [...ids] } })
    .toArray();
  for (const c of docs) {
    const title = (c['record'] as Record<string, unknown> | undefined)?.['title'];
    if (typeof c['externalId'] === 'string' && typeof title === 'string') {
      names.set(c['externalId'], title);
    }
  }
  return names;
}

export interface ITermSummaryJob {
  readonly student: Student;
  readonly data: ITermSummaryData;
  readonly termName?: string;
}

/**
 * What one child is due to hear: a closed grading period not told yet, and newly posted
 * semester / exam / final marks not told yet. Reads only; `claim` is called by the sender.
 * `isTold` lets a preview run without marking anything.
 */
export async function dueTermSummaries(params: {
  readonly database: Db;
  readonly userId: string;
  readonly student: Student;
  readonly now: Date;
  readonly webOrigin: string;
  readonly isTold: (key: Record<string, unknown>) => Promise<boolean>;
}): Promise<Array<{ data: ITermSummaryData; keys: Array<Record<string, unknown>> }>> {
  const { database, userId, student, now } = params;
  const studentMongoId = student._id?.toString();
  if (!studentMongoId || !student.studentId) return [];
  if (student.termSummary?.enabled === false) return [];

  const history = await database
    .collection('slc_grade_history')
    .find({
      userId,
      studentExternalId: student.studentId,
      provider: { $in: SIS_PROVIDERS },
    })
    .sort({ date: 1 })
    .toArray();

  const dashboardUrl = `${params.webOrigin.replace(/\/+$/, '')}/dashboard/students/${studentMongoId}/grades`;
  const out: Array<{ data: ITermSummaryData; keys: Array<Record<string, unknown>> }> = [];

  // Last grade per class per period.
  const lastByTerm = new Map<string, ITermRow>();
  for (const h of history) {
    const rawCourseId = h['courseExternalId'];
    const termName = h['termName'];
    const percent = h['percentGrade'];
    if (
      typeof rawCourseId !== 'string' ||
      typeof termName !== 'string' ||
      typeof percent !== 'number'
    ) {
      continue;
    }
    lastByTerm.set(`${rawCourseId}\u0000${termName}`, {
      rawCourseId,
      termName,
      ...(typeof h['termStart'] === 'string' ? { termStart: h['termStart'] } : {}),
      ...(typeof h['termEnd'] === 'string' ? { termEnd: h['termEnd'] } : {}),
      percent,
    });
  }
  const rows = [...lastByTerm.values()];
  const names = await courseNames(database, userId, [
    ...new Set(history.map((h) => String(h['courseExternalId']))),
  ]);

  // 1. A closed grading period.
  const today = now.toISOString().slice(0, 10);
  const closed = closedTermClasses(rows, today);
  if (closed) {
    const key = {
      userId,
      studentId: studentMongoId,
      kind: 'closed',
      termName: closed.termName,
      termStart: closed.termStart ?? null,
    };
    if (!(await params.isTold(key))) {
      const childFilter = await slcQueryForChild(database, student);
      const work =
        childFilter === null
          ? []
          : await database.collection('slc_assignments').find(childFilter).toArray();
      const gradedDue = new Map<string, string[]>();
      for (const a of work as Document[]) {
        const rec = a['record'] as Record<string, unknown> | undefined;
        const cid = a['courseExternalId'];
        if (rec?.['status'] !== 'graded' || typeof cid !== 'string') continue;
        if (typeof rec['dueAt'] !== 'string') continue;
        const list = gradedDue.get(cid) ?? [];
        list.push(rec['dueAt'].slice(0, 10));
        gradedDue.set(cid, list);
      }
      const classes: ITermSummaryClass[] = [];
      for (const [rawId, list] of closed.classes) {
        const mine = list.find((r) => r.termName === closed.termName);
        if (!mine) continue;
        const earlier = list
          .filter(
            (r) =>
              r.termName !== closed.termName && (r.termStart ?? '') < (closed.termStart ?? '\uffff')
          )
          .sort((a, b) => (b.termStart ?? '').localeCompare(a.termStart ?? ''))[0];
        const inPeriod = (gradedDue.get(rawId) ?? []).filter(
          (d) =>
            (closed.termStart === undefined || d >= closed.termStart) &&
            (closed.termEnd === undefined || d <= closed.termEnd)
        ).length;
        classes.push({
          course: names.get(rawId) ?? 'a class',
          percent: mine.percent,
          ...(earlier ? { previousPercent: earlier.percent } : {}),
          isThin: closed.termStart !== undefined && inPeriod < MIN_GRADED_FOR_LOW_GRADE_ALERT,
        });
      }
      if (classes.length > 0) {
        out.push({
          data: composeClosedTermSummary({
            studentName: student.name,
            termName: closed.termName,
            classes,
            settings: student.termSummary,
            dashboardUrl,
          }),
          keys: [key],
        });
      }
    }
  }

  // 2. Semester, exam and final marks the school posted since the last message.
  const latestMarks = new Map<string, Record<string, unknown>>();
  for (const h of history) {
    if (h['periodGrades'] && typeof h['courseExternalId'] === 'string') {
      latestMarks.set(h['courseExternalId'], h['periodGrades'] as Record<string, unknown>);
    }
  }
  const marks: ITermSummaryMark[] = [];
  const markKeys: Array<Record<string, unknown>> = [];
  for (const [rawId, posted] of latestMarks) {
    for (const [label, value] of Object.entries(posted)) {
      if (typeof value !== 'string' || value === '') continue;
      const key = { userId, studentId: studentMongoId, kind: 'mark', course: rawId, label };
      if (await params.isTold(key)) continue;
      marks.push({ course: names.get(rawId) ?? 'a class', label, value });
      markKeys.push(key);
    }
  }
  if (marks.length > 0) {
    out.push({
      data: composeMarksSummary({ studentName: student.name, marks, dashboardUrl }),
      keys: markKeys,
    });
  }
  return out;
}

/**
 * After a sync: tells each child's adults about a grading period that just closed and about
 * newly posted semester, exam and final marks, once each. Goes through the notify queue, so
 * every adult's own channels, quiet hours and alert-type choices apply.
 */
export async function queueTermSummaries(params: {
  readonly database: Db;
  readonly userId: string;
  readonly queue: Pick<MongoQueue, 'add'>;
  readonly now: Date;
  readonly webOrigin: string;
}): Promise<number> {
  const students = await new StudentRepository(params.database).findOwnedByUserId(params.userId);
  const alertRepo = new AlertRepository(params.database);
  let sent = 0;
  for (const student of students) {
    const studentId = student._id?.toString();
    if (!studentId) continue;
    const due = await dueTermSummaries({
      database: params.database,
      userId: params.userId,
      student,
      now: params.now,
      webOrigin: params.webOrigin,
      isTold: async (key) => (await params.database.collection(SENT).findOne(key)) !== null,
    });
    for (const item of due) {
      // Claim first: a message is told once even if two syncs react at the same moment.
      const claimed = await Promise.all(item.keys.map((k) => claim(params.database, k)));
      if (!claimed.some(Boolean)) continue;
      await alertRepo.create({
        userId: params.userId,
        studentId,
        type: AlertType.TERM_SUMMARY,
        severity: 'info',
        message: item.data.textHeadline,
        relatedData: item.data as unknown as Record<string, unknown>,
      });
      await params.queue.add(
        'notify',
        'deliver-notification',
        {
          alert: {
            studentId,
            type: AlertType.TERM_SUMMARY,
            severity: 'info',
            relatedData: item.data,
            userId: params.userId,
          },
        },
        { maxAttempts: 5 }
      );
      sent += 1;
    }
  }
  return sent;
}
