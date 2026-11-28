/**
 * ParentSquare scrape recipe. Auth is not here — the phone (or CLI) signs in first.
 *
 * One login can see several children. The extract lists every child; runClientScrape
 * narrows to the child being synced. School posts, notices and calendar events are
 * copied onto each child at that school so transform can key them by district ID.
 */

import type { IPageDriver } from '../driver/IPageDriver';
import type {
  IParentSquareFullExtract,
  IParentSquareStudentExtract,
} from '../extractors/parent-square/parent-square-extractors';
import {
  extractParentSquareCalendarIcs,
  extractParentSquareFeedPage,
  extractParentSquareNoticesPage,
  extractParentSquareStudentDashboard,
  extractParentSquareStudentList,
} from '../extractors/parent-square/parent-square-extractors';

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
      students.push(await driver.evaluate(extractParentSquareStudentDashboard));
    } catch {
      // Keep the children we already have; the next dashboard is independent.
    }
  }

  const schoolIds = [...new Set(students.map((s) => s.schoolId).filter((id) => id !== ''))];
  const postsBySchool: Record<string, IParentSquareStudentExtract['posts']> = {};
  const noticesBySchool: Record<string, IParentSquareStudentExtract['notices']> = {};
  const eventsBySchool: Record<string, IParentSquareStudentExtract['events']> = {};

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
  }

  const attached = students.map((student) => ({
    ...student,
    posts: postsBySchool[student.schoolId] ?? [],
    notices: noticesBySchool[student.schoolId] ?? [],
    events: eventsBySchool[student.schoolId] ?? [],
  }));

  const districtName = attached
    .map((s) => s.schoolName)
    .find((n) => /independent school district|district/i.test(n));

  return {
    students: attached,
    districtName: districtName ?? '',
    timestamp: new Date().toISOString(),
  };
}
