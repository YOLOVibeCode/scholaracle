import { studentNamesEqual, studentNamesMatch } from '../pipeline/studentNameMatch';

export interface ICanvasObservee {
  readonly id: string;
  readonly name: string;
}

export interface ICanvasSubmissionSlice {
  readonly missing?: boolean;
  readonly late?: boolean;
  readonly workflow_state?: string;
  readonly user_id?: string | number;
  readonly attachments?: ReadonlyArray<{
    readonly display_name?: string;
    readonly filename?: string;
    readonly url?: string;
    readonly 'content-type'?: string;
  }>;
}

/**
 * Which observed child this scrape belongs to. One child per run.
 *
 * An account that follows several students must resolve to exactly one of them, by
 * Canvas user id or by name. `undefined` with more than one observee means "cannot
 * tell": the caller stops the run instead of reading the whole account.
 */
export function pickCanvasObserveeId(
  observees: readonly ICanvasObservee[],
  opts: { readonly observeeUserId?: string; readonly studentNameHint?: string } = {}
): string | undefined {
  if (opts.observeeUserId) {
    const byId = observees.find((row) => row.id === opts.observeeUserId);
    if (byId) return byId.id;
  }
  const hint = opts.studentNameHint?.trim() ?? '';
  if (hint) {
    const exact = observees.filter((row) => studentNamesEqual(row.name, hint));
    if (exact.length === 1) return exact[0]!.id;
    const partial = observees.filter((row) => studentNamesMatch(row.name, hint));
    if (partial.length === 1) return partial[0]!.id;
  }
  if (observees.length === 1) return observees[0]!.id;
  return undefined;
}

function submissionUserId(row: ICanvasSubmissionSlice): string | undefined {
  return row.user_id == null ? undefined : String(row.user_id);
}

/**
 * Parent accounts send submissions as an array when include[]=observed_users.
 * Pick the named child's row; a student account still sends one object.
 */
export function canvasSubmissionFromAssignment(
  assignment: { readonly submission?: unknown },
  observedUserId?: string
): ICanvasSubmissionSlice | undefined {
  const raw = assignment.submission;
  if (raw == null) return undefined;
  if (Array.isArray(raw)) {
    if (!observedUserId) return undefined;
    for (const row of raw) {
      if (!row || typeof row !== 'object') continue;
      const slice = row as ICanvasSubmissionSlice;
      if (submissionUserId(slice) === observedUserId) return slice;
    }
    return undefined;
  }
  if (typeof raw !== 'object') return undefined;
  const slice = raw as ICanvasSubmissionSlice;
  const uid = submissionUserId(slice);
  if (observedUserId && uid && uid !== observedUserId) return undefined;
  return slice;
}
