import { MongoClient, type Db } from 'mongodb';
import {
  collapseSkywardMissingRows,
  hiddenSkywardRowKeys,
  hiddenSkywardRowKeysForUser,
  isPastTermSkywardWork,
  slcAssignmentRowKey,
} from './skywardMissingRows';

const LATEST = new Date('2026-11-20T15:00:00.000Z');
const EARLIER = new Date('2026-11-13T15:00:00.000Z');

interface IRowInput {
  readonly externalId: string;
  readonly title: string;
  readonly status: string;
  readonly dueAt?: string;
  readonly observedAt?: Date | string;
  readonly courseExternalId?: string;
  readonly studentExternalId?: string;
}

function row(input: IRowInput): Record<string, unknown> {
  return {
    userId: 'owner-1',
    provider: 'skyward',
    adapterId: 'com.skyward.grade',
    studentExternalId: input.studentExternalId ?? 'stu-casey',
    courseExternalId: input.courseExternalId ?? 'skyward-course-ALG',
    externalId: input.externalId,
    observedAt: input.observedAt ?? LATEST,
    deletedAt: null,
    record: {
      title: input.title,
      status: input.status,
      ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
    },
  };
}

const listRow = (over: Partial<IRowInput> = {}): Record<string, unknown> =>
  row({
    externalId: 'skyward-missing-unit-4-quiz-3-2026-11-10',
    title: 'Unit 4 Quiz',
    status: 'missing',
    dueAt: '2026-11-10',
    ...over,
  });

const gradebookRow = (over: Partial<IRowInput> = {}): Record<string, unknown> =>
  row({
    externalId: 'skyward-assign-3-unit-4-quiz-2026-11-10',
    title: 'Unit 4 Quiz',
    status: 'missing',
    dueAt: '2026-11-10',
    ...over,
  });

const ids = (rows: readonly Record<string, unknown>[]): string[] =>
  rows.map((r) => r['externalId'] as string);

describe('collapseSkywardMissingRows', () => {
  it('keeps one row when the missing list and the gradebook both flag the same work', () => {
    const rows = [listRow(), gradebookRow()];
    expect(ids(collapseSkywardMissingRows(rows))).toEqual([
      'skyward-assign-3-unit-4-quiz-2026-11-10',
    ]);
  });

  it('lets the gradebook settle the status: graded work is not missing', () => {
    const rows = [listRow(), gradebookRow({ status: 'graded' })];
    const kept = collapseSkywardMissingRows(rows);
    expect(ids(kept)).toEqual(['skyward-assign-3-unit-4-quiz-2026-11-10']);
    expect((kept[0]!['record'] as Record<string, unknown>)['status']).toBe('graded');
  });

  it('keeps the missing-list row when the gradebook has no status for the work yet', () => {
    const rows = [listRow(), gradebookRow({ status: 'unknown' })];
    expect(ids(collapseSkywardMissingRows(rows))).toEqual([
      'skyward-missing-unit-4-quiz-3-2026-11-10',
    ]);
  });

  it('trusts the current missing list over a gradebook row the last sync did not read', () => {
    const rows = [listRow(), gradebookRow({ status: 'graded', observedAt: EARLIER })];
    expect(ids(collapseSkywardMissingRows(rows))).toEqual([
      'skyward-missing-unit-4-quiz-3-2026-11-10',
    ]);
  });

  it('matches titles that differ only in case, spacing and punctuation', () => {
    const rows = [listRow({ title: 'Unit 4  Quiz' }), gradebookRow({ title: 'UNIT 4 - QUIZ' })];
    expect(collapseSkywardMissingRows(rows)).toHaveLength(1);
  });

  it('matches a date-only due date to the same day written as a timestamp', () => {
    const rows = [listRow(), gradebookRow({ dueAt: '2026-11-10T00:00:00.000Z' })];
    expect(collapseSkywardMissingRows(rows)).toHaveLength(1);
  });

  it('keeps both rows when the course, due day or student differs', () => {
    expect(
      collapseSkywardMissingRows([listRow(), gradebookRow({ courseExternalId: 'other' })])
    ).toHaveLength(2);
    expect(
      collapseSkywardMissingRows([listRow(), gradebookRow({ dueAt: '2026-11-11' })])
    ).toHaveLength(2);
    expect(
      collapseSkywardMissingRows([listRow(), gradebookRow({ studentExternalId: 'stu-other' })])
    ).toHaveLength(2);
  });

  it('hides a missing-list row the latest sync no longer lists (the work was turned in)', () => {
    const rows = [
      listRow({ observedAt: EARLIER }),
      gradebookRow({ status: 'graded' }),
      listRow({
        externalId: 'skyward-missing-essay-2-2026-11-12',
        title: 'Essay',
        dueAt: '2026-11-12',
      }),
    ];
    expect(ids(collapseSkywardMissingRows(rows))).toEqual([
      'skyward-assign-3-unit-4-quiz-2026-11-10',
      'skyward-missing-essay-2-2026-11-12',
    ]);
  });

  it('judges staleness per student: one child syncing later does not age the other', () => {
    const rows = [
      listRow({ observedAt: EARLIER }),
      gradebookRow({
        externalId: 'skyward-assign-1-lab-2026-11-18',
        title: 'Lab',
        status: 'graded',
        studentExternalId: 'stu-sibling',
      }),
    ];
    expect(collapseSkywardMissingRows(rows)).toHaveLength(2);
  });

  it('keeps a lone missing-list row from the latest sync', () => {
    expect(collapseSkywardMissingRows([listRow()])).toHaveLength(1);
  });

  it('reads string timestamps written by older rows', () => {
    const rows = [
      listRow({ observedAt: EARLIER.toISOString() }),
      gradebookRow({ status: 'graded', observedAt: LATEST.toISOString() }),
    ];
    expect(ids(collapseSkywardMissingRows(rows))).toEqual([
      'skyward-assign-3-unit-4-quiz-2026-11-10',
    ]);
  });

  it('passes rows from other providers through untouched', () => {
    const canvas = {
      ...row({ externalId: 'canvas-123', title: 'Unit 4 Quiz', status: 'missing' }),
      provider: 'canvas',
      observedAt: EARLIER,
    };
    const rows = [canvas, listRow(), gradebookRow()];
    expect(ids(collapseSkywardMissingRows(rows))).toEqual([
      'canvas-123',
      'skyward-assign-3-unit-4-quiz-2026-11-10',
    ]);
  });
});

describe('hiddenSkywardRowKeys', () => {
  it('returns keys that match the same rows read separately', () => {
    const list = listRow();
    const hidden = hiddenSkywardRowKeys([list, gradebookRow()]);
    expect(hidden.has(slcAssignmentRowKey({ ...list, record: {} }))).toBe(true);
    expect(hidden.size).toBe(1);
  });
});

describe('hiddenSkywardRowKeysForUser', () => {
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_skyward_missing');
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  it("reads one owner's live Skyward rows and hides the doubled one", async () => {
    const coll = database.collection('slc_assignments');
    await coll.insertMany([
      listRow(),
      gradebookRow(),
      { ...listRow({ externalId: 'skyward-missing-deleted' }), deletedAt: new Date() },
      { ...listRow(), userId: 'someone-else' },
    ]);
    const hidden = await hiddenSkywardRowKeysForUser(database, 'owner-1');
    expect([...hidden]).toEqual([slcAssignmentRowKey(listRow())]);
  });
});

describe('isPastTermSkywardWork', () => {
  it('retires Skyward work due before the semester started', () => {
    expect(isPastTermSkywardWork('skyward-missing-x', '2026-07-30', '2026-08-01')).toBe(true);
    expect(isPastTermSkywardWork('skyward-assign-x', '2026-07-30T12:00:00Z', '2026-08-01')).toBe(
      true
    );
  });

  it('keeps work from this semester, undated work and other providers', () => {
    expect(isPastTermSkywardWork('skyward-missing-x', '2026-08-01', '2026-08-01')).toBe(false);
    expect(isPastTermSkywardWork('skyward-missing-x', undefined, '2026-08-01')).toBe(false);
    expect(isPastTermSkywardWork('canvas-1', '2026-07-30', '2026-08-01')).toBe(false);
  });
});
