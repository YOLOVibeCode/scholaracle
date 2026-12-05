import { scheduleGuidanceJobsFromOps } from './scheduleFromIngest';
import type { MongoQueue } from '@scholaracle/agents';
import type { ISlcDeltaOp } from '@scholaracle/contracts';
import { ObjectId } from 'mongodb';

describe('scheduleGuidanceJobsFromOps', () => {
  it('enqueues ladder jobs for assignment upserts with dueAt', async () => {
    const add = jest.fn().mockResolvedValue('job-id');
    const studentOid = new ObjectId();
    const findOne = jest.fn().mockResolvedValue({ _id: studentOid, studentId: 'demo-emma' });
    const database = {
      collection: jest.fn().mockReturnValue({ findOne }),
    } as unknown as import('mongodb').Db;
    const ops: ISlcDeltaOp[] = [
      {
        op: 'upsert',
        entity: 'assignment',
        observedAt: new Date().toISOString(),
        key: {
          provider: 'demo',
          adapterId: 'com.scholaracle.demo',
          externalId: 'demo-emma-ap-bio-a5',
          studentExternalId: 'demo-emma',
        },
        record: {
          title: 'Cell Division',
          dueAt: new Date(Date.now() + 80 * 60 * 60 * 1000).toISOString(),
          status: 'missing',
        },
      } as ISlcDeltaOp,
    ];
    await scheduleGuidanceJobsFromOps({
      queue: { add } as unknown as MongoQueue,
      database,
      userId: new ObjectId().toString(),
      timezone: 'America/New_York',
      ops,
      now: new Date(),
    });
    expect(add).toHaveBeenCalled();
    expect(add.mock.calls[0]?.[0]).toBe('guidance');
  });

  it('queues a Skyward date with no time as due at 11:59 pm that day in the family zone', async () => {
    const add = jest.fn().mockResolvedValue('job-id');
    const findOne = jest.fn().mockResolvedValue({ _id: new ObjectId(), studentId: 'kid-1' });
    const database = {
      collection: jest.fn().mockReturnValue({ findOne }),
    } as unknown as import('mongodb').Db;
    const ops: ISlcDeltaOp[] = [
      {
        op: 'upsert',
        entity: 'assignment',
        observedAt: '2026-11-30T18:00:00.000Z',
        key: {
          provider: 'skyward',
          adapterId: 'skyward',
          externalId: 'skyward-assign-3-lab-sheet-2026-12-04',
          studentExternalId: 'kid-1',
        },
        record: { title: 'Lab sheet', dueAt: '2026-12-04', status: 'not_started' },
      } as ISlcDeltaOp,
    ];
    await scheduleGuidanceJobsFromOps({
      queue: { add } as unknown as MongoQueue,
      database,
      userId: new ObjectId().toString(),
      timezone: 'America/Chicago',
      ops,
      // Monday 30 November 2026, noon in Chicago.
      now: new Date('2026-11-30T18:00:00.000Z'),
    });

    const queued = add.mock.calls.map((call) => ({
      step: call[1] as string,
      dueAt: (call[2] as { dueAt: string }).dueAt,
      at: (call[3] as { scheduledFor: Date }).scheduledFor.toISOString(),
    }));
    // Friday 11:59 pm CST, not midnight UTC (Thursday 6 pm).
    expect(queued.every((job) => job.dueAt === '2026-12-05T05:59:00.000Z')).toBe(true);
    expect(queued.slice(0, 2)).toEqual([
      { step: 't48h', dueAt: '2026-12-05T05:59:00.000Z', at: '2026-12-02T22:00:00.000Z' },
      { step: 't18h', dueAt: '2026-12-05T05:59:00.000Z', at: '2026-12-04T22:00:00.000Z' },
    ]);
  });

  it('no-ops without a queue', async () => {
    await scheduleGuidanceJobsFromOps({
      database: { collection: jest.fn() } as unknown as import('mongodb').Db,
      userId: 'u',
      timezone: 'America/New_York',
      ops: [],
    });
  });
});
