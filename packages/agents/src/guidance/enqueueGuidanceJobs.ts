import type { IGuidanceJobData } from '@scholaracle/interfaces';
import {
  scheduleGuidanceSteps,
  toGuidanceJobData,
  type ILadderAssignment,
} from '@scholaracle/studio-core';
import type { MongoQueue } from '../queue/MongoQueue';

/**
 * Queues an assignment's coming reminders. `notBefore` holds any that would run sooner (one
 * after the deadline runs at once) until the sync that queued them has landed and been joined:
 * the workers then hold it further while the account's react is still pending. Reminders
 * further out keep their own time.
 */
export async function enqueueGuidanceJobs(
  queue: MongoQueue,
  assignment: ILadderAssignment,
  now: Date,
  notBefore?: Date
): Promise<readonly string[]> {
  const steps = scheduleGuidanceSteps(now, assignment.dueAt, assignment.timezone);
  const ids: string[] = [];
  for (const step of steps) {
    const data: IGuidanceJobData = toGuidanceJobData(assignment, step.step);
    const scheduledFor =
      notBefore !== undefined && step.scheduledFor.getTime() < notBefore.getTime()
        ? notBefore
        : step.scheduledFor;
    const id = await queue.add('guidance', step.step, { ...data }, { scheduledFor });
    ids.push(id);
  }
  return ids;
}
