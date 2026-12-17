/**
 * Canvas scrape recipe.
 *
 * Orchestrates navigation and extraction using IPageDriver.
 * Auth (login) is NOT here — it is runtime-specific.
 * Returns ICanvasBrowserExtract, which the transformer then converts to ops.
 */

import type { IPageDriver } from '../driver/IPageDriver';
import type {
  ICanvasBrowserExtract,
  ICanvasBrowserCourse,
} from '../extractors/canvas/canvas-extractors';
import {
  extractCanvasUser,
  extractCanvasToDoItems,
  extractCanvasUpcomingEvents,
  fetchCanvasCourses,
  fetchCanvasObservees,
  fetchCanvasCoursesForUser,
  fetchCanvasPlannerItems,
  mergeCanvasPlannerTodos,
  mergeCanvasPlannerEvents,
  isCanvasObserverEnrollment,
  fetchCanvasCourseAssignments,
  fetchCanvasCourseTeachers,
  fetchCanvasCourseModules,
  fetchCanvasCourseFiles,
  fetchCanvasAnnouncements,
  type ICanvasApiCourseRow,
  type ICanvasBrowserAssignment,
} from '../extractors/canvas/canvas-extractors';
import { canvasSubmissionFromAssignment, pickCanvasObserveeId } from './canvasObservee';
import { CANVAS_STUDENT_MISMATCH_MESSAGE, SyncError } from '../pipeline/types';

const DASHBOARD_USER_SELECTOR = '#global_nav_profile_link, [data-testid="global_nav_profile_link"]';

const CANVAS_SNAPSHOT_META: Readonly<Record<string, string>> = {
  canvasSnapshotEntities: 'todo,event,announcement',
  canvasSnapshotSemantics: 'replace-visible-for-student',
};

function courseIdSetFromObserveeCourses(rows: readonly ICanvasApiCourseRow[]): Set<string> {
  const s = new Set<string>();
  for (const r of rows) s.add(String(r.id));
  return s;
}

/**
 * The students a parent account watches, read from its own course list. Canvas names the
 * watched student on a parent's enrollment (`associated_user_id`) when it knows it.
 */
export function canvasWatchedStudentIds(rows: readonly ICanvasApiCourseRow[]): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const e of row.enrollments ?? []) {
      if (!isCanvasObserverEnrollment(e)) continue;
      if (e.associated_user_id != null) ids.add(String(e.associated_user_id));
    }
  }
  return ids;
}

function shouldIncludeCanvasCourse(
  raw: ICanvasApiCourseRow,
  observeeCourseIds: Set<string>
): boolean {
  const enrollments = raw.enrollments ?? [];
  const hasStudent = enrollments.some((e) => e.type === 'student');
  const hasObserver = enrollments.some(isCanvasObserverEnrollment);
  if (hasStudent) return true;
  if (hasObserver && observeeCourseIds.has(String(raw.id))) return true;
  return false;
}

/**
 * The state of the student's submission, in the words the transformer reads.
 *
 * `missing` and `late` are flags Canvas sets itself: past due with nothing handed in, and
 * handed in after the deadline. `pending_review` is work that is handed in and waits for
 * the teacher to mark it (a quiz with a written answer), so it counts as handed in.
 */
export function canvasSubmissionStatus(
  submission:
    | { readonly missing?: boolean; readonly late?: boolean; readonly workflow_state?: string }
    | undefined
): string | undefined {
  if (!submission) return undefined;
  if (submission.missing) return 'Missing';
  if (submission.late) return 'Late';
  if (submission.workflow_state === 'graded') return 'Graded';
  if (submission.workflow_state === 'submitted') return 'Submitted';
  if (submission.workflow_state === 'pending_review') return 'Submitted';
  if (submission.workflow_state === 'unsubmitted') return 'Unsubmitted';
  return undefined;
}

export interface IRunCanvasRecipeOptions {
  readonly observeeUserId?: string;
  readonly studentNameHint?: string;
}

function mapCanvasAssignments(
  rawAssignments: readonly {
    readonly id?: string;
    readonly name: string;
    readonly due_at?: string;
    readonly points_possible?: number;
    readonly submission?: unknown;
    readonly description?: string;
  }[],
  observedUserId?: string
): ICanvasBrowserAssignment[] {
  const assignments: ICanvasBrowserAssignment[] = [];
  for (const a of rawAssignments) {
    const sub = canvasSubmissionFromAssignment(a, observedUserId);
    const status = canvasSubmissionStatus(sub);
    const attachments = (sub?.attachments ?? []).map((att) => ({
      name: (att.display_name ?? att.filename ?? '') as string,
      url: att.url as string | undefined,
      contentType: att['content-type'] as string | undefined,
    }));
    const pts = a.points_possible;
    const mapped: ICanvasBrowserAssignment = {
      id: a.id ? String(a.id) : undefined,
      name: (a.name as string) || '',
      dueDate: a.due_at || undefined,
      points: pts != null ? `${pts} pts` : undefined,
      status,
      description: a.description || undefined,
      attachments: attachments.length > 0 ? attachments : undefined,
    };
    if (mapped.name) assignments.push(mapped);
  }
  return assignments;
}

async function loadCanvasCourseRows(
  driver: IPageDriver,
  observeeUserId: string | undefined
): Promise<readonly ICanvasApiCourseRow[]> {
  if (observeeUserId) {
    return driver.evaluate(fetchCanvasCoursesForUser, observeeUserId);
  }
  return driver.evaluate(fetchCanvasCourses, '');
}

/**
 * Run the Canvas scrape recipe.
 *
 * @param driver - Runtime-specific page driver (Playwright, WebView, or extension)
 * @param baseUrl - The Canvas portal base URL (e.g. https://school.instructure.com)
 * @returns ICanvasBrowserExtract ready for transformation
 */
export async function runCanvasRecipe(
  driver: IPageDriver,
  baseUrl: string,
  options: IRunCanvasRecipeOptions = {}
): Promise<ICanvasBrowserExtract> {
  const cleanBaseUrl = baseUrl.replace(/\/$/, '');

  await driver.goto(cleanBaseUrl, { waitUntil: 'networkidle' });

  const user = await driver.evaluate(extractCanvasUser, DASHBOARD_USER_SELECTOR);
  const observees = await driver.evaluate(fetchCanvasObservees);
  const observeeUserId = pickCanvasObserveeId(observees, {
    observeeUserId: options.observeeUserId,
    studentNameHint: options.studentNameHint,
  });

  // A parent account that follows several students has to resolve to one of them. With none
  // resolved, everything below reads the whole account, and every child's courses would be
  // filed under the child being synced.
  if (!observeeUserId && observees.length > 1) {
    throw new SyncError(CANVAS_STUDENT_MISMATCH_MESSAGE, 'STUDENT_MISMATCH');
  }

  const domToDoItems = await driver.evaluate(extractCanvasToDoItems);
  const domUpcomingEvents = await driver.evaluate(extractCanvasUpcomingEvents);
  const plannerRows = await driver.evaluate(
    fetchCanvasPlannerItems,
    observeeUserId ? { observedUserId: observeeUserId } : {}
  );
  const toDoItems = mergeCanvasPlannerTodos(domToDoItems, plannerRows);
  const upcomingEvents = mergeCanvasPlannerEvents(domUpcomingEvents, plannerRows);

  const rawCourses = await loadCanvasCourseRows(driver, observeeUserId);
  // The same stop when Canvas would not list the observees (the call failed or is switched
  // off for parents) but the course list itself shows more than one watched student.
  if (!observeeUserId && canvasWatchedStudentIds(rawCourses).size > 1) {
    throw new SyncError(CANVAS_STUDENT_MISMATCH_MESSAGE, 'STUDENT_MISMATCH');
  }
  const observeeCourseIds = courseIdSetFromObserveeCourses(rawCourses);

  const courses: ICanvasBrowserCourse[] = [];

  for (const raw of rawCourses) {
    if (!shouldIncludeCanvasCourse(raw, observeeCourseIds)) continue;
    if (raw.term?.name === 'Default Term') continue;

    const enrollment = raw.enrollments?.find((e) => e.type === 'student');
    const score = enrollment?.computed_current_score;
    const letter = enrollment?.computed_current_grade;
    const grade = score != null ? `${score}%${letter ? ` ${letter}` : ''}` : letter || undefined;
    const periodMatch = raw.course_code?.match(/p(\d+[A-Z]?)\s*-/i);

    const courseId = String(raw.id);
    const courseUrl = `${cleanBaseUrl}/courses/${courseId}`;

    try {
      await driver.goto(courseUrl, { waitUntil: 'load', timeout: 30000 });
    } catch {
      // Page is typically usable for same-origin API calls even when the
      // load event never settled.
    }
    await driver.sleep(1500);

    const rawAssignments = await driver.evaluate(fetchCanvasCourseAssignments, courseId);
    const assignments = mapCanvasAssignments(rawAssignments, observeeUserId);

    // Teachers
    const rawTeacherDetails = await driver.evaluate(fetchCanvasCourseTeachers, courseId);
    const teachers =
      rawTeacherDetails.length > 0
        ? rawTeacherDetails
            .map((u) => {
              const displayName = (u.name ?? u.display_name ?? '') as string;
              const apiEmail = u.email as string | undefined;
              const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(displayName);
              return {
                id: String(u.id ?? ''),
                name: looksLikeEmail ? displayName.split('@')[0]! : displayName,
                email: apiEmail || (looksLikeEmail ? displayName : undefined),
                bio: u.bio as string | undefined,
                pronouns: u.pronouns as string | undefined,
              };
            })
            .filter((t) => t.name)
        : (raw.teachers ?? []).map((t) => {
            const displayName = t.display_name || '';
            const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(displayName);
            return {
              id: String(t.id),
              name: looksLikeEmail ? displayName.split('@')[0]! : displayName,
              email: looksLikeEmail ? displayName : undefined,
              pronouns: t.pronouns,
            };
          });

    // Modules
    const rawModules = await driver.evaluate(fetchCanvasCourseModules, courseId);
    const modules = rawModules.map((m) => ({
      id: m.id ? String(m.id) : undefined,
      name: (m.name as string) || 'Module',
      position: (m.position as number) || 0,
      items: (m.items ?? []).map((item) => ({
        title: (item.title as string) || '',
        type: ((item.type as string) || 'Page') as
          | 'Assignment'
          | 'File'
          | 'Page'
          | 'Discussion'
          | 'ExternalUrl'
          | 'ExternalTool'
          | 'SubHeader',
        contentId: item.content_id ? String(item.content_id) : undefined,
        position: (item.position as number) || 0,
      })),
    }));

    // Files
    const rawFiles = await driver.evaluate(fetchCanvasCourseFiles, courseId);
    const files = rawFiles
      .map((f) => ({
        id: f.id ? String(f.id) : undefined,
        name: (f.display_name ?? f.filename ?? 'file') as string,
        url: `${((f.url as string) ?? '').replace(/\?.*$/, '').replace(/\/download$/, '')}/download`,
        size: f.size ? String(f.size) : undefined,
      }))
      .filter((f) => f.url !== '/download');

    courses.push({
      id: courseId,
      name: raw.name,
      courseCode: raw.course_code || '',
      period: periodMatch?.[1] ? `p${periodMatch[1]}` : undefined,
      teacher: teachers[0]?.name,
      teachers,
      term: raw.term?.name || undefined,
      url: courseUrl,
      grade,
      assignments,
      modules,
      files,
    });
  }

  // --- Announcements ---
  const courseIds = courses.map((c) => c.id);
  const rawAnnouncements = await driver.evaluate(fetchCanvasAnnouncements, courseIds);
  const announcements = rawAnnouncements
    .map((a) => ({
      id: a.id != null ? String(a.id) : undefined,
      title: a.title || '',
      course: (a.context_code || '').replace('course_', ''),
      date: a.posted_at || undefined,
      body: a.message || undefined,
    }))
    .filter((a) => a.title);

  return {
    user: user && user !== 'Unknown' ? user : 'Unknown',
    courses,
    toDoItems,
    upcomingEvents,
    announcements,
    timestamp: new Date().toISOString(),
    canvasSnapshotMeta: CANVAS_SNAPSHOT_META,
  };
}
