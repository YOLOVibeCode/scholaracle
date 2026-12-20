/**
 * Skyward transformer tests — TDD for _cni-based course IDs, teacher ops from
 * schedule, attendance courseExternalId, and single-arg extractor contract.
 */

import { transformSkywardExtract, type ISkywardFullExtract } from '../../index';
import type { ITransformContext } from '../../types';

const ctx: ITransformContext = {
  provider: 'skyward',
  adapterId: 'com.skyward.grade',
  studentExternalId: 'stu-emma',
  institutionExternalId: 'inst-test',
};

function makeExtract(overrides: Partial<ISkywardFullExtract> = {}): ISkywardFullExtract {
  return {
    student: 'Emma Sample',
    school: 'Central HS',
    courses: [],
    missingAssignments: [],
    assignments: [],
    attendance: [],
    schedule: [],
    timestamp: '2026-01-15T10:00:00.000Z',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// native-ids: course externalId uses _cni when present
// ---------------------------------------------------------------------------

describe('native IDs — Skyward', () => {
  it('course externalId uses _cni when present', () => {
    const extract = makeExtract({
      courses: [
        {
          name: 'ALGEBRA 1',
          period: '1',
          _cni: 'ABC123',
          teacher: 'Smith',
          currentGrade: '90%',
          grades: {},
          time: '',
        },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const courseOp = ops.find((o) => o.entity === 'course');
    expect(courseOp?.key.externalId).toBe('skyward-course-ABC123');
  });

  it('course externalId falls back to period-slug when _cni absent', () => {
    const extract = makeExtract({
      courses: [
        {
          name: 'ALGEBRA 1',
          period: '1',
          _cni: undefined,
          teacher: 'Smith',
          currentGrade: '90%',
          grades: {},
          time: '',
        },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const courseOp = ops.find((o) => o.entity === 'course');
    expect(courseOp?.key.externalId).toBe('skyward-course-1-algebra-1');
  });

  it('gradeSnapshot externalId matches the course externalId pattern', () => {
    const extract = makeExtract({
      courses: [
        {
          name: 'ALGEBRA 1',
          period: '1',
          _cni: 'XYZ',
          teacher: '',
          currentGrade: '85',
          grades: {},
          time: '',
        },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const gradeOp = ops.find((o) => o.entity === 'gradeSnapshot');
    expect(gradeOp?.key.courseExternalId).toBe('skyward-course-XYZ');
    expect(gradeOp?.record?.['courseExternalId']).toBe('skyward-course-XYZ');
  });

  it('missing assignment courseExtId respects _cni of matched course', () => {
    const extract = makeExtract({
      courses: [
        {
          name: 'ALGEBRA 1',
          period: '1',
          _cni: 'A1CNI',
          teacher: '',
          currentGrade: '',
          grades: {},
          time: '',
        },
      ],
      missingAssignments: [
        {
          title: 'HW 3',
          course: 'ALGEBRA 1',
          period: '1',
          dueDate: '01/20/2026',
          teacher: 'Smith',
        },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const assignOp = ops.find((o) => o.entity === 'assignment');
    expect(assignOp?.key.courseExternalId).toBe('skyward-course-A1CNI');
    expect(assignOp?.record?.['courseExternalId']).toBe('skyward-course-A1CNI');
  });
});

// ---------------------------------------------------------------------------
// four-pictures: teacher ops from schedule
// ---------------------------------------------------------------------------

describe('gradebook rows go to the course whose dialog listed them — Skyward', () => {
  const course = (name: string, cni: string): ISkywardFullExtract['courses'][number] => ({
    name,
    period: '3',
    _cni: cni,
    teacher: '',
    currentGrade: '90',
    grades: {},
    time: '',
  });
  const row = (
    title: string,
    courseName: string,
    cni?: string
  ): ISkywardFullExtract['assignments'][number] => ({
    title,
    course: courseName,
    period: '3',
    category: '',
    dueDate: '01/12/2026',
    pointsEarned: '9',
    pointsPossible: '10',
    grade: '90',
    status: 'graded',
    _cni: cni,
  });
  const courseOf = (extract: ISkywardFullExtract, title: string): string | undefined =>
    transformSkywardExtract(extract, ctx).find(
      (o) => o.entity === 'assignment' && (o.record as { title?: string }).title === title
    )?.key.courseExternalId;

  // A fall class and a spring class in the same period: the period alone picks the first.
  const courses = [course('HEALTH', 'FALL1'), course('ART 1', 'SPR1')];

  it('uses the section id when two courses share a period', () => {
    const extract = makeExtract({
      courses,
      assignments: [row('Food Log', 'HEALTH', 'FALL1'), row('Clay Pot', 'ART 1', 'SPR1')],
    });
    expect(courseOf(extract, 'Food Log')).toBe('skyward-course-FALL1');
    expect(courseOf(extract, 'Clay Pot')).toBe('skyward-course-SPR1');
  });

  it('without a section id, prefers the course matching both period and name', () => {
    const extract = makeExtract({ courses, assignments: [row('Clay Pot', 'ART 1')] });
    expect(courseOf(extract, 'Clay Pot')).toBe('skyward-course-SPR1');
  });
});

describe('teacher ops — Skyward', () => {
  it('emits teacher op for each distinct teacher in schedule', () => {
    const extract = makeExtract({
      schedule: [
        {
          period: '1',
          course: 'ALGEBRA 1',
          teacher: 'Smith, John',
          room: '101',
          time: '8:00 AM - 8:50 AM',
        },
        {
          period: '2',
          course: 'ENGLISH 2',
          teacher: 'Jones, Mary',
          room: '205',
          time: '9:00 AM - 9:50 AM',
        },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const teacherOps = ops.filter((o) => o.entity === 'teacher');
    expect(teacherOps).toHaveLength(2);
    const names = teacherOps.map((o) => o.record?.['name']).sort();
    expect(names).toEqual(['Jones, Mary', 'Smith, John']);
  });

  it('deduplicates the same teacher across periods', () => {
    const extract = makeExtract({
      schedule: [
        { period: '1', course: 'ALGEBRA 1', teacher: 'Smith, John', room: '101', time: '' },
        { period: '2', course: 'ALGEBRA 2', teacher: 'Smith, John', room: '101', time: '' },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const teacherOps = ops.filter((o) => o.entity === 'teacher');
    expect(teacherOps).toHaveLength(1);
  });

  it('teacher record includes list of courseExternalIds for their courses', () => {
    const extract = makeExtract({
      courses: [
        {
          name: 'ALGEBRA 1',
          period: '1',
          _cni: 'A1',
          teacher: '',
          currentGrade: '',
          grades: {},
          time: '',
        },
      ],
      schedule: [
        { period: '1', course: 'ALGEBRA 1', teacher: 'Smith, John', room: '101', time: '' },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const teacherOp = ops.find((o) => o.entity === 'teacher');
    expect(teacherOp?.record?.['courseExternalIds']).toContain('skyward-course-A1');
  });
});

// ---------------------------------------------------------------------------
// four-pictures: attendance courseExternalId via _cni
// ---------------------------------------------------------------------------

describe('attendance courseExternalId — Skyward', () => {
  it('attendance op includes courseExternalId when period matches a course with _cni', () => {
    const extract = makeExtract({
      courses: [
        {
          name: 'ALGEBRA 1',
          period: '1',
          _cni: 'A1CNI',
          teacher: '',
          currentGrade: '',
          grades: {},
          time: '',
        },
      ],
      attendance: [
        { date: '01/10/2026', period: '1', status: 'Present', reason: '', course: 'ALGEBRA 1' },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const attOp = ops.find((o) => o.entity === 'attendanceEvent');
    expect(attOp?.record?.['courseExternalId']).toBe('skyward-course-A1CNI');
  });

  it('attendance externalId uses date+period (not array index)', () => {
    const extract = makeExtract({
      attendance: [{ date: '01/10/2026', period: '1', status: 'Present', reason: '', course: '' }],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const attOp = ops.find((o) => o.entity === 'attendanceEvent');
    expect(attOp?.key.externalId).toBe('skyward-attendance-2026-01-10-1');
    // no raw array index in id — the positive assertion above is sufficient
  });
});

describe('tutorialWindow — Skyward', () => {
  it('should emit tutorialWindow on course when extract includes tutorial text', () => {
    const extract = makeExtract({
      courses: [
        {
          name: 'Algebra',
          period: '2',
          time: '8:00 AM - 9:00 AM',
          teacher: 'Smith',
          currentGrade: '95',
          grades: {},
          tutorialWindow: 'Tutorial: Tue/Thu 7:15–7:45 AM',
        },
      ],
    });
    const ops = transformSkywardExtract(extract, ctx);
    const courseOp = ops.find((o) => o.entity === 'course');
    expect(courseOp?.record?.['tutorialWindow']).toBe('Tue/Thu 7:15–7:45 AM');
  });
});

// ---------------------------------------------------------------------------
// Missing work is written once: the missing list folds into the gradebook row
// ---------------------------------------------------------------------------

describe('missing list vs gradebook — Skyward', () => {
  const algebra = {
    name: 'ALGEBRA 1',
    period: '1',
    _cni: 'A1CNI',
    teacher: '',
    currentGrade: '',
    grades: {},
    time: '',
  };
  const listed = {
    title: 'HW 3',
    course: 'ALGEBRA 1',
    period: '1',
    dueDate: '01/20/2026',
    teacher: 'Smith',
  };
  const gradebookEntry = (status: 'graded' | 'missing' | 'late' | 'unknown') => ({
    title: 'HW 3',
    course: 'ALGEBRA 1',
    period: '1',
    category: 'Daily',
    dueDate: 'Tue Jan 20, 2026',
    pointsEarned: '',
    pointsPossible: '10',
    grade: '',
    status,
  });
  const assignmentOps = (extract: ISkywardFullExtract) =>
    transformSkywardExtract(extract, ctx).filter((o) => o.entity === 'assignment');

  it('writes work flagged on both the list and the gradebook once, as the gradebook row', () => {
    const ops = assignmentOps(
      makeExtract({
        courses: [algebra],
        missingAssignments: [listed],
        assignments: [gradebookEntry('missing')],
      })
    );
    expect(ops).toHaveLength(1);
    expect(ops[0]?.key.externalId).toBe('skyward-assign-1-hw-3-2026-01-20');
    expect(ops[0]?.record?.['status']).toBe('missing');
  });

  it('marks the gradebook row missing when only the list flags it', () => {
    const ops = assignmentOps(
      makeExtract({
        courses: [algebra],
        missingAssignments: [listed],
        assignments: [gradebookEntry('unknown')],
      })
    );
    expect(ops).toHaveLength(1);
    expect(ops[0]?.record?.['status']).toBe('missing');
  });

  it('keeps the gradebook status when the gradebook already decided', () => {
    const ops = assignmentOps(
      makeExtract({
        courses: [algebra],
        missingAssignments: [listed],
        assignments: [gradebookEntry('graded')],
      })
    );
    expect(ops).toHaveLength(1);
    expect(ops[0]?.record?.['status']).toBe('graded');
  });

  it('still writes listed work the gradebook does not show', () => {
    const ops = assignmentOps(
      makeExtract({
        courses: [algebra],
        missingAssignments: [{ ...listed, title: 'Project 1' }],
        assignments: [gradebookEntry('unknown')],
      })
    );
    expect(ops.map((o) => o.key.externalId).sort()).toEqual([
      'skyward-assign-1-hw-3-2026-01-20',
      'skyward-missing-project-1-1-2026-01-20',
    ]);
    const gradebookOp = ops.find((o) => o.key.externalId.startsWith('skyward-assign-'));
    expect(gradebookOp?.record?.['status']).toBe('unknown');
  });
});

describe('grading period on the grade record — Skyward', () => {
  const course = {
    name: 'ART 1',
    period: '3',
    _cni: 'SPR1',
    teacher: '',
    currentGrade: '90',
    grades: {},
    time: '',
  };
  const row = (extra: Partial<ISkywardFullExtract['assignments'][number]>) => ({
    title: 'Clay Pot',
    course: 'ART 1',
    period: '3',
    category: '',
    dueDate: '01/12/2026',
    pointsEarned: '9',
    pointsPossible: '10',
    grade: '90',
    status: 'graded' as const,
    _cni: 'SPR1',
    ...extra,
  });
  const gradeRecord = (extract: ISkywardFullExtract): Record<string, unknown> =>
    transformSkywardExtract(extract, ctx).find((o) => o.entity === 'gradeSnapshot')!
      .record as Record<string, unknown>;

  it('carries the period name and dates the class pop-up showed', () => {
    const record = gradeRecord(
      makeExtract({
        courses: [course],
        assignments: [row({ termLabel: '2ND', termStart: '2026-10-13', termEnd: '2026-12-18' })],
      })
    );
    expect(record).toMatchObject({
      termName: '2ND',
      termStart: '2026-10-13',
      termEnd: '2026-12-18',
    });
  });

  it('leaves the fields out when the pop-up named no period, and adds no term op or key', () => {
    const extract = makeExtract({ courses: [course], assignments: [row({})] });
    expect(gradeRecord(extract)).not.toHaveProperty('termStart');
    const ops = transformSkywardExtract(extract, ctx);
    expect(ops.some((o) => o.entity === 'academicTerm')).toBe(false);
    expect(ops.some((o) => o.key.termExternalId)).toBe(false);
  });
  it('carries the semester, exam and final marks the page showed, and not the nine-weeks ones', () => {
    const record = gradeRecord(
      makeExtract({
        courses: [
          { ...course, grades: { '1ST': '80', '2ND': '65', SM1: '72', EX1: '90', FIN: 'X' } },
        ],
        assignments: [row({})],
      })
    );
    expect(record['periodGrades']).toEqual({ SM1: '72', EX1: '90' });
  });

  it('leaves periodGrades out when the page showed none', () => {
    const record = gradeRecord(
      makeExtract({ courses: [{ ...course, grades: { '2ND': '65' } }], assignments: [row({})] })
    );
    expect(record).not.toHaveProperty('periodGrades');
  });
});
