import type { IPageDriver } from '../driver/IPageDriver';
import type { ICanvasApiCourseRow } from '../extractors/canvas/canvas-extractors';
import { SyncError } from '../pipeline/types';
import { canvasSubmissionStatus, canvasWatchedStudentIds, runCanvasRecipe } from './canvas-recipe';

describe('canvasSubmissionStatus', () => {
  it.each([
    ['past due and not handed in', { missing: true, workflow_state: 'unsubmitted' }, 'Missing'],
    ['handed in after the deadline', { late: true, workflow_state: 'submitted' }, 'Late'],
    ['graded', { workflow_state: 'graded' }, 'Graded'],
    ['handed in', { workflow_state: 'submitted' }, 'Submitted'],
    ['not handed in yet', { workflow_state: 'unsubmitted' }, 'Unsubmitted'],
  ])('says %s work is %p -> %s', (_what, submission, expected) => {
    expect(canvasSubmissionStatus(submission)).toBe(expected);
  });

  it('counts work waiting for the teacher to mark it as handed in', () => {
    // A quiz with a written answer stays in this state until the teacher has read it.
    expect(canvasSubmissionStatus({ workflow_state: 'pending_review' })).toBe('Submitted');
  });

  it('puts missing before late, and late before the state', () => {
    expect(canvasSubmissionStatus({ missing: true, late: true, workflow_state: 'graded' })).toBe(
      'Missing'
    );
    expect(canvasSubmissionStatus({ late: true, workflow_state: 'graded' })).toBe('Late');
  });

  it('says nothing when Canvas sends no submission, or a state it does not know', () => {
    expect(canvasSubmissionStatus(undefined)).toBeUndefined();
    expect(canvasSubmissionStatus({})).toBeUndefined();
    expect(canvasSubmissionStatus({ workflow_state: 'deleted' })).toBeUndefined();
  });
});

/** Answers each page function by name, the way a signed-in Canvas page would. */
class FakeCanvasDriver implements IPageDriver {
  readonly evaluated: string[] = [];
  readonly coursesRequestedFor: string[] = [];

  constructor(
    private readonly page: {
      readonly observees: ReadonlyArray<{ id: string; name: string }>;
      readonly accountCourses?: readonly ICanvasApiCourseRow[];
      readonly coursesByStudent?: Readonly<Record<string, readonly ICanvasApiCourseRow[]>>;
    }
  ) {}

  async goto(): Promise<void> {}
  url(): string {
    return 'https://canvas.example.test';
  }
  async evaluate<TArgs extends unknown[], TResult>(
    fn: (...args: TArgs) => TResult | Promise<TResult>,
    ...args: TArgs
  ): Promise<TResult> {
    this.evaluated.push(fn.name);
    const answer = (value: unknown): TResult => value as TResult;
    switch (fn.name) {
      case 'extractCanvasUser':
        return answer('Pat Parent');
      case 'fetchCanvasObservees':
        return answer(this.page.observees);
      case 'fetchCanvasCourses':
        return answer(this.page.accountCourses ?? []);
      case 'fetchCanvasCoursesForUser': {
        const studentId = String(args[0]);
        this.coursesRequestedFor.push(studentId);
        return answer(this.page.coursesByStudent?.[studentId] ?? []);
      }
      default:
        return answer([]);
    }
  }
  async content(): Promise<string> {
    return '';
  }
  async waitForLoad(): Promise<void> {}
  async waitForUrlIncludes(): Promise<void> {}
  async sleep(): Promise<void> {}
  onNewPage(): void {}
}

function course(
  id: number,
  name: string,
  enrollments: ICanvasApiCourseRow['enrollments']
): ICanvasApiCourseRow {
  return { id, name, course_code: name, teachers: [], enrollments, term: { name: 'Fall' } };
}

const ANN = { id: '42', name: 'Ann Example' };
const BEN = { id: '99', name: 'Ben Example' };
const ANN_BIOLOGY = course(1, 'Ann Biology', [{ type: 'observer', associated_user_id: 42 }]);
const BEN_ALGEBRA = course(2, 'Ben Algebra', [{ type: 'observer', associated_user_id: 99 }]);

async function mismatchOf(run: Promise<unknown>): Promise<SyncError> {
  const err = await run.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(SyncError);
  return err as SyncError;
}

describe('runCanvasRecipe on a parent account with several students', () => {
  it('stops when no student matches the selected child, before reading any course', async () => {
    const driver = new FakeCanvasDriver({
      observees: [ANN, BEN],
      accountCourses: [ANN_BIOLOGY, BEN_ALGEBRA],
    });
    const err = await mismatchOf(
      runCanvasRecipe(driver, 'https://canvas.example.test', { studentNameHint: 'Casey Other' })
    );
    expect(err.phase).toBe('STUDENT_MISMATCH');
    expect(driver.evaluated).not.toContain('fetchCanvasCourses');
    expect(driver.evaluated).not.toContain('fetchCanvasCoursesForUser');
    expect(driver.evaluated).not.toContain('fetchCanvasPlannerItems');
  });

  it('stops when the hint is a portal id that is not one of the students', async () => {
    const driver = new FakeCanvasDriver({ observees: [ANN, BEN] });
    const err = await mismatchOf(
      runCanvasRecipe(driver, 'https://canvas.example.test', {
        observeeUserId: 'stu-123',
        studentNameHint: 'stu-123',
      })
    );
    expect(err.phase).toBe('STUDENT_MISMATCH');
  });

  it('stops when there is no name to go by', async () => {
    const driver = new FakeCanvasDriver({ observees: [ANN, BEN] });
    const err = await mismatchOf(runCanvasRecipe(driver, 'https://canvas.example.test'));
    expect(err.phase).toBe('STUDENT_MISMATCH');
  });

  it('reads only the selected child’s courses when the name matches', async () => {
    const driver = new FakeCanvasDriver({
      observees: [ANN, BEN],
      accountCourses: [ANN_BIOLOGY, BEN_ALGEBRA],
      coursesByStudent: { '42': [ANN_BIOLOGY], '99': [BEN_ALGEBRA] },
    });
    const extract = await runCanvasRecipe(driver, 'https://canvas.example.test', {
      studentNameHint: 'Ben',
    });
    expect(extract.courses.map((c) => c.name)).toEqual(['Ben Algebra']);
    expect(driver.coursesRequestedFor).toEqual(['99']);
    expect(driver.evaluated).not.toContain('fetchCanvasCourses');
  });

  it('stops when Canvas lists no observees but the courses show two watched students', async () => {
    const driver = new FakeCanvasDriver({
      observees: [],
      accountCourses: [ANN_BIOLOGY, BEN_ALGEBRA],
    });
    const err = await mismatchOf(
      runCanvasRecipe(driver, 'https://canvas.example.test', { studentNameHint: 'Ann Example' })
    );
    expect(err.phase).toBe('STUDENT_MISMATCH');
    expect(driver.evaluated).not.toContain('fetchCanvasCourseAssignments');
  });
});

describe('runCanvasRecipe on accounts with one student', () => {
  it('reads a parent account that follows one student', async () => {
    const driver = new FakeCanvasDriver({
      observees: [ANN],
      coursesByStudent: { '42': [ANN_BIOLOGY] },
    });
    const extract = await runCanvasRecipe(driver, 'https://canvas.example.test', {
      studentNameHint: 'Annie',
    });
    expect(extract.courses.map((c) => c.name)).toEqual(['Ann Biology']);
  });

  it('reads a student’s own account', async () => {
    const driver = new FakeCanvasDriver({
      observees: [],
      accountCourses: [course(3, 'Chemistry', [{ type: 'student' }])],
    });
    const extract = await runCanvasRecipe(driver, 'https://canvas.example.test', {
      studentNameHint: 'Ann Example',
    });
    expect(extract.courses.map((c) => c.name)).toEqual(['Chemistry']);
  });

  it('reads a parent account whose courses all name the same watched student', async () => {
    const driver = new FakeCanvasDriver({
      observees: [],
      accountCourses: [
        ANN_BIOLOGY,
        course(4, 'Ann Art', [{ type: 'observer', associated_user_id: 42 }]),
      ],
    });
    const extract = await runCanvasRecipe(driver, 'https://canvas.example.test');
    expect(extract.courses.map((c) => c.name)).toEqual(['Ann Biology', 'Ann Art']);
  });
});

describe('canvasWatchedStudentIds', () => {
  it('collects the watched student from parent enrollments only', () => {
    const rows = [
      ANN_BIOLOGY,
      BEN_ALGEBRA,
      course(5, 'Own course', [{ type: 'student', associated_user_id: 7 }]),
      course(6, 'No id', [{ type: 'observer' }, { type: 'observer', associated_user_id: null }]),
    ];
    expect([...canvasWatchedStudentIds(rows)].sort()).toEqual(['42', '99']);
  });
});
