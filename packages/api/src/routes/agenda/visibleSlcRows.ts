import type { Db } from 'mongodb';
import { SlcBindingRepository, StudentRepository, type Student } from '@scholaracle/database';

/**
 * The slc_* rows one adult may see, as `$or` clauses, for the children they can see.
 *
 * Where they see every child an owner has, that is the owner's whole partition, rows tied to
 * no child included. Where they see only some, it is the rows that carry one of those
 * children's ids: the student's own id, its portal id with or without the provider prefix,
 * and the portal ids its bindings and linked pending students carry. Empty when they see no
 * child, and an empty `$or` is not a valid query, so callers must skip the read.
 */
export async function visibleSlcRows(params: {
  readonly database: Db;
  readonly viewerUserId: string;
  readonly students: readonly Student[];
}): Promise<readonly Record<string, unknown>[]> {
  const { database, viewerUserId, students } = params;
  const studentRepo = new StudentRepository(database);
  const bindingRepo = new SlcBindingRepository(database);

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

    const studentIds = visible.flatMap((student) => (student._id ? [student._id.toString()] : []));
    const portalIds = new Set<string>();
    for (const student of visible) {
      for (const id of portalIdsOf(student.studentId)) portalIds.add(id);
      if (!student._id) continue;
      for (const binding of await bindingRepo.findByStudentId(ownerUserId, student._id)) {
        portalIds.add(binding.studentExternalId);
      }
    }
    const linked = await database
      .collection('slc_pending_student_reconciliation')
      .find({ userId: { $in: [ownerUserId, viewerUserId] }, linkedStudentId: { $in: studentIds } })
      .toArray();
    for (const doc of linked) {
      const portalId: unknown = doc['studentExternalId'];
      if (typeof portalId === 'string' && portalId !== '') portalIds.add(portalId);
    }

    if (studentIds.length > 0) {
      clauses.push({ userId: ownerUserId, studentId: { $in: studentIds } });
    }
    if (portalIds.size > 0) {
      clauses.push({ userId: ownerUserId, studentExternalId: { $in: [...portalIds] } });
    }
  }
  return clauses;
}

/** A student id may carry its provider (`skyward:12345`); synced rows carry the bare id. */
function portalIdsOf(studentId: string | undefined): string[] {
  const raw = studentId?.trim() ?? '';
  if (raw === '') return [];
  const colon = raw.indexOf(':');
  return colon > 0 && colon < raw.length - 1 ? [raw, raw.slice(colon + 1)] : [raw];
}
