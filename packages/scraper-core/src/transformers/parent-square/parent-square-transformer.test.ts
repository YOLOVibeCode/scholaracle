import { SLC_INGEST_SCHEMA_VERSION_V1 } from '@scholaracle/contracts';
import { validateEnvelope } from '../../validator/validator';
import type {
  IParentSquareFullExtract,
  IParentSquareStudentExtract,
} from '../../extractors/parent-square/parent-square-extractors';
import {
  PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID,
  placeParentSquareThread,
  postPlacement,
  transformParentSquareExtract,
} from './parent-square-transformer';

const ctx = {
  provider: 'parent-square',
  adapterId: 'parent-square',
  studentExternalId: '10001',
  institutionExternalId: 'www.parentsquare.com',
};

function kai(overrides: Partial<IParentSquareStudentExtract> = {}): IParentSquareStudentExtract {
  return {
    name: 'Kai Example',
    districtStudentId: '10001',
    studentPsId: 'ps-kai',
    studentUserId: 'user-kai',
    schoolId: '10',
    schoolName: 'North Example Middle School',
    grade: '8th Grade',
    sections: [
      {
        title: '(2)-Band 8 - Reed',
        period: '2',
        course: 'Band 8',
        teachers: [{ name: 'Ms. Reed', userId: 'u-reed' }],
      },
    ],
    posts: [],
    notices: [],
    events: [],
    threads: [],
    ...overrides,
  };
}

function extractOf(student: IParentSquareStudentExtract): IParentSquareFullExtract {
  return {
    students: [student],
    districtName: 'Example Independent School District',
    timestamp: '2026-11-28T12:00:00.000Z',
    parentUserId: 'user-parent',
    householdThreads: [],
  };
}

describe('ParentSquare transform keys by district student ID', () => {
  it('keys messages and events with the district id Aeries also uses', () => {
    const ops = transformParentSquareExtract(
      extractOf(
        kai({
          posts: [
            {
              id: 'post-school',
              subject: 'Picture day',
              authorName: 'Office',
              authorUserId: 'u-office',
              publishedAtUtc: '2026-11-20T15:00:00.000Z',
              audiences: ['North Example Middle School'],
              bodyText: 'Wear your shirt.',
              eventLabel: '',
              eventTime: '',
              attachments: [{ id: 'att-1', name: 'picture-day.pdf' }],
            },
          ],
          notices: [
            {
              id: 'n1',
              title: 'Grade notice',
              whenText: 'Friday, Nov 20 at 2:38 PM',
              regarding: 'Kai Example',
              kind: 'notice',
              body: 'Your student, Kai Example grade has fallen below 70 for class period 2',
            },
          ],
          events: [
            {
              uid: 'cal-1',
              title: 'Early release',
              start: '20261125T140000Z',
              end: '20261125T160000Z',
              origin: 'school',
            },
          ],
        })
      ),
      ctx
    );
    const keys = ops.map((o) => o.key.studentExternalId);
    expect(new Set(keys)).toEqual(new Set(['10001']));
    expect(
      ops.some((o) => o.entity === 'message' && o.key.externalId === 'ps-post-post-school')
    ).toBe(true);
    expect(ops.some((o) => o.entity === 'message' && o.key.externalId === 'ps-notice-n1')).toBe(
      true
    );
    expect(ops.some((o) => o.entity === 'eventSeries' && o.key.externalId === 'ps-cal-cal-1')).toBe(
      true
    );
  });

  it('places a class post on the matching period and teacher', () => {
    const post = {
      id: 'post-class',
      subject: 'Concert next week',
      authorName: 'Ms. Reed',
      authorUserId: 'u-reed',
      publishedAtUtc: '2026-11-18T12:00:00.000Z',
      audiences: ['(2)-Band 8 - Reed'],
      bodyText: 'Bring your instrument.',
      eventLabel: 'Nov 30',
      eventTime: '6:00 PM',
      attachments: [],
    };
    const student = kai({ posts: [post] });
    expect(postPlacement(post, student, 'Example Independent School District')?.rule).toBe(
      'class section'
    );
    const ops = transformParentSquareExtract(extractOf(student), ctx);
    const msg = ops.find((o) => o.key.externalId === 'ps-post-post-class');
    expect(msg?.key.courseExternalId).toMatch(/^ps-p2-/);
    expect(
      ops.some((o) => o.entity === 'eventSeries' && o.key.externalId === 'ps-post-event-post-class')
    ).toBe(true);
  });

  it('does not keep Jules notices on Kai', () => {
    const ops = transformParentSquareExtract(
      extractOf(
        kai({
          notices: [
            {
              id: 'jules-n',
              title: 'Grade notice',
              whenText: 'Monday, Nov 16',
              regarding: 'Jules Example',
              kind: 'notice',
              body: 'Assignment Quiz is currently receiving a mark of 50, in Period 1 - Algebra.',
            },
          ],
        })
      ),
      ctx
    );
    expect(ops.some((o) => o.key.externalId === 'ps-notice-jules-n')).toBe(false);
  });

  it('builds a valid envelope', () => {
    const ops = transformParentSquareExtract(
      extractOf(
        kai({
          posts: [
            {
              id: '1',
              subject: 'Hello',
              authorName: 'Office',
              authorUserId: '1',
              publishedAtUtc: '2026-11-01T00:00:00.000Z',
              audiences: ['Example Independent School District'],
              bodyText: 'Welcome.',
              eventLabel: '',
              eventTime: '',
              attachments: [],
            },
          ],
        })
      ),
      ctx
    );
    const report = validateEnvelope({
      schemaVersion: SLC_INGEST_SCHEMA_VERSION_V1,
      run: {
        runId: 'harness-ps-1',
        startedAt: '2026-11-28T12:00:00.000Z',
        endedAt: '2026-11-28T12:00:00.000Z',
        provider: ctx.provider,
        adapterId: ctx.adapterId,
        adapterVersion: '0.1.0',
        mode: 'delta',
        timezone: 'UTC',
      },
      source: {
        sourceId: 'src-ps',
        displayName: 'ParentSquare',
        portalBaseUrl: 'https://www.parentsquare.com',
      },
      ops,
    });
    expect(report.passed).toBe(true);
    expect(report.errorCount).toBe(0);
  });

  it('keeps files on a school post', () => {
    const ops = transformParentSquareExtract(
      extractOf(
        kai({
          posts: [
            {
              id: 'post-file',
              subject: 'Handbook',
              authorName: 'Office',
              authorUserId: 'u-office',
              publishedAtUtc: '2026-11-01T00:00:00.000Z',
              audiences: ['North Example Middle School'],
              bodyText: 'Attached.',
              eventLabel: '',
              eventTime: '',
              attachments: [{ id: '9', name: 'handbook.pdf' }],
            },
          ],
        })
      ),
      ctx
    );
    const msg = ops.find((o) => o.key.externalId === 'ps-post-post-file');
    expect(msg?.record?.['attachments']).toEqual([
      { name: 'handbook.pdf', url: '/attachment/9', type: 'file' },
    ]);
  });

  it('places a staff thread on the child whose teacher is in it', () => {
    const thread = {
      id: 't-class',
      schoolId: '10',
      title: 'Band concert',
      view: 'parent' as const,
      isPrivate: true,
      staffUserIds: ['u-reed'],
      staffRoleLabels: ['Band Teacher'],
      linkedStudentPsIds: [],
      messages: [
        {
          id: 'm1',
          authorId: 'u-reed',
          authorName: 'Ms. Reed',
          authorIsStudent: false,
          isCurrentUser: false,
          body: 'Please bring instruments.',
          sentAt: '2026-11-18T12:00:00.000Z',
          attachments: [],
        },
      ],
    };
    expect(placeParentSquareThread(thread, [kai()])).toEqual({ studentPsId: 'ps-kai' });
    const ops = transformParentSquareExtract(extractOf(kai({ threads: [thread] })), ctx);
    expect(ops.some((o) => o.key.externalId === 'ps-thread-t-class')).toBe(true);
    expect(ops.find((o) => o.key.externalId === 'ps-thread-t-class')?.key.studentExternalId).toBe(
      '10001'
    );
  });

  it('keeps an unmatched staff thread on the household, not on Jules', () => {
    const thread = {
      id: 't-office',
      schoolId: '10',
      title: 'Office hours',
      view: 'parent' as const,
      isPrivate: true,
      staffUserIds: ['u-office'],
      staffRoleLabels: ['Counselor'],
      linkedStudentPsIds: [],
      messages: [
        {
          id: 'm1',
          authorId: 'u-parent',
          authorName: 'Parent',
          authorIsStudent: false,
          isCurrentUser: true,
          body: 'When is the meeting?',
          sentAt: '2026-11-18T12:00:00.000Z',
          attachments: [],
        },
      ],
    };
    const jules = kai({
      name: 'Jules Example',
      districtStudentId: '10002',
      studentPsId: 'ps-jules',
      sections: [],
    });
    expect(placeParentSquareThread(thread, [kai(), jules])).toEqual({ household: true });
    const ops = transformParentSquareExtract(
      { ...extractOf(kai()), householdThreads: [thread] },
      ctx
    );
    const household = ops.find((o) => o.key.externalId === 'ps-thread-t-office');
    expect(household?.key.studentExternalId).toBe(PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID);
  });

  it("keeps the child's own staff thread on that child", () => {
    const thread = {
      id: 't-child',
      schoolId: '10',
      title: 'From Kai',
      view: 'child' as const,
      isPrivate: false,
      staffUserIds: ['u-reed'],
      staffRoleLabels: ['Band Teacher'],
      linkedStudentPsIds: ['ps-kai'],
      messages: [
        {
          id: 'm1',
          authorId: 'user-kai',
          authorName: 'Kai Example',
          authorIsStudent: true,
          isCurrentUser: true,
          body: 'I will be there.',
          sentAt: '2026-11-18T12:00:00.000Z',
          attachments: [],
        },
      ],
    };
    const ops = transformParentSquareExtract(extractOf(kai({ threads: [thread] })), ctx);
    expect(ops.find((o) => o.key.externalId === 'ps-thread-t-child')?.key.studentExternalId).toBe(
      '10001'
    );
  });
});
