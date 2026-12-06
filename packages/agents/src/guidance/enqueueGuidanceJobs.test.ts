import { enqueueGuidanceJobs } from './enqueueGuidanceJobs';
import type { ILadderAssignment } from '@scholaracle/studio-core';
import type { MongoQueue } from '../queue/MongoQueue';

describe('enqueueGuidanceJobs', () => {
  it('adds future ladder steps onto MongoQueue with scheduledFor', async () => {
    const add = jest.fn().mockResolvedValue('job-id');
    const queue = { add } as unknown as MongoQueue;
    const due = new Date('2026-08-27T16:00:00.000Z');
    const assignment: ILadderAssignment = {
      studentId: 'emma-id',
      assignmentExternalId: 'demo-emma-ap-bio-a5',
      title: 'Cell Division',
      dueAt: due,
      timezone: 'America/New_York',
    };
    const now = new Date(due.getTime() - 80 * 60 * 60 * 1000);
    const ids = await enqueueGuidanceJobs(queue, assignment, now);
    expect(ids).toHaveLength(4);
    expect(add).toHaveBeenCalledTimes(4);
    expect(add.mock.calls[0]?.[0]).toBe('guidance');
    expect(add.mock.calls[0]?.[3]).toEqual(
      expect.objectContaining({ scheduledFor: expect.any(Date) })
    );
  });

  it('holds a reminder that would run now until the sync can be joined; later ones keep their time', async () => {
    const add = jest.fn().mockResolvedValue('job-id');
    const queue = { add } as unknown as MongoQueue;
    const due = new Date('2026-08-27T16:00:00.000Z');
    const assignment: ILadderAssignment = {
      studentId: 'kid-id',
      assignmentExternalId: 'lab-2',
      title: 'Lab sheet',
      dueAt: due,
      timezone: 'America/New_York',
    };
    // 13 hours after the deadline: the 12-hours-after reminder is due now, the 72 h one later.
    const now = new Date(due.getTime() + 13 * 60 * 60 * 1000);
    const notBefore = new Date(now.getTime() + 5 * 60_000);
    await enqueueGuidanceJobs(queue, assignment, now, notBefore);
    const scheduled = add.mock.calls.map((call) => [
      call[1] as string,
      (call[3] as { scheduledFor: Date }).scheduledFor,
    ]);
    expect(scheduled).toEqual([
      ['t12h', notBefore],
      ['t72h', new Date(due.getTime() + 72 * 60 * 60 * 1000)],
    ]);
  });
});
