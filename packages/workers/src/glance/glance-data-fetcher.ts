import type { Db } from 'mongodb';
import type { IGradeBlock } from '@scholaracle/agents';
import { DEFAULT_FAMILY_TIME_ZONE, effectiveDueAt } from '@scholaracle/contracts';
import {
  collapseSkywardMissingRows,
  getCurrentSemesterStart,
  isPastTermSkywardWork,
} from '@scholaracle/database';
import { fetchGradeBlocks } from '../shared/grade-block-fetcher';

/** One child, and their rows in the owner's account as `$or` clauses (`slcRowsOfChildren`). */
export interface IGlanceChild {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly Record<string, unknown>[];
  /**
   * The family's IANA zone. A due date with no time of day is due at the end of that day
   * here (`effectiveDueAt`), so work due today is not missing at 7 am. Absent: New York.
   */
  readonly timeZone?: string;
  /** Whose slc_* partition `rows` read: their terms date the current semester. */
  readonly ownerUserId: string;
}

export interface IMissingAssignment {
  readonly title: string;
  readonly courseName: string;
  readonly dueAt: Date;
  readonly courseExternalId: string;
  readonly assignmentExternalId: string;
}

export interface IUpcomingDeadline {
  readonly title: string;
  readonly courseName: string;
  readonly dueAt: Date;
}

export interface IGlanceStudentData {
  readonly studentId: string;
  readonly studentName: string;
  readonly grades: IGradeBlock[];
  readonly missingAssignments: IMissingAssignment[];
  readonly upcomingDeadlines: IUpcomingDeadline[];
}

export async function fetchGlanceData(
  database: Db,
  child: IGlanceChild,
  dashboardBaseUrl: string,
  now: Date = new Date()
): Promise<IGlanceStudentData> {
  const { id: studentId, name: studentName } = child;
  if (child.rows.length === 0) {
    return { studentId, studentName, grades: [], missingAssignments: [], upcomingDeadlines: [] };
  }
  const filter = { deletedAt: null, $or: [...child.rows] };
  const grades = await fetchGradeBlocks(database, filter, studentId, dashboardBaseUrl);

  const courseNameByExtId = new Map<string, string>();
  try {
    const courses = await database.collection('slc_courses').find(filter).toArray();
    for (const c of courses) {
      const rec = c as {
        externalId?: string;
        courseExternalId?: string;
        record?: { title?: string };
      };
      const extId = rec.externalId ?? rec.courseExternalId;
      const title = rec.record?.title;
      if (extId && title) courseNameByExtId.set(extId, title);
    }
  } catch {
    // continue without course names
  }

  const timeZone = child.timeZone ?? DEFAULT_FAMILY_TIME_ZONE;
  const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  let missingAssignments: IMissingAssignment[] = [];
  let upcomingDeadlines: IUpcomingDeadline[] = [];

  try {
    // Skyward lists missing work twice and never clears its missing list: count it once.
    const assignments = collapseSkywardMissingRows(
      await database.collection('slc_assignments').find(filter).toArray()
    );
    const semesterStartYmd = await getCurrentSemesterStart(database, child.ownerUserId, now);

    for (const a of assignments) {
      const doc = a as {
        courseExternalId?: string;
        externalId?: string;
        provider?: string;
        record?: {
          title?: string;
          dueAt?: string | Date;
          status?: string;
          pointsEarned?: number | null;
        };
      };
      const title = doc.record?.title;
      const dueAtRaw = doc.record?.dueAt;
      const status = doc.record?.status;
      const courseExtId = doc.courseExternalId ?? '';
      const assignmentExtId = doc.externalId ?? '';
      if (!title) continue;

      const dueAt = effectiveDueAt(dueAtRaw, timeZone, doc.provider) ?? null;
      const courseName = courseNameByExtId.get(courseExtId) ?? courseExtId;

      const isMissing =
        status === 'missing' ||
        (dueAt &&
          dueAt < now &&
          status !== 'submitted' &&
          status !== 'graded' &&
          status !== 'excused');

      if (
        isMissing &&
        dueAt &&
        !isPastTermSkywardWork(assignmentExtId, dueAtRaw, semesterStartYmd)
      ) {
        missingAssignments.push({
          title,
          courseName,
          dueAt,
          courseExternalId: courseExtId,
          assignmentExternalId: assignmentExtId,
        });
      }

      if (
        dueAt &&
        dueAt > now &&
        dueAt <= sevenDaysFromNow &&
        status !== 'submitted' &&
        status !== 'graded' &&
        status !== 'excused'
      ) {
        upcomingDeadlines.push({ title, courseName, dueAt });
      }
    }
  } catch {
    // continue with empty lists
  }

  missingAssignments.sort((a, b) => b.dueAt.getTime() - a.dueAt.getTime());
  upcomingDeadlines.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());

  missingAssignments = missingAssignments.slice(0, 15);
  upcomingDeadlines = upcomingDeadlines.slice(0, 10);

  return { studentId, studentName, grades, missingAssignments, upcomingDeadlines };
}
