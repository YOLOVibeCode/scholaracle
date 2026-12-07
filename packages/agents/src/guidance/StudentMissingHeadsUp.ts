/**
 * The student's heads-up after a sync that found new missing work: "3 assignments are marked
 * missing. Start with the oldest." It goes to the student's own login (push and email, through
 * the reminder sink) and to nobody else. A child with no active student login is not told
 * anything here, and nothing changes for them or their parents: the parents hear in the daily
 * summary, or at once when the escalation rule fires.
 *
 * It shares the ladder's guard rails: the day's two student messages
 * (`MongoGuidanceSendLog.claimStudentSendToday`), and the family's quiet hours.
 */

import { ObjectId, type Db } from 'mongodb';
import { quietHoursEnd, SystemGuidanceClock } from '@scholaracle/studio-core';
import type { IGuidanceClock, INotificationSink } from '@scholaracle/interfaces';
import { StudentRepository } from '@scholaracle/database';
import { loadChildMissingWork } from '../textSummary/textSummaryPayload';
import { resolveStudentTimeZone } from '../studio/resolveStudentTimeZone';
import { loadQuietHoursForStudent, MongoGuidanceSendLog } from './mongoAdapters';
import { createReminderRecipientResolver } from './reminderRecipients';

/** The most heads-ups a student gets in a day, the ladder's reminders included. */
export const STUDENT_MESSAGES_PER_DAY = 2;

export type StudentHeadsUpOutcome =
  /** The student was told. */
  | 'sent'
  /** No active student login, or no address or phone on it. */
  | 'no_login'
  /** The student's own alert address is the login: the per-alert email already reaches them. */
  | 'already_told'
  /** Nothing is marked missing now. */
  | 'nothing_missing'
  /** Quiet hours: not at night; the next sync tells them. */
  | 'quiet'
  /** The student has had the day's limit. */
  | 'capped';

export function studentHeadsUpBody(missing: number): string {
  return missing === 1
    ? '1 assignment is marked missing. Start with the oldest.'
    : `${missing} assignments are marked missing. Start with the oldest.`;
}

export interface IStudentHeadsUpDeps {
  readonly database: Db;
  readonly sink: INotificationSink;
  readonly clock?: IGuidanceClock;
}

/** Tells one child's student login about their missing work, once; see the file comment. */
export async function sendStudentMissingHeadsUp(
  deps: IStudentHeadsUpDeps,
  studentId: string
): Promise<StudentHeadsUpOutcome> {
  const clock = deps.clock ?? new SystemGuidanceClock();
  const now = clock.now();
  if (!ObjectId.isValid(studentId)) return 'no_login';
  const student = await new StudentRepository(deps.database).findById(studentId);
  if (student === null) return 'no_login';
  const login = await createReminderRecipientResolver(deps.database)('student', studentId);
  if (login.email === undefined && login.pushUserId === undefined) return 'no_login';
  const alertEmail = student.alertEmail?.trim().toLowerCase() ?? '';
  if (alertEmail !== '' && alertEmail === login.email?.trim().toLowerCase()) return 'already_told';

  const missing = await loadChildMissingWork(deps.database, student, now);
  if (missing.length === 0) return 'nothing_missing';

  const zone = await resolveStudentTimeZone(deps.database, student);
  const quiet = await loadQuietHoursForStudent(deps.database, studentId);
  if (quietHoursEnd(now, zone, quiet) !== null) return 'quiet';

  const log = new MongoGuidanceSendLog(deps.database, clock, zone);
  if (!(await log.claimStudentSendToday(studentId, STUDENT_MESSAGES_PER_DAY))) return 'capped';
  let told = false;
  try {
    const { deliveries } = await deps.sink.send({
      audience: 'student',
      studentId,
      body: studentHeadsUpBody(missing.length),
      deepLink: '/studio',
    });
    told = deliveries > 0;
  } finally {
    if (!told) await log.releaseStudentSendToday(studentId);
  }
  return told ? 'sent' : 'no_login';
}
