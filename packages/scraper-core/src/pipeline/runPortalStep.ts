import type { IScraperHost } from '../registry/module';
import { SyncError } from './types';

export async function runPortalStep<T>(
  host: IScraperHost,
  step: string,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return await fn();
  } catch (err: unknown) {
    // The page was read correctly and shows another student: nothing to repair, and the
    // page on screen is not the selected child's, so no skeleton of it is kept.
    const wrongStudent = err instanceof SyncError && err.phase === 'STUDENT_MISMATCH';
    if (!wrongStudent) await host.captureSkeletonOnFailure?.(step).catch(() => undefined);
    throw err;
  }
}
