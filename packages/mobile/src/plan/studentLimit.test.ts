import { ApiError } from '../api/ApiError';
import {
  STUDENT_LIMIT_NEXT_STEP,
  STUDENT_LIMIT_TEXT,
  STUDENT_LIMIT_TITLE,
  isStudentLimitError,
  isStudentLimitResponse,
  studentLimitNotice,
  withPhoneLimitWording,
} from './studentLimit';

/** What the API sends with the limit: written for the website, never shown by the app. */
const SERVER_TEXT = 'Your free plan allows up to 1 student. Upgrade to add more.';

/** Words the app must not show: it sells nothing. */
const SALES_WORDS = /upgrade|\bbuy\b|purchase|price|\$\d/i;

describe('the phone’s own wording', () => {
  it('is one neutral sentence that points at the web', () => {
    expect(STUDENT_LIMIT_TEXT).toBe(
      'You are at your student limit. To add another student, change your membership on the web.'
    );
    expect(STUDENT_LIMIT_TEXT.endsWith(STUDENT_LIMIT_NEXT_STEP)).toBe(true);
  });

  it('never sells: no sales word, no amount, no link', () => {
    for (const text of [STUDENT_LIMIT_TEXT, STUDENT_LIMIT_NEXT_STEP, STUDENT_LIMIT_TITLE]) {
      expect(text).not.toMatch(SALES_WORDS);
      expect(text).not.toMatch(/https?:|scholarmancy\.com/i);
    }
  });
});

describe('isStudentLimitResponse', () => {
  it.each([
    [403, 'PLAN_LIMIT_REACHED', true],
    [403, 'PLAN_LIMIT', true],
    // The API also answers 409 PLAN_LIMIT on the website, for a different refusal.
    [409, 'PLAN_LIMIT', false],
    [403, 'FORBIDDEN', false],
    [403, undefined, false],
    [500, 'PLAN_LIMIT_REACHED', false],
  ])('%s %s → %s', (status, code, expected) => {
    expect(isStudentLimitResponse(status, code)).toBe(expected);
  });
});

describe('isStudentLimitError', () => {
  it('recognises the API error by its code, whatever its text', () => {
    expect(isStudentLimitError(new ApiError(SERVER_TEXT, 403, 'PLAN_LIMIT_REACHED'))).toBe(true);
    expect(isStudentLimitError(new ApiError('anything', 403, 'PLAN_LIMIT'))).toBe(true);
  });

  it('recognises it inside the error a sync wraps it in', () => {
    const wrapped = Object.assign(new Error('Upload failed'), {
      phase: 'upload',
      cause: new ApiError(SERVER_TEXT, 403, 'PLAN_LIMIT'),
    });
    expect(isStudentLimitError(wrapped)).toBe(true);
  });

  it('is false for every other failure', () => {
    expect(isStudentLimitError(new ApiError('Forbidden', 403, 'FORBIDDEN'))).toBe(false);
    expect(isStudentLimitError(new ApiError('Conflict', 409, 'PLAN_LIMIT'))).toBe(false);
    expect(isStudentLimitError(new ApiError('No code', 403))).toBe(false);
    expect(isStudentLimitError(new Error(SERVER_TEXT))).toBe(false);
    expect(isStudentLimitError({ status: '403', code: 'PLAN_LIMIT' })).toBe(false);
    expect(isStudentLimitError('PLAN_LIMIT')).toBe(false);
    expect(isStudentLimitError(null)).toBe(false);
    expect(isStudentLimitError(undefined)).toBe(false);
  });

  it('does not follow a chain of causes without end', () => {
    const loop: { cause?: unknown } = {};
    loop.cause = loop;
    expect(isStudentLimitError(loop)).toBe(false);
  });
});

describe('withPhoneLimitWording', () => {
  it('replaces the server’s sentence saved by an earlier version of the app', () => {
    expect(withPhoneLimitWording(SERVER_TEXT)).toBe(STUDENT_LIMIT_TEXT);
    expect(
      withPhoneLimitWording('Your family plan allows up to 5 students. Upgrade to add more.')
    ).toBe(STUDENT_LIMIT_TEXT);
  });

  it('leaves every other message alone', () => {
    for (const message of ['Network request failed.', 'ZERO_ROWS', STUDENT_LIMIT_TEXT, '']) {
      expect(withPhoneLimitWording(message)).toBe(message);
    }
  });
});

describe('studentLimitNotice', () => {
  it('names the account’s real limit when the phone knows it', () => {
    expect(studentLimitNotice({ allowed: 1, studentNames: ['Ada'] })).toBe(
      'This account can have 1 student. Ada is set up. To add another student, change your membership on the web.'
    );
    expect(studentLimitNotice({ allowed: 2, studentNames: ['Ada', 'Ben'] })).toBe(
      'This account can have 2 students. Ada and Ben are set up. To add another student, change your membership on the web.'
    );
    expect(studentLimitNotice({ allowed: 3, studentNames: ['Ada', 'Ben', 'Cal'] })).toBe(
      'This account can have 3 students. Ada, Ben and Cal are set up. To add another student, change your membership on the web.'
    );
  });

  it('names no number when the limit is not known', () => {
    const text = studentLimitNotice({ allowed: null, studentNames: ['Ada'] });
    expect(text).toBe(
      'You are at your student limit. Ada is set up. To add another student, change your membership on the web.'
    );
    expect(text).not.toMatch(/\d|\bone\b/i);
  });

  it.each([0, -1, 1.5, Number.NaN])('names no number for a limit of %s', (allowed) => {
    expect(studentLimitNotice({ allowed, studentNames: ['Ada'] })).not.toMatch(/\d/);
  });

  it('skips blank names', () => {
    expect(studentLimitNotice({ allowed: 1, studentNames: [' ', ''] })).toBe(
      'This account can have 1 student. To add another student, change your membership on the web.'
    );
    expect(studentLimitNotice({ allowed: null, studentNames: [] })).toBe(STUDENT_LIMIT_TEXT);
  });

  it('never sells', () => {
    for (const allowed of [null, 1, 2, 5]) {
      expect(studentLimitNotice({ allowed, studentNames: ['Ada'] })).not.toMatch(SALES_WORDS);
    }
  });
});
