import type { Db } from 'mongodb';
import { slcRowsOfChildren } from '@scholaracle/agents';
import { StudentRepository, type Student } from '@scholaracle/database';

/**
 * The slc_* rows one adult may see, as `$or` clauses, for the children they can see.
 *
 * Where they see every child an owner has, that is the owner's whole partition, rows tied to
 * no child included. Where they see only some, it is the rows that carry one of those
 * children's ids (`slcRowsOfChildren`). Empty when they see no child, and an empty `$or` is
 * not a valid query, so callers must skip the read.
 */
export async function visibleSlcRows(params: {
  readonly database: Db;
  readonly viewerUserId: string;
  readonly students: readonly Student[];
}): Promise<readonly Record<string, unknown>[]> {
  const { database, viewerUserId, students } = params;
  const studentRepo = new StudentRepository(database);

  const visibleByOwner = new Map<string, Student[]>();
  for (const student of students) {
    const owner = student.dataUserId();
    visibleByOwner.set(owner, [...(visibleByOwner.get(owner) ?? []), student]);
  }

  const clauses: Record<string, unknown>[] = [];
  for (const [ownerUserId, visible] of visibleByOwner) {
    const owned = await studentRepo.findOwnedByUserId(ownerUserId);
    if (owned.every((student) => student.hasAccess(viewerUserId))) {
      clauses.push({ userId: ownerUserId });
      continue;
    }
    clauses.push(
      ...(await slcRowsOfChildren(database, ownerUserId, visible, [ownerUserId, viewerUserId]))
    );
  }
  return clauses;
}
