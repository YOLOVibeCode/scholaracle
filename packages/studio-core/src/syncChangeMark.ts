import type { ISyncChangeMark } from '@scholaracle/contracts';

/** The latest-sync mark of a task, to spread into a view item (nothing when it has none). */
export function carrySyncChangeMark(task: ISyncChangeMark): ISyncChangeMark {
  if (task.changedSinceLastSync === undefined) return {};
  return {
    changedSinceLastSync: task.changedSinceLastSync,
    ...(task.changedSinceLastSync && task.changeKind !== undefined
      ? { changeKind: task.changeKind }
      : {}),
  };
}
