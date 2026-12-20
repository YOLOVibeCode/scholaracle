import { MongoClient, type Db } from 'mongodb';
import {
  assignmentChange,
  gradeSnapshotChange,
  latestCommittedRunIds,
  syncChangeFields,
  syncChangeMarkOf,
} from './syncChanges';

describe('assignmentChange', () => {
  const base = { title: 'Worksheet 4', dueAt: '2026-12-04', status: 'assigned' };

  it('is new when there was no row', () => {
    expect(assignmentChange(undefined, base)).toEqual({ kind: 'new' });
  });

  it('is nothing when a re-observation changes nothing a parent cares about', () => {
    expect(assignmentChange(base, { ...base })).toBeNull();
    // Title wording and empty vs absent fields are not changes.
    expect(assignmentChange(base, { ...base, title: 'Worksheet #4', letterGrade: '' })).toBeNull();
  });

  it('names what changed: missing, resolved, grade, status, due', () => {
    expect(assignmentChange(base, { ...base, status: 'missing' })).toEqual({ kind: 'missing' });
    expect(assignmentChange(base, { ...base, isMissing: true })).toEqual({ kind: 'missing' });
    expect(
      assignmentChange({ ...base, status: 'missing' }, { ...base, status: 'submitted' })
    ).toEqual({ kind: 'resolved' });
    expect(
      assignmentChange(
        { ...base, status: 'submitted' },
        { ...base, status: 'graded', pointsEarned: 9, pointsPossible: 10 }
      )
    ).toEqual({ kind: 'grade' });
    expect(assignmentChange({ ...base, pointsEarned: 8 }, { ...base, pointsEarned: 9 })).toEqual({
      kind: 'grade',
    });
    expect(assignmentChange(base, { ...base, status: 'submitted' })).toEqual({ kind: 'status' });
    expect(assignmentChange(base, { ...base, dueAt: '2026-12-05' })).toEqual({ kind: 'due' });
  });

  it('puts missing ahead of a score that changed with it', () => {
    expect(
      assignmentChange(
        { ...base, pointsEarned: 5 },
        { ...base, status: 'missing', pointsEarned: 0 }
      )
    ).toEqual({ kind: 'missing' });
  });
});

describe('gradeSnapshotChange', () => {
  it('does not call the next grading period starting a grade move', () => {
    expect(
      gradeSnapshotChange(
        { percentGrade: 65, termName: '2ND' },
        { percentGrade: 100, termName: '3RD' }
      )
    ).toBeNull();
    expect(
      gradeSnapshotChange(
        { percentGrade: 65, termName: '2ND' },
        { percentGrade: 60, termName: '2ND' }
      )
    ).toEqual({ kind: 'grade', direction: 'down' });
  });

  it('reports a new course grade, and which way a grade moved', () => {
    expect(gradeSnapshotChange(undefined, { percentGrade: 91 })).toEqual({ kind: 'new' });
    expect(gradeSnapshotChange({ percentGrade: 88.4 }, { percentGrade: 91 })).toEqual({
      kind: 'grade',
      direction: 'up',
    });
    expect(gradeSnapshotChange({ percentGrade: 91 }, { percentGrade: 79.5 })).toEqual({
      kind: 'grade',
      direction: 'down',
    });
    expect(gradeSnapshotChange({ letterGrade: 'B+' }, { letterGrade: 'A-' })).toEqual({
      kind: 'grade',
      direction: 'up',
    });
  });

  it('is nothing when the grade did not move (a new as-of date alone is not a change)', () => {
    expect(
      gradeSnapshotChange(
        { percentGrade: 91, letterGrade: 'A-', asOfDate: '2026-12-01' },
        { percentGrade: 91, letterGrade: 'A-', asOfDate: '2026-12-02' }
      )
    ).toBeNull();
  });
});

describe('syncChangeMarkOf + latestCommittedRunIds (real Mongo)', () => {
  let client: MongoClient;
  let db: Db;
  const userId = '64b000000000000000000001';

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    db = client.db('scholaracle_test_sync_changes');
  });

  afterAll(async () => {
    await db.dropDatabase();
    await client.close();
  });

  it("marks a row only while its change came from its source's latest committed run", async () => {
    const at = (h: number): Date => new Date(Date.UTC(2026, 11, 1, h));
    await db.collection('slc_runs').insertMany([
      { userId, sourceId: 'aeries', runId: 'a1', status: 'committed', committedAt: at(1) },
      { userId, sourceId: 'aeries', runId: 'a2', status: 'committed', committedAt: at(2) },
      // Still uploading: not the latest committed sync yet.
      { userId, sourceId: 'aeries', runId: 'a3', status: 'uploaded' },
      { userId, sourceId: 'canvas', runId: 'c1', status: 'committed', committedAt: at(1) },
      {
        userId: 'someone-else',
        sourceId: 'x',
        runId: 'x1',
        status: 'committed',
        committedAt: at(3),
      },
    ]);
    const latest = await latestCommittedRunIds(db, userId);
    expect([...latest].sort()).toEqual(['a2', 'c1']);

    const changed = syncChangeFields({ kind: 'grade', direction: 'up' }, 'a2', at(2));
    expect(syncChangeMarkOf(changed, latest)).toEqual({
      changedSinceLastSync: true,
      changeKind: 'grade',
      changeDirection: 'up',
    });
    // Changed by an earlier sync of the same source: the mark is gone.
    expect(syncChangeMarkOf(syncChangeFields({ kind: 'new' }, 'a1', at(1)), latest)).toEqual({
      changedSinceLastSync: false,
    });
    // Changed by a sync that has not committed yet: not shown until it does.
    expect(syncChangeMarkOf(syncChangeFields({ kind: 'new' }, 'a3', at(3)), latest)).toEqual({
      changedSinceLastSync: false,
    });
    expect(syncChangeMarkOf({}, latest)).toEqual({ changedSinceLastSync: false });
    expect(syncChangeMarkOf(undefined, latest)).toEqual({ changedSinceLastSync: false });
  });
});
