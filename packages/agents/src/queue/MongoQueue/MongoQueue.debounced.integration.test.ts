import { MongoClient, type Db } from 'mongodb';
import { MongoQueue } from './MongoQueue';

const MIN = 60_000;
const QUIET = 5 * MIN;
const CAP = 30 * MIN;
const T0 = new Date('2026-12-01T14:45:00.000Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * MIN);

/**
 * Debounced jobs against a real database: one job per key, put back while calls keep
 * coming, capped, and never two runs of one key at once (two queue instances = two workers).
 */
describe('MongoQueue debounced jobs (real Mongo)', () => {
  let client: MongoClient;
  let db: Db;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    db = client.db('scholaracle_test_queue_debounced');
  });

  afterAll(async () => {
    await db.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await db.collection('jobs').deleteMany({});
  });

  function debounce(
    queue: MongoQueue,
    item: unknown,
    now: Date,
    key = 'react:acct-1'
  ): ReturnType<MongoQueue['addDebounced']> {
    return queue.addDebounced({
      type: 'ingest_react',
      name: 'react-after-sync',
      key,
      data: { userId: key },
      item,
      quietMs: QUIET,
      maxWaitMs: CAP,
      now,
    });
  }

  it('keeps one job per key and pushes it back while calls keep coming', async () => {
    const queue = new MongoQueue(db);
    const first = await debounce(queue, 'run-a', at(0));
    expect(first.scheduledFor).toEqual(at(5));
    const second = await debounce(queue, 'run-b', at(2));
    expect(second.jobId).toBe(first.jobId);
    expect(second.scheduledFor).toEqual(at(7));

    const jobs = await db.collection('jobs').find({ dedupeKey: 'react:acct-1' }).toArray();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.['batch']).toEqual(['run-a', 'run-b']);
    expect(await queue.getNextJob({ type: 'ingest_react', now: at(6) })).toBeNull();
    const claimed = await queue.getNextJob({ type: 'ingest_react', now: at(7) });
    expect(claimed?.batch).toEqual(['run-a', 'run-b']);
  });

  it('never waits longer than the cap after the first call', async () => {
    const queue = new MongoQueue(db);
    await debounce(queue, 'run-0', at(0));
    let last = await debounce(queue, 'run-1', at(4));
    for (let minute = 8; minute <= 32; minute += 4) {
      last = await debounce(queue, `run-${minute}`, at(minute));
    }
    // Calls every 4 minutes would put it off for ever; the cap is 30 minutes after the first.
    expect(last.scheduledFor).toEqual(at(30));
  });

  it('two instances queueing the same key at once make one job', async () => {
    const a = new MongoQueue(db);
    const b = new MongoQueue(db);
    await Promise.all([
      debounce(a, 'run-a', at(0)),
      debounce(b, 'run-b', at(0)),
      debounce(a, 'run-c', at(0)),
      debounce(b, 'run-d', at(0)),
    ]);
    const jobs = await db.collection('jobs').find({ dedupeKey: 'react:acct-1' }).toArray();
    expect(jobs).toHaveLength(1);
    expect([...(jobs[0]?.['batch'] as string[])].sort()).toEqual([
      'run-a',
      'run-b',
      'run-c',
      'run-d',
    ]);
  });

  it('a call while the job runs waits for one more run after it, never a parallel one', async () => {
    const a = new MongoQueue(db);
    const b = new MongoQueue(db);
    await debounce(a, 'run-a', at(0));
    const running = await a.getNextJob({ type: 'ingest_react', now: at(5) });
    expect(running?.batch).toEqual(['run-a']);

    const midRun = await debounce(b, 'run-b', at(6));
    expect(midRun.isQueuedBehindRun).toBe(true);
    // The other worker finds nothing to start: the key's one job is running.
    expect(await b.getNextJob({ type: 'ingest_react', now: at(60) })).toBeNull();

    expect(await a.completeDebounced(running!._id.toString(), at(8))).toBe(true);
    const again = await db.collection('jobs').findOne({ dedupeKey: 'react:acct-1' });
    expect(again?.['status']).toBe('pending');
    expect(again?.['batch']).toEqual(['run-b']);
    expect(again?.['scheduledFor']).toEqual(at(11));
    const second = await b.getNextJob({ type: 'ingest_react', now: at(11) });
    expect(second?.batch).toEqual(['run-b']);
    expect(await b.completeDebounced(second!._id.toString(), at(12))).toBe(true);
    const done = await db.collection('jobs').findOne({ dedupeKey: 'react:acct-1' });
    expect(done?.['status']).toBe('completed');
    expect(done?.['batch']).toEqual([]);
  });

  it('a call after the job finished starts a new batch on the same document', async () => {
    const queue = new MongoQueue(db);
    const first = await debounce(queue, 'run-a', at(0));
    const job = await queue.getNextJob({ type: 'ingest_react', now: at(5) });
    await queue.completeDebounced(job!._id.toString(), at(6));
    await queue.setJobData(job!._id.toString(), { note: 'kept' });

    const next = await debounce(queue, 'run-b', at(40));
    expect(next.jobId).toBe(first.jobId);
    expect(next.scheduledFor).toEqual(at(45));
    expect(next.data).toEqual({ userId: 'react:acct-1', note: 'kept' });
    const doc = await db.collection('jobs').findOne({ dedupeKey: 'react:acct-1' });
    expect(doc?.['batch']).toEqual(['run-b']);
    expect(doc?.['completedAt']).toBeUndefined();
    expect(doc?.['firstQueuedAt']).toEqual(at(40));
  });

  it('a job that failed for good keeps its items for the next call', async () => {
    const queue = new MongoQueue(db);
    await queue.addDebounced({
      type: 'ingest_react',
      name: 'react-after-sync',
      key: 'react:acct-1',
      data: {},
      item: 'first-sync',
      quietMs: QUIET,
      maxWaitMs: CAP,
      maxAttempts: 1,
      now: at(0),
    });
    const job = await queue.getNextJob({ type: 'ingest_react', now: at(5) });
    expect(await queue.failDebounced(job!._id.toString(), new Error('boom'), at(6))).toBe(true);
    expect((await db.collection('jobs').findOne({ _id: job!._id }))?.['status']).toBe('failed');

    await debounce(queue, 'later-sync', at(20));
    const doc = await db.collection('jobs').findOne({ dedupeKey: 'react:acct-1' });
    expect(doc?.['status']).toBe('pending');
    expect(doc?.['batch']).toEqual(['first-sync', 'later-sync']);
    expect(doc?.['attempts']).toBe(0);
  });

  it('a stalled run is taken back, and the old holder can no longer finish it', async () => {
    const a = new MongoQueue(db);
    const b = new MongoQueue(db);
    await debounce(a, 'run-a', at(0));
    const job = await a.getNextJob({ type: 'ingest_react', now: at(5) });
    // `a` died. Its lock is older than the stalled limit, so the job is put back.
    const reset = await b.resetStalledJobs({
      type: 'ingest_react',
      olderThanMs: 5 * MIN,
      now: at(11),
    });
    expect(reset).toBe(1);
    const retaken = await b.getNextJob({ type: 'ingest_react', now: at(11) });
    expect(retaken?._id.toString()).toBe(job!._id.toString());
    expect(await a.completeDebounced(job!._id.toString(), at(12))).toBe(false);
    expect(await a.touch(job!._id.toString(), at(12))).toBe(false);
    expect(await b.touch(job!._id.toString(), at(12))).toBe(true);
    expect(await b.completeDebounced(job!._id.toString(), at(13))).toBe(true);
  });

  it('resetStalledJobs with a type leaves other job types alone', async () => {
    const queue = new MongoQueue(db);
    const old = new Date(Date.now() - 60 * MIN);
    await db.collection('jobs').insertMany([
      { type: 'notify', status: 'processing', lockedAt: old, attempts: 0 },
      { type: 'ingest_react', status: 'processing', lockedAt: old, attempts: 0 },
    ]);
    expect(await queue.resetStalledJobs({ type: 'ingest_react' })).toBe(1);
    expect((await db.collection('jobs').findOne({ type: 'notify' }))?.['status']).toBe(
      'processing'
    );
  });
});
