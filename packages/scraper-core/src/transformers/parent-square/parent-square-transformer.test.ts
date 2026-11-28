import { SLC_INGEST_SCHEMA_VERSION_V1 } from '@scholaracle/contracts';
import { validateEnvelope } from '../../validator/validator';
import type {
  IParentSquareFullExtract,
  IParentSquareStudentExtract,
} from '../../extractors/parent-square/parent-square-extractors';
import { postPlacement, transformParentSquareExtract } from './parent-square-transformer';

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
    ...overrides,
  };
}

function extractOf(student: IParentSquareStudentExtract): IParentSquareFullExtract {
  return {
    students: [student],
    districtName: 'Example Independent School District',
    timestamp: '2026-11-28T12:00:00.000Z',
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
});
