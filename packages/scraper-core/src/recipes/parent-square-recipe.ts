/**
 * ParentSquare scrape recipe. Auth is not here — the phone (or CLI) signs in first.
 *
 * One login can see several children. The extract lists every child; runClientScrape
 * narrows to the child being synced. School posts, notices and calendar events are
 * copied onto each child at that school so transform can key them by district ID.
 * Staff threads that cannot be tied to one child stay on householdThreads.
 */

import type { IPageDriver } from '../driver/IPageDriver';
import type {
  IParentSquareFullExtract,
  IParentSquareStudentExtract,
  IParentSquareThread,
} from '../extractors/parent-square/parent-square-extractors';
import {
  extractParentSquareAccountUserId,
  extractParentSquareCalendarIcs,
  extractParentSquareFeedPage,
  extractParentSquareNoticesPage,
  extractParentSquareSchoolMessages,
  extractParentSquareStudentAppContext,
  extractParentSquareStudentDashboard,
  extractParentSquareStudentList,
} from '../extractors/parent-square/parent-square-extractors';
import { placeParentSquareThread } from '../transformers/parent-square/parent-square-transformer';

const PAGE_TIMEOUT_MS = 45_000;
const FEED_PAGES = 2;

export function parentSquarePortalBase(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  const origin = trimmed.match(/^(https?:\/\/[^/]+)/i);
  return origin ? origin[1]! : trimmed;
}

export async function runParentSquareRecipe(
  driver: IPageDriver,
  baseUrl: string
): Promise<IParentSquareFullExtract> {
  const origin = parentSquarePortalBase(baseUrl);
  await driver.goto(`${origin}/`, { waitUntil: 'load', timeout: PAGE_TIMEOUT_MS });
  const parentUserId = await driver.evaluate(extractParentSquareAccountUserId);

  const listed = await driver.evaluate(extractParentSquareStudentList);
  const students: IParentSquareStudentExtract[] = [];
  const seen = new Set<string>();

  for (const row of listed) {
    if (seen.has(row.studentPsId)) continue;
    seen.add(row.studentPsId);
    try {
      await driver.goto(`${origin}/students/${row.studentPsId}/dashboard`, {
        waitUntil: 'load',
        timeout: PAGE_TIMEOUT_MS,
      });
      const dash = await driver.evaluate(extractParentSquareStudentDashboard);
      const ctx = await driver.evaluate(extractParentSquareStudentAppContext, {
        studentPsId: row.studentPsId,
      });
      students.push({ ...dash, studentUserId: ctx.studentUserId || dash.studentUserId });
    } catch {
      // Keep the children we already have; the next dashboard is independent.
    }
  }

  const schoolIds = [...new Set(students.map((s) => s.schoolId).filter((id) => id !== ''))];
  const postsBySchool: Record<string, IParentSquareStudentExtract['posts']> = {};
  const noticesBySchool: Record<string, IParentSquareStudentExtract['notices']> = {};
  const eventsBySchool: Record<string, IParentSquareStudentExtract['events']> = {};
  const parentThreadsBySchool: Record<string, readonly IParentSquareThread[]> = {};

  for (const schoolId of schoolIds) {
    const posts = [];
    for (let page = 1; page <= FEED_PAGES; page++) {
      const feed = await driver.evaluate(extractParentSquareFeedPage, { schoolId, page });
      posts.push(...feed.posts);
      if (!feed.pagerMax || page >= feed.pagerMax) break;
    }
    postsBySchool[schoolId] = posts;
    noticesBySchool[schoolId] = await driver.evaluate(extractParentSquareNoticesPage, { schoolId });
    eventsBySchool[schoolId] = await driver.evaluate(extractParentSquareCalendarIcs, { schoolId });
    parentThreadsBySchool[schoolId] = parentUserId
      ? await driver.evaluate(extractParentSquareSchoolMessages, {
          schoolId,
          viewedUserId: parentUserId,
        })
      : [];
  }

  const threadsByStudent: Record<string, IParentSquareThread[]> = {};
  for (const student of students) threadsByStudent[student.studentPsId] = [];
  const householdThreads: IParentSquareThread[] = [];

  for (const schoolId of schoolIds) {
    const atSchool = students.filter((s) => s.schoolId === schoolId);
    for (const thread of parentThreadsBySchool[schoolId] ?? []) {
      const placed = placeParentSquareThread(thread, atSchool);
      if ('household' in placed) {
        householdThreads.push(thread);
        continue;
      }
      (threadsByStudent[placed.studentPsId] ?? []).push(thread);
    }
  }

  for (const student of students) {
    if (!student.studentUserId || !student.schoolId) continue;
    try {
      const childThreads = await driver.evaluate(extractParentSquareSchoolMessages, {
        schoolId: student.schoolId,
        viewedUserId: student.studentUserId,
        studentPsId: student.studentPsId,
        keepOnlyViewedStudentAuthors: true,
      });
      (threadsByStudent[student.studentPsId] ?? []).push(...childThreads);
    } catch {
      // Child chats are optional; posts and notices already attached.
    }
  }

  const attached = students.map((student) => ({
    ...student,
    posts: postsBySchool[student.schoolId] ?? [],
    notices: noticesBySchool[student.schoolId] ?? [],
    events: eventsBySchool[student.schoolId] ?? [],
    threads: threadsByStudent[student.studentPsId] ?? [],
  }));

  const districtName = attached
    .map((s) => s.schoolName)
    .find((n) => /independent school district|district/i.test(n));

  return {
    students: attached,
    districtName: districtName ?? '',
    timestamp: new Date().toISOString(),
    parentUserId,
    householdThreads,
  };
}
