import {
  TERM_SUMMARY_BIG_MOVE,
  type ITermSummarySettings,
  type TermSummaryTextStyle,
} from '@scholaracle/contracts';

/** One class as a closed grading period left it. */
export interface ITermSummaryClass {
  readonly course: string;
  /** The period's last grade, in percent. */
  readonly percent: number;
  /** The period before's last grade, when one was saved. */
  readonly previousPercent?: number;
  /** Too few graded scores in the period to stand behind the percent. */
  readonly isThin?: boolean;
}

/** A semester, exam or final mark the school posted for one class. */
export interface ITermSummaryMark {
  readonly course: string;
  readonly label: string;
  readonly value: string;
}

export interface ITermSummaryClassData {
  readonly course: string;
  readonly percent: number;
  readonly previousPercent?: number;
  readonly change?: number;
  readonly isThin: boolean;
  readonly isMover: boolean;
}

/** What the notify job carries; the text and email templates read it. */
export interface ITermSummaryData {
  readonly studentName: string;
  readonly kind: 'closed' | 'marks';
  readonly termName?: string;
  /** Sentence start of the text message. */
  readonly textHeadline: string;
  /** What the text lists after the headline. */
  readonly textList: string;
  readonly textStyle: TermSummaryTextStyle;
  readonly classes: readonly ITermSummaryClassData[];
  readonly marks: readonly ITermSummaryMark[];
  readonly dashboardUrl?: string;
}

/** The school's code in words: SM1 → "Semester 1", EX2 → "Exam 2", FIN → "Final". */
export function termMarkLabel(code: string): string {
  const m = /^(SM|EX)(\d)$/i.exec(code);
  if (m) return `${m[1]!.toUpperCase() === 'SM' ? 'Semester' : 'Exam'} ${m[2]}`;
  return /^FIN/i.test(code) ? 'Final' : code;
}

/** "Algebra I (Room 204, Mrs. Smith)" → "Algebra I". */
export function cleanCourseName(name: string): string {
  return name.replace(/\s*\([^)]*\)?/g, '').trim() || 'a class';
}

function signed(n: number): string {
  const r = Math.round(n);
  return r > 0 ? `+${r}` : `${r}`;
}

function classData(c: ITermSummaryClass): ITermSummaryClassData {
  const change =
    c.previousPercent !== undefined && !c.isThin ? c.percent - c.previousPercent : undefined;
  return {
    course: cleanCourseName(c.course),
    percent: c.percent,
    ...(c.previousPercent !== undefined ? { previousPercent: c.previousPercent } : {}),
    ...(change !== undefined ? { change } : {}),
    isThin: c.isThin === true,
    isMover: change !== undefined && Math.abs(change) >= TERM_SUMMARY_BIG_MOVE,
  };
}

/** Movers first (biggest move first), then the rest by name. */
function orderClasses(list: readonly ITermSummaryClassData[]): ITermSummaryClassData[] {
  return [...list].sort((a, b) => {
    if (a.isMover !== b.isMover) return a.isMover ? -1 : 1;
    if (a.isMover && b.isMover) return Math.abs(b.change!) - Math.abs(a.change!);
    return a.course.localeCompare(b.course);
  });
}

function textListFor(
  classes: readonly ITermSummaryClassData[],
  style: TermSummaryTextStyle
): string {
  const part = (c: ITermSummaryClassData): string =>
    c.isThin
      ? `${c.course} too few scores`
      : c.change !== undefined && c.isMover
        ? `${c.course} ${Math.round(c.percent)}% (${signed(c.change)})`
        : `${c.course} ${Math.round(c.percent)}%`;
  if (style === 'all') return classes.map(part).join(', ');
  const movers = classes.filter((c) => c.isMover);
  if (movers.length === 0) {
    return `no class moved ${TERM_SUMMARY_BIG_MOVE} points or more`;
  }
  const rest = classes.length - movers.length;
  return `${movers.map(part).join(', ')}${rest > 0 ? `; ${rest} other${rest === 1 ? '' : 's'} steady` : ''}`;
}

export function textStyleOf(settings: ITermSummarySettings | undefined): TermSummaryTextStyle {
  return settings?.textStyle === 'all' ? 'all' : 'movers';
}

/** The message for a grading period that has closed. */
export function composeClosedTermSummary(input: {
  readonly studentName: string;
  readonly termName: string;
  readonly classes: readonly ITermSummaryClass[];
  readonly settings?: ITermSummarySettings;
  readonly dashboardUrl?: string;
}): ITermSummaryData {
  const textStyle = textStyleOf(input.settings);
  const classes = orderClasses(input.classes.map(classData));
  const first = input.studentName.trim().split(/\s+/)[0] || 'Your student';
  return {
    studentName: input.studentName,
    kind: 'closed',
    termName: input.termName,
    textHeadline: `${first}'s ${input.termName} grades are final`,
    textList: textListFor(classes, textStyle),
    textStyle,
    classes,
    marks: [],
    ...(input.dashboardUrl ? { dashboardUrl: input.dashboardUrl } : {}),
  };
}

/** The message for newly posted semester, exam or final marks. */
export function composeMarksSummary(input: {
  readonly studentName: string;
  readonly marks: readonly ITermSummaryMark[];
  readonly dashboardUrl?: string;
}): ITermSummaryData {
  const first = input.studentName.trim().split(/\s+/)[0] || 'Your student';
  const labels = [...new Set(input.marks.map((m) => termMarkLabel(m.label)))];
  return {
    studentName: input.studentName,
    kind: 'marks',
    textHeadline: `${first}'s ${labels.join(' and ').toLowerCase()} ${labels.length > 1 ? 'marks are' : 'mark is'} posted`,
    textList: input.marks.map((m) => `${cleanCourseName(m.course)} ${m.value}`).join(', '),
    textStyle: 'all',
    classes: [],
    marks: input.marks.map((m) => ({ ...m, course: cleanCourseName(m.course) })),
    ...(input.dashboardUrl ? { dashboardUrl: input.dashboardUrl } : {}),
  };
}
