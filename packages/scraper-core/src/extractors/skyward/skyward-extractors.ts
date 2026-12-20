/**
 * Skyward browser-context extractor functions.
 *
 * These functions run inside the browser context. They must be self-contained
 * — no imports, no closure over outer scope.
 */

import type { ISkywardSelectorsV1 } from '../../selectors/skywardV1';

// ---------------------------------------------------------------------------
// Raw extract types
// ---------------------------------------------------------------------------

export type { ISkywardSelectorsV1 };

export interface ISkywardCourseExtract {
  readonly name: string;
  readonly period: string;
  readonly time: string;
  readonly teacher: string;
  readonly currentGrade: string;
  readonly grades: Record<string, string>;
  readonly _cni?: string;
  readonly tutorialWindow?: string;
}

export interface ISkywardAssignmentExtract {
  readonly title: string;
  readonly course: string;
  readonly period: string;
  readonly category: string;
  readonly dueDate: string;
  readonly pointsEarned: string;
  readonly pointsPossible: string;
  readonly grade: string;
  readonly status: 'graded' | 'missing' | 'late' | 'unknown';
  /** Section id of the course whose grade dialog listed this row (set by the recipe). */
  readonly _cni?: string;
  /** The grading period the dialog is about, as the page words it ("2ND"), with ISO dates. */
  readonly termLabel?: string;
  readonly termStart?: string;
  readonly termEnd?: string;
}

export interface ISkywardMissingAssignment {
  readonly dueDate: string;
  readonly title: string;
  readonly course: string;
  readonly period: string;
  readonly teacher: string;
}

export interface ISkywardAttendanceExtract {
  readonly date: string;
  readonly status: string;
  readonly period: string;
  readonly course: string;
  readonly reason: string;
}

export interface ISkywardScheduleEntry {
  readonly period: string;
  readonly time: string;
  readonly course: string;
  readonly teacher: string;
  readonly room: string;
  readonly tutorialWindow?: string;
}

export interface ISkywardFullExtract {
  readonly student: string;
  readonly school: string;
  readonly courses: ISkywardCourseExtract[];
  readonly missingAssignments: ISkywardMissingAssignment[];
  readonly assignments: ISkywardAssignmentExtract[];
  readonly attendance: ISkywardAttendanceExtract[];
  readonly schedule: ISkywardScheduleEntry[];
  readonly timestamp: string;
}

// ---------------------------------------------------------------------------
// Extractor functions
// ---------------------------------------------------------------------------

/** Extracts the student name from the Skyward header area. */
export function extractSkywardStudentName(selectors: ISkywardSelectorsV1): string {
  const el = document.querySelector(selectors.student_name_primary);
  if (el) return el.textContent?.trim() ?? '';
  const header = document.querySelector(selectors.student_name_header_fallback);
  if (header) {
    const headerText = header.textContent ?? '';
    const nameMatch = headerText.match(/([A-Z][a-z]+\s+[A-Z]\.?\s*[A-Z][a-z]+)/);
    if (nameMatch) return nameMatch[1]!;
  }
  const topNav = document.querySelectorAll(selectors.student_name_topnav);
  for (const node of topNav) {
    const text = node.textContent?.trim() ?? '';
    if (text.match(/^[A-Z][a-z]+ [A-Z][a-z]+$/) && text.length < 40) return text;
  }
  return 'Unknown';
}

/**
 * The text of Family Access's student picker: the student's name on an account with one
 * student; the chosen student's name, or "All Students", on an account with several.
 * Empty when the page has no picker.
 */
export function extractSkywardShownStudent(selector: string): string {
  const el = document.querySelector(selector);
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Extracts the school name from the Skyward page. */
export function extractSkywardSchoolName(selectors: ISkywardSelectorsV1): string {
  const el = document.querySelector(selectors.school_name);
  if (el) return el.textContent?.trim() ?? '';
  const allText = document.body?.textContent ?? '';
  const schoolMatch = allText.match(
    /(LAKE DALLAS HIGH SCHOOL|[A-Z ]{10,}(?:HIGH|MIDDLE|ELEMENTARY) SCHOOL)/
  );
  return schoolMatch?.[1] ?? 'Unknown School';
}

export interface ISkywardCourseAssignmentsOpts {
  readonly selectors: ISkywardSelectorsV1;
  readonly courseName: string;
  readonly coursePeriod: string;
  /** Section id of the course. When given, a dialog that names another course is not read. */
  readonly cni?: string;
}

/**
 * Extracts assignments from the Skyward gradeInfoDialog for a specific course.
 * Returns [] when the dialog on the page names a different course (see
 * isSkywardGradeInfoReady).
 */
export function extractSkywardCourseAssignments(opts: ISkywardCourseAssignmentsOpts): Array<{
  title: string;
  course: string;
  period: string;
  category: string;
  dueDate: string;
  pointsEarned: string;
  pointsPossible: string;
  grade: string;
  status: 'graded' | 'missing' | 'late' | 'unknown';
  termLabel?: string;
  termStart?: string;
  termEnd?: string;
}> {
  const { selectors, courseName, coursePeriod, cni } = opts;
  const fingerprint = (d: Element): string => {
    const text = (d.textContent ?? '').replace(/\s+/g, ' ').trim();
    return `${text.length}:${text.slice(0, 300)}`;
  };
  // Same rule as the ready check further down (page functions cannot share helpers).
  const namesCourse = (d: Element): 'yes' | 'no' | 'unknown' => {
    const grid = d.querySelector('[id^="grid_stuGradeInfoGrid_"]');
    if (grid && cni) return grid.id.split('_').includes(cni) ? 'yes' : 'no';
    const heading = (d.querySelector('.gb_heading')?.textContent ?? '').toLowerCase();
    const period = /\(\s*period\s*([0-9]+[a-z]?)\s*\)/.exec(heading)?.[1];
    if (!period || !coursePeriod) return 'unknown';
    if (period !== coursePeriod.toLowerCase()) return 'no';
    const letters = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
    return letters(heading).includes(letters(courseName)) ? 'yes' : 'no';
  };
  const dialogs = Array.from(document.querySelectorAll(selectors.grade_info_dialog));
  const dialog =
    dialogs.find((d) => {
      const names = namesCourse(d);
      if (names === 'no') return false;
      return names === 'yes' || d.getAttribute('data-slc-seen') !== fingerprint(d);
    }) ?? null;
  if (!dialog) return [];

  const results: Array<{
    title: string;
    course: string;
    period: string;
    category: string;
    dueDate: string;
    pointsEarned: string;
    pointsPossible: string;
    grade: string;
    status: 'graded' | 'missing' | 'late' | 'unknown';
    termLabel?: string;
    termStart?: string;
    termEnd?: string;
  }> = [];

  // The newest grading period the pop-up lists, e.g. "2ND Grade (10/13/2026 - 12/18/2026)".
  const termHead = dialog.querySelector('[id^="grid_stuTermSummaryGrid_"] thead th');
  const termMatch =
    /^(.*?)\s*Grade\s*\(\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*-\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*\)/.exec(
      (termHead?.textContent ?? '').replace(/\s+/g, ' ').trim()
    );
  const two = (n: string): string => n.padStart(2, '0');
  const term: { termLabel?: string; termStart?: string; termEnd?: string } = termMatch
    ? {
        ...(termMatch[1] ? { termLabel: termMatch[1] } : {}),
        termStart: `${termMatch[4]}-${two(termMatch[2]!)}-${two(termMatch[3]!)}`,
        termEnd: `${termMatch[7]}-${two(termMatch[5]!)}-${two(termMatch[6]!)}`,
      }
    : {};

  const tables = dialog.querySelectorAll(selectors.table);
  let assignTable: Element | null = null;
  for (const t of tables) {
    const headerRow = t.querySelector(selectors.tr);
    const headerText = headerRow?.textContent ?? '';
    if (
      headerText.includes('Assignment') &&
      (headerText.includes('Due') || headerText.includes('Score'))
    ) {
      assignTable = t;
      break;
    }
  }
  if (!assignTable) return results;

  let currentCategory = '';

  const rows = assignTable.querySelectorAll(selectors.tr);
  for (const row of rows) {
    const text = row.textContent?.trim().replace(/\s+/g, ' ') ?? '';
    if (text.includes('weighted at')) {
      const catMatch = text.match(/^(\S+)\s*weighted at\s*([\d.]+)%/);
      if (catMatch) currentCategory = catMatch[1]!;
      continue;
    }

    const cells = row.querySelectorAll(selectors.td);
    if (cells.length >= 5) {
      const due = cells[0]?.textContent?.trim() ?? '';
      const title = cells[1]?.textContent?.trim() ?? '';
      const grade = cells[2]?.textContent?.trim() ?? '';
      const pointsRaw = cells[4]?.textContent?.trim() ?? '';
      const missingCell = cells[5]?.textContent?.trim() ?? '';
      const hasMissingImg = cells[5]?.querySelector(selectors.missing_cell_img) !== null;

      if (!title || title === 'Assignment' || title.includes('weighted at')) continue;

      const ptsMatch = pointsRaw.match(/([\d.]+)\s*out of\s*([\d.]+)/);
      const pointsEarned = ptsMatch ? ptsMatch[1]! : '';
      const pointsPossible = ptsMatch ? ptsMatch[2]! : '';
      const isMissing = missingCell === 'M' || hasMissingImg;
      const status: 'graded' | 'missing' | 'late' | 'unknown' = isMissing
        ? 'missing'
        : grade && /^\d/.test(grade)
          ? 'graded'
          : 'unknown';

      results.push({
        title,
        course: courseName,
        period: coursePeriod,
        category: currentCategory,
        dueDate: due,
        pointsEarned,
        pointsPossible,
        grade,
        status,
        ...term,
      });
    }
  }
  return results;
}

/** Extracts attendance records from the Skyward attendance page. */
export function extractSkywardAttendance(selectors: ISkywardSelectorsV1): Array<{
  date: string;
  status: string;
  period: string;
  course: string;
  reason: string;
}> {
  const results: Array<{
    date: string;
    status: string;
    period: string;
    course: string;
    reason: string;
  }> = [];
  const tables = document.querySelectorAll(selectors.table);
  for (const table of tables) {
    const headerText = table.querySelector(selectors.tr)?.textContent ?? '';
    if (!headerText.includes('Attendance') || !headerText.includes('Period')) continue;
    const trs = table.querySelectorAll(selectors.tr);
    for (let i = 1; i < trs.length; i++) {
      const tds = trs[i]!.querySelectorAll(selectors.td);
      if (tds.length >= 3) {
        const texts = Array.from(tds).map((td) => (td as Element).textContent?.trim() ?? '');
        const dateText = texts[0] ?? '';
        if (dateText && /[A-Z][a-z]{2}\s/.test(dateText)) {
          results.push({
            date: dateText,
            status: texts[1] ?? '',
            period: texts[2] ?? '',
            course: texts[3] ?? '',
            reason: '',
          });
        }
      }
    }
  }
  return results;
}

/** Extracts schedule entries from the Skyward schedule page. */
export function extractSkywardSchedule(selectors: ISkywardSelectorsV1): Array<{
  period: string;
  time: string;
  course: string;
  teacher: string;
  room: string;
}> {
  const results: Array<{
    period: string;
    time: string;
    course: string;
    teacher: string;
    room: string;
  }> = [];
  const tables = document.querySelectorAll(selectors.table);
  for (const table of tables) {
    const headerRow = table.querySelector(selectors.tr);
    const headerText = headerRow?.textContent ?? '';
    if (!headerText.includes('Term')) continue;

    const rows = table.querySelectorAll(selectors.tr);
    for (let i = 1; i < rows.length; i++) {
      const tds = rows[i]!.querySelectorAll(selectors.td_th);
      if (tds.length < 2) continue;

      const periodCell = tds[0]?.textContent?.trim() ?? '';
      const periodMatch = periodCell.match(/Period\s*(\d+[A-Z]?)/);
      const timeMatch = periodCell.match(/\(([^)]+)\)/);
      if (!periodMatch) continue;

      let bestCell = tds[tds.length - 2];
      for (let j = 1; j < tds.length; j++) {
        const style = tds[j]?.getAttribute('style') ?? '';
        const cls = tds[j]?.getAttribute('class') ?? '';
        if (style.includes('background') || cls.includes('highlight') || cls.includes('cur')) {
          bestCell = tds[j];
          break;
        }
      }

      const cellText = bestCell?.textContent?.trim() ?? '';
      if (!cellText) continue;

      const lines = cellText
        .split('\n')
        .map((l: string) => l.trim())
        .filter((l: string) => l);
      const course = lines[0] ?? '';
      const teacher = lines[1] ?? '';
      const roomMatch = cellText.match(/Room\s*(\w+)/);
      results.push({
        period: periodMatch[1] ?? '',
        time: timeMatch?.[1] ?? '',
        course,
        teacher,
        room: roomMatch?.[1] ?? '',
      });
    }
  }
  return results;
}

/**
 * Clicks the first nav link whose visible text matches `text` after normalizing
 * whitespace (nested spans / line breaks on real portals).
 */
export function clickSkywardNavLink(opts: { selectors: ISkywardSelectorsV1; text: string }): void {
  const { selectors, text } = opts;
  // Self-contained on purpose: page functions run inside the portal page and cannot
  // reach module helpers (a helper call threw there and silently stopped navigation).
  const norm = (s: string | null | undefined): string =>
    (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(text);
  const links = Array.from(document.querySelectorAll(selectors.nav_links));
  const exact = links.find((l) => norm(l.textContent) === want);
  const target = exact ?? links.find((l) => norm(l.textContent).includes(want));
  if (target) (target as HTMLAnchorElement).click();
}

/**
 * Click the grade cell (a#showGradeInfo) of one course, choosing the first
 * period literal in `periods` that the course has a cell for, else the
 * course's last cell. Skyward then loads #gradeInfoDialog with the course's
 * assignments. Returns the literal clicked, or null when the course has no
 * grade cell.
 */
export interface IOpenSkywardGradeInfoOpts {
  readonly selectors: ISkywardSelectorsV1;
  readonly cni: string;
  readonly periods: readonly string[];
}

export function openSkywardGradeInfo(opts: IOpenSkywardGradeInfoOpts): string | null {
  const { selectors, cni, periods } = opts;
  const cells = Array.from(document.querySelectorAll(selectors.grade_cell_anchor)).filter(
    (a) => a.getAttribute('data-cni') === cni
  ) as HTMLAnchorElement[];
  if (cells.length === 0) return null;
  let target: HTMLAnchorElement | undefined;
  for (const period of periods) {
    target = cells.find((a) => a.getAttribute('data-lit') === period);
    if (target) break;
  }
  target = target ?? cells[cells.length - 1]!;
  target.click();
  return target.getAttribute('data-lit') ?? '';
}

/**
 * Skyward reuses ONE #gradeInfoDialog element for every course and refills it
 * when the next course's request comes back, so for a moment after a click the
 * dialog still holds the previous course. Reading it then files that course's
 * work under the next one, and every later course is off by one as well.
 *
 * So the dialog must say whose it is. Family Access names the course twice:
 *  - the grid id ends in the section id, `grid_stuGradeInfoGrid_<student>_<section>_…`,
 *    the same id the course's grade cells carry in `data-cni`;
 *  - the heading reads `COURSE NAME (Period 3) Teacher`.
 * A dialog that names another course is never ready. Only when a dialog names
 * no course at all does the older rule apply: it is ready once its content
 * differs from the content closeSkywardDialogs last recorded (data-slc-seen).
 *
 * Returns 'verified' when the dialog names this course, 'unverified' when it
 * is new content that names no course, and '' when there is nothing to read yet.
 *
 * (The id prefix and heading class are written here, not in the selector table:
 * installed apps reject a v1 table with a key they do not know.)
 */
export interface ISkywardGradeInfoReadyOpts {
  readonly selectors: ISkywardSelectorsV1;
  /** Section id of the course whose grade cell was clicked. */
  readonly cni?: string;
  readonly courseName?: string;
  readonly coursePeriod?: string;
}

export type SkywardGradeInfoReady = 'verified' | 'unverified' | '';

export function isSkywardGradeInfoReady(opts: ISkywardGradeInfoReadyOpts): SkywardGradeInfoReady {
  const { selectors, cni } = opts;
  const courseName = opts.courseName ?? '';
  const coursePeriod = opts.coursePeriod ?? '';
  const fingerprint = (d: Element): string => {
    const text = (d.textContent ?? '').replace(/\s+/g, ' ').trim();
    return `${text.length}:${text.slice(0, 300)}`;
  };
  const namesCourse = (d: Element): 'yes' | 'no' | 'unknown' => {
    const grid = d.querySelector('[id^="grid_stuGradeInfoGrid_"]');
    if (grid && cni) return grid.id.split('_').includes(cni) ? 'yes' : 'no';
    const heading = (d.querySelector('.gb_heading')?.textContent ?? '').toLowerCase();
    const period = /\(\s*period\s*([0-9]+[a-z]?)\s*\)/.exec(heading)?.[1];
    if (!period || !coursePeriod) return 'unknown';
    if (period !== coursePeriod.toLowerCase()) return 'no';
    const letters = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
    return letters(heading).includes(letters(courseName)) ? 'yes' : 'no';
  };
  let ready: SkywardGradeInfoReady = '';
  for (const d of Array.from(document.querySelectorAll(selectors.grade_info_dialog))) {
    const hasTable = Array.from(d.querySelectorAll(selectors.table)).some((t) => {
      const header = t.querySelector(selectors.tr)?.textContent ?? '';
      return header.includes('Assignment') && (header.includes('Due') || header.includes('Score'));
    });
    if (!hasTable) continue;
    const names = namesCourse(d);
    if (names === 'yes') return 'verified';
    if (names === 'unknown' && d.getAttribute('data-slc-seen') !== fingerprint(d)) {
      ready = 'unverified';
    }
  }
  return ready;
}

/**
 * Close Skyward's overlay dialogs (.sf_DialogWrap close buttons, else Escape)
 * and mark every #gradeInfoDialog as read, so a later wait only matches the
 * next course's dialog. Returns how many close buttons were clicked.
 */
export function closeSkywardDialogs(selectors: ISkywardSelectorsV1): number {
  let closed = 0;
  for (const wrap of Array.from(document.querySelectorAll(selectors.dialog_wrap))) {
    const style = window.getComputedStyle(wrap);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const button = wrap.querySelector(selectors.dialog_close);
    if (button) {
      (button as HTMLElement).click();
      closed++;
    }
  }
  if (closed === 0) {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true })
    );
  }
  for (const dialog of Array.from(document.querySelectorAll(selectors.grade_info_dialog))) {
    const text = (dialog.textContent ?? '').replace(/\s+/g, ' ').trim();
    dialog.setAttribute('data-slc-seen', `${text.length}:${text.slice(0, 300)}`);
  }
  return closed;
}
