/**
 * The studio grade guard checks the fields that carry grades and the words Scholarmancy writes,
 * never the titles a teacher typed. One ordinary title used to fail a child's whole Today.
 */

import type { ISlcAssignment, ISlcGradeCategory, ISlcGradeSnapshot } from '../../models/Ingest';
import type { IActionItem } from './actionBoard';
import type { ICourseGrade, ICourseGradeAssignment, ICourseGradeRubricScore } from './grades';
import {
  encouragementQuoting,
  type INextStep,
  type ITodayView,
  type IWeekItem,
  type IWeekView,
  type IWorkPackAsset,
  type IWorkPackView,
} from './studio';
import { GRADE_FIELD_KEYS, assertNoGradeLeak } from './studioGradeGuard';

/** Titles teachers really write. None of them is the child's grade. */
const TEACHER_TITLES = [
  'Quiz 11/20',
  'Unit 3 – 85% mastery check',
  '2 point review',
  'Point of View essay',
  'Intro to C++ project',
] as const;

function step(title: string, i: number): INextStep {
  return {
    assignmentExternalId: `a-${i}`,
    title,
    courseName: 'Math 7/8',
    dueAt: '2026-12-07T23:59:00.000Z',
    primaryCtaLabel: 'Open assignment',
  };
}

function weekItem(title: string, i: number): IWeekItem {
  return {
    assignmentExternalId: `w-${i}`,
    title,
    courseName: 'Math 7/8',
    dueAt: '2026-12-07T23:59:00.000Z',
    humanStatus: 'Not turned in',
    studentStatus: 'not_started',
    needs: [],
    primaryCtaLabel: 'Open assignment',
  };
}

const TODAY: ITodayView = {
  encouragement: encouragementQuoting('graded', 'Quiz 11/20'),
  next: step(TEACHER_TITLES[0], 0),
  alsoToday: TEACHER_TITLES.slice(1).map((title, i) => step(title, i + 1)),
};

const WEEK: IWeekView = {
  encouragement: encouragementQuoting('opened_pack', 'Unit 3 – 85% mastery check'),
  owed: [
    {
      ...weekItem(TEACHER_TITLES[0], 0),
      warning: 'Marked done, but the school shows not turned in',
    },
  ],
  days: [
    {
      date: '2026-12-05',
      label: 'Today',
      items: TEACHER_TITLES.slice(1).map((title, i) => weekItem(title, i + 1)),
    },
  ],
  doneThisWeek: TEACHER_TITLES.map((title, i) => ({
    assignmentExternalId: `d-${i}`,
    title,
    courseName: 'Math 7/8',
    confirmedBySchool: true,
  })),
  counts: { owed: 1, due: TEACHER_TITLES.length - 1, done: TEACHER_TITLES.length },
};

type StudioView = ITodayView | IWeekView | IWorkPackView;

const ASSET: IWorkPackAsset = {
  assetId: 'asset-1',
  contentHash: 'hash-1',
  fileName: 'Quiz 11-20 (2 points).pdf',
};

const PACK: IWorkPackView = {
  title: '2 point review',
  courseName: 'Math 7/8',
  humanStatus: 'Not turned in',
  instructionsText: 'Worth 20 points. Aim for 85% or better. Due 11/20. Part A- and B+ problems.',
  primaryAsset: ASSET,
  capturedPages: [{ title: 'Unit 3 – 85% mastery check', text: 'Score 4/5 on the practice.' }],
  needsSchoolLogin: [
    { label: 'Point of View essay rubric', href: 'https://school.example/r', kind: 'external' },
  ],
  moreFromCourse: [{ title: 'Quiz 11/20 study guide' }],
};

describe('assertNoGradeLeak — teacher titles never fail a view', () => {
  it('Today with every such title, and an encouragement quoting one, renders', () => {
    expect(() => assertNoGradeLeak(TODAY, false)).not.toThrow();
  });

  it('This week with the same titles in owed, days and done renders', () => {
    expect(() => assertNoGradeLeak(WEEK, false)).not.toThrow();
  });

  it('the work pack with grade-like words in title, instructions, pages and files renders', () => {
    expect(() => assertNoGradeLeak(PACK, false)).not.toThrow();
  });

  it.each(TEACHER_TITLES)('"%s" quoted in either encouragement line passes', (title) => {
    for (const kind of ['graded', 'opened_pack'] as const) {
      expect(() =>
        assertNoGradeLeak({ ...TODAY, encouragement: encouragementQuoting(kind, title) }, false)
      ).not.toThrow();
    }
  });
});

describe('assertNoGradeLeak — a real grade field is still withheld', () => {
  const cases: readonly [string, StudioView, RegExp][] = [
    [
      'Today next step points earned',
      { ...TODAY, next: { ...step('Quiz 11/20', 0), pointsEarned: 17 } as INextStep },
      /view\.next\.pointsEarned/,
    ],
    [
      'Today also-today letter grade',
      { ...TODAY, alsoToday: [{ ...step('Essay', 1), letterGrade: 'B' } as INextStep] },
      /view\.alsoToday\[0\]\.letterGrade/,
    ],
    [
      'This week owed percent',
      { ...WEEK, owed: [{ ...weekItem('Quiz', 0), percentScore: 85 } as IWeekItem] },
      /view\.owed\[0\]\.percentScore/,
    ],
    [
      'This week day item score',
      {
        ...WEEK,
        days: [
          {
            date: '2026-12-05',
            label: 'Today',
            items: [{ ...weekItem('Lab', 1), score: 9 } as IWeekItem],
          },
        ],
      },
      /view\.days\[0\]\.items\[0\]\.score/,
    ],
    [
      'This week done letter grade',
      {
        ...WEEK,
        doneThisWeek: [
          {
            assignmentExternalId: 'd',
            title: 'Essay',
            courseName: 'English',
            confirmedBySchool: true,
            letterGrade: 'A-',
          } as IWeekView['doneThisWeek'][number],
        ],
      },
      /view\.doneThisWeek\[0\]\.letterGrade/,
    ],
    [
      'work pack course grade',
      { ...PACK, currentGrade: 91.2 } as IWorkPackView,
      /view\.currentGrade/,
    ],
    [
      'work pack rubric deep in a course file',
      {
        ...PACK,
        moreFromCourse: [
          {
            title: 'Rubric',
            asset: {
              ...ASSET,
              rubricScores: [{ criterion: 'Thesis', score: 3 }],
            } as IWorkPackAsset,
          },
        ],
      } as IWorkPackView,
      /view\.moreFromCourse\[0\]\.asset\.rubricScores/,
    ],
  ];

  it.each(cases)('%s throws with the field path', (_name, view, path) => {
    expect(() => assertNoGradeLeak(view, false)).toThrow(path);
    expect(() => assertNoGradeLeak(view, false)).toThrow(/Grade leak/);
  });

  it('an empty grade field (null or undefined) carries nothing', () => {
    const empty = {
      ...TODAY,
      next: { ...step('Quiz', 0), pointsEarned: undefined, letterGrade: null },
    };
    expect(() => assertNoGradeLeak(empty as unknown as ITodayView, false)).not.toThrow();
  });

  it('Show grades on: the guard stands aside', () => {
    for (const [, view] of cases) {
      expect(() => assertNoGradeLeak(view, true)).not.toThrow();
    }
  });
});

describe('assertNoGradeLeak — the words Scholarmancy writes are still scanned', () => {
  const ownCopyCases: readonly [string, StudioView][] = [
    ['encouragement', { ...TODAY, encouragement: 'You got 91% on Quiz 11/20.' }],
    ['encouragement', { ...WEEK, encouragement: 'Your Math grade is a B+.' }],
    [
      'primaryCtaLabel',
      { ...TODAY, alsoToday: [{ ...step('Quiz', 1), primaryCtaLabel: 'Earn 5 points' }] },
    ],
    ['humanStatus', { ...WEEK, owed: [{ ...weekItem('Quiz', 0), humanStatus: 'Graded 17/20' }] }],
    ['warning', { ...WEEK, owed: [{ ...weekItem('Quiz', 0), warning: 'School shows 0%' }] }],
    ['humanStatus', { ...PACK, humanStatus: 'Graded A-' }],
  ];

  it.each(ownCopyCases)('%s with a grade throws', (label, view) => {
    expect(() => assertNoGradeLeak(view, false)).toThrow(new RegExp(`Grade leak: ${label}`));
  });
});

describe('GRADE_FIELD_KEYS', () => {
  it('names the grade fields of every school and parent type that has one', () => {
    // Typed lists: renaming a field on its type breaks this file until the guard follows.
    const assignment: readonly (keyof ISlcAssignment)[] = [
      'pointsEarned',
      'percentScore',
      'letterGrade',
      'rubricScores',
    ];
    const snapshot: readonly (keyof ISlcGradeSnapshot)[] = [
      'letterGrade',
      'percentGrade',
      'gpa',
      'earnedPoints',
      'classAverage',
    ];
    const category: readonly (keyof ISlcGradeCategory)[] = [
      'earnedPoints',
      'percentScore',
      'letterGrade',
    ];
    const courseGrade: readonly (keyof ICourseGrade)[] = [
      'officialGrade',
      'letterGrade',
      'gradeBreakdown',
      'totalPointsEarned',
    ];
    const parentAssignment: readonly (keyof ICourseGradeAssignment)[] = [
      'pointsEarned',
      'rubricScores',
    ];
    const rubric: readonly (keyof ICourseGradeRubricScore)[] = ['score'];
    const actionItem: readonly (keyof IActionItem)[] = ['pointsEarned'];
    const actionCourse: readonly (keyof IActionItem['course'])[] = ['currentGrade', 'letterGrade'];

    const named = new Set<string>(GRADE_FIELD_KEYS);
    for (const key of [
      ...assignment,
      ...snapshot,
      ...category,
      ...courseGrade,
      ...parentAssignment,
      ...rubric,
      ...actionItem,
      ...actionCourse,
    ]) {
      expect(named.has(key)).toBe(true);
    }
  });
});
