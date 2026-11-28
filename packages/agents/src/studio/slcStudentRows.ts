import type { Db } from 'mongodb';
import { SlcBindingRepository, type Student } from '@scholaracle/database';

/**
 * The rows of one owner's slc_* partition that belong to some of their children, as `$or`
 * clauses. A row belongs to a child when it carries the child's own id (rows linked after
 * reconciliation) or one of the child's portal ids: `studentId` with and without its provider
 * prefix (`skyward:12345` is synced as `12345`), and the ids on the child's bindings and on
 * pending students linked to the child by one of `pendingLinkedBy`. Rows tied to no child
 * match none of the clauses. Empty for no children, and an empty `$or` is not a valid query,
 * so callers must skip the read.
 */
export async function slcRowsOfChildren(
  database: Db,
  ownerUserId: string,
  children: readonly Student[],
  pendingLinkedBy: readonly string[] = [ownerUserId]
): Promise<Record<string, unknown>[]> {
  const bindingRepo = new SlcBindingRepository(database);
  const studentIds = children.flatMap((child) => (child._id ? [child._id.toString()] : []));
  const portalIds = new Set<string>();
  for (const child of children) {
    for (const id of portalIdsOf(child.studentId)) portalIds.add(id);
    if (!child._id) continue;
    for (const binding of await bindingRepo.findByStudentId(ownerUserId, child._id)) {
      portalIds.add(binding.studentExternalId);
    }
  }
  if (studentIds.length > 0) {
    const linked = await database
      .collection('slc_pending_student_reconciliation')
      .find({ userId: { $in: [...pendingLinkedBy] }, linkedStudentId: { $in: studentIds } })
      .toArray();
    for (const doc of linked) {
      const portalId: unknown = doc['studentExternalId'];
      if (typeof portalId === 'string' && portalId !== '') portalIds.add(portalId);
    }
  }

  const clauses: Record<string, unknown>[] = [];
  if (studentIds.length > 0) {
    clauses.push({ userId: ownerUserId, studentId: { $in: studentIds } });
  }
  if (portalIds.size > 0) {
    clauses.push({ userId: ownerUserId, studentExternalId: { $in: [...portalIds] } });
  }
  return clauses;
}

/** Find-filter for one child's slc_* rows, or null when they have no ids (skip the read). */
export async function slcQueryForChild(
  database: Db,
  student: Student
): Promise<Record<string, unknown> | null> {
  const rows = await slcRowsOfChildren(database, student.dataUserId(), [student]);
  if (rows.length === 0) return null;
  return { deletedAt: null, $or: rows };
}

function portalIdsOf(studentId: string | undefined): string[] {
  const raw = studentId?.trim() ?? '';
  if (raw === '') return [];
  const colon = raw.indexOf(':');
  return colon > 0 && colon < raw.length - 1 ? [raw, raw.slice(colon + 1)] : [raw];
}
