/**
 * The phone's own words for "this account is at its student limit". Pure: no React, no network.
 *
 * The API refuses with 403 and the code PLAN_LIMIT_REACHED (adding a student) or PLAN_LIMIT
 * (a sync that would add one). The sentence it sends with that code is written for the website,
 * where plans are sold. The app sells nothing, so it never shows that sentence: it recognises
 * the refusal by its code and says the text below instead.
 *
 * Nothing here imports from ../api, because ApiError uses this file.
 */

const AT_LIMIT = 'You are at your student limit.';

/** What to do about it. The app only points at the web; it names no plan and no amount. */
export const STUDENT_LIMIT_NEXT_STEP = 'To add another student, change your membership on the web.';

/** The one sentence every screen shows for the limit. */
export const STUDENT_LIMIT_TEXT = `${AT_LIMIT} ${STUDENT_LIMIT_NEXT_STEP}`;

/** Heading for a sync that stopped at the limit. */
export const STUDENT_LIMIT_TITLE = 'Student limit reached';

const STUDENT_LIMIT_STATUS = 403;
const STUDENT_LIMIT_CODES: readonly string[] = ['PLAN_LIMIT_REACHED', 'PLAN_LIMIT'];

/**
 * True for the API's answer "this account is at its student limit". The status is part of the
 * test because the API also uses PLAN_LIMIT, with 409, for a different refusal on the website.
 */
export function isStudentLimitResponse(status: number, code: string | undefined): boolean {
  return (
    status === STUDENT_LIMIT_STATUS && code !== undefined && STUDENT_LIMIT_CODES.includes(code)
  );
}

/** How far to follow `cause`: a sync wraps the API's error once (SyncError.cause). */
const MAX_CAUSE_DEPTH = 3;

/** True when a caught error is that answer, or wraps it. */
export function isStudentLimitError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    const { status, code, cause } = current as {
      readonly status?: unknown;
      readonly code?: unknown;
      readonly cause?: unknown;
    };
    if (
      typeof status === 'number' &&
      typeof code === 'string' &&
      isStudentLimitResponse(status, code)
    ) {
      return true;
    }
    current = cause;
  }
  return false;
}

/**
 * The server's sentence for the limit, where only its text is left and no code: a failed run
 * that an earlier version of the app saved in the phone's sync history.
 */
const SERVER_LIMIT_SENTENCE = /\bplan allows up to \d+ students?\b/i;

/** A saved error message as the phone shows it: the server's limit sentence becomes ours. */
export function withPhoneLimitWording(message: string): string {
  return SERVER_LIMIT_SENTENCE.test(message) ? STUDENT_LIMIT_TEXT : message;
}

function namesAreSetUp(names: readonly string[]): string {
  const named = names.map((name) => name.trim()).filter((name) => name.length > 0);
  if (named.length === 0) return '';
  if (named.length === 1) return `${named[0]} is set up.`;
  return `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]} are set up.`;
}

/**
 * What onboarding says when it could not add every child.
 *
 * `allowed` is the account's real limit when the phone knows it (the subscription's
 * `maxStudents`, as planViewModel reads it). Null, or anything that is not a whole number of
 * one or more, gives a sentence that names no number.
 */
export function studentLimitNotice(params: {
  readonly allowed: number | null;
  readonly studentNames: readonly string[];
}): string {
  const { allowed } = params;
  const opening =
    allowed !== null && Number.isInteger(allowed) && allowed >= 1
      ? `This account can have ${allowed} ${allowed === 1 ? 'student' : 'students'}.`
      : AT_LIMIT;
  return [opening, namesAreSetUp(params.studentNames), STUDENT_LIMIT_NEXT_STEP]
    .filter((part) => part.length > 0)
    .join(' ');
}
