import { Router, type Request, type Response } from 'express';
import { ObjectId, type Db } from 'mongodb';
import {
  AuthenticationError,
  householdSourceKind,
  householdSourceNeedsSignIn,
  sourceDisplayName,
  type IHouseholdChildSource,
  type IHouseholdChildSources,
  type IHouseholdLogin,
  type IHouseholdSourceViewer,
  type IHouseholdSourcesResponse,
  type ISourceIngestLastCounts,
  type StudentAccess,
} from '@scholaracle/contracts';
import {
  IngestSourceRepository,
  StudentRepository,
  UserRepository,
  type IDataSource,
  type Student,
} from '@scholaracle/database';
import { asyncHandler } from '../../middleware/asyncHandler';
import type { IAuthenticatedRequest } from '../../middleware/auth';

export interface IHouseholdSourcesRouterConfig {
  readonly database: Db;
}

function getUserId(req: Request): string | null {
  return (req as IAuthenticatedRequest).userId ?? null;
}

function asIdString(value: unknown): string {
  if (value instanceof ObjectId) return value.toHexString();
  if (typeof value === 'string') return value;
  if (
    value !== null &&
    typeof value === 'object' &&
    'toHexString' in value &&
    typeof (value as { toHexString: () => string }).toHexString === 'function'
  ) {
    return (value as { toHexString: () => string }).toHexString();
  }
  return String(value ?? '');
}

function toIso(value: unknown): string | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return undefined;
}

function sourceStatus(ds: IDataSource | undefined): IHouseholdChildSource['status'] {
  if (ds?.status === 'error' || ds?.status === 'disabled' || ds?.status === 'active') {
    return ds.status;
  }
  if (ds?.lastSuccessAt || ds?.lastSuccess) return 'active';
  return 'never_synced';
}

function viewersOf(student: Student, ownerName: string): readonly IHouseholdSourceViewer[] {
  const ownerId = student.userId.toString();
  const rows: IHouseholdSourceViewer[] = [{ userId: ownerId, name: ownerName, access: 'owner' }];
  for (const row of student.sharedWith) {
    if (row.status !== 'accepted' || !row.userId) continue;
    const access: StudentAccess = row.isAdmin === true ? 'admin' : 'member';
    rows.push({
      userId: row.userId,
      name: row.name ?? row.email,
      access,
    });
  }
  return rows;
}

export async function buildHouseholdSources(
  database: Db,
  viewerUserId: string
): Promise<IHouseholdSourcesResponse> {
  const studentRepo = new StudentRepository(database);
  const userRepo = new UserRepository(database);
  const ingestRepo = new IngestSourceRepository(database);
  const students = await studentRepo.findByUserId(viewerUserId);

  const ownerIds = [...new Set(students.map((s) => s.dataUserId()))];
  const ingestBySourceId = new Map<string, { displayName: string; provider: string }>();
  for (const ownerId of ownerIds) {
    const userKeys: Array<string | ObjectId> = [ownerId];
    if (ObjectId.isValid(ownerId)) userKeys.push(new ObjectId(ownerId));
    for (const key of userKeys) {
      const list = await ingestRepo.listByUserId(key);
      for (const src of list) {
        if (!ingestBySourceId.has(src.sourceId)) {
          ingestBySourceId.set(src.sourceId, {
            displayName: src.displayName,
            provider: src.provider,
          });
        }
      }
    }
  }

  const runIds = [
    ...new Set(
      students.flatMap((s) =>
        s.dataSources.map((ds) => ds.lastRunId).filter((id): id is string => Boolean(id))
      )
    ),
  ];
  const actorByRunId = new Map<string, string>();
  if (runIds.length > 0) {
    const runs = await database
      .collection('slc_runs')
      .find({ runId: { $in: runIds } })
      .project({ runId: 1, actorUserId: 1, userId: 1 })
      .toArray();
    for (const run of runs) {
      const actor = run['actorUserId'] ?? run['userId'];
      const runId = run['runId'] as string | undefined;
      if (runId) actorByRunId.set(runId, asIdString(actor));
    }
  }

  const nameIds = new Set<string>();
  for (const student of students) {
    nameIds.add(student.dataUserId());
    for (const ds of student.dataSources) {
      if (ds.lastSyncedByUserId) nameIds.add(ds.lastSyncedByUserId);
      if (ds.lastRunId) {
        const actor = actorByRunId.get(ds.lastRunId);
        if (actor) nameIds.add(actor);
      }
    }
  }
  const nameById = new Map<string, string>();
  const objectIds = [...nameIds].filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (objectIds.length > 0) {
    const users = await database
      .collection('users')
      .find({ _id: { $in: objectIds } })
      .project({ name: 1 })
      .toArray();
    for (const user of users) {
      nameById.set(asIdString(user['_id']), (user['name'] as string | undefined) ?? 'Unknown');
    }
  }
  for (const ownerId of ownerIds) {
    if (nameById.has(ownerId)) continue;
    const owner = await userRepo.findById(ownerId);
    if (owner) nameById.set(ownerId, owner.name);
  }

  const visibleIds = students
    .map((s) => s._id)
    .filter((id): id is NonNullable<typeof id> => id != null);
  const visibleHex = new Set(visibleIds.map((id) => id.toHexString()));
  const bindingFilter =
    visibleIds.length === 0
      ? { studentId: { $in: [] as ObjectId[] } }
      : {
          $or: [{ studentId: { $in: visibleIds } }, { studentId: { $in: [...visibleHex] } }],
        };
  const bindingDocs = await database.collection('slc_bindings').find(bindingFilter).toArray();
  const bindingsByStudent = new Map<string, typeof bindingDocs>();
  for (const binding of bindingDocs) {
    const sid = asIdString(binding['studentId']);
    if (!visibleHex.has(sid)) continue;
    const list = bindingsByStudent.get(sid) ?? [];
    list.push(binding);
    bindingsByStudent.set(sid, list);
  }

  const portalAccountIds = [
    ...new Set(
      bindingDocs
        .map((b) => b['portalAccountId'] as string | undefined)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const portalById = new Map<string, { provider: string; displayName: string }>();
  if (portalAccountIds.length > 0) {
    const accounts = await database
      .collection('slc_portal_accounts')
      .find({ portalAccountId: { $in: portalAccountIds } })
      .toArray();
    for (const account of accounts) {
      const id = account['portalAccountId'] as string;
      portalById.set(id, {
        provider: (account['provider'] as string) ?? '',
        displayName:
          (account['displayName'] as string) ?? sourceDisplayName(account['provider'] as string),
      });
    }
  }

  const children: IHouseholdChildSources[] = students.map((student) => {
    const studentId = student._id?.toHexString() ?? '';
    const dsById = new Map(student.dataSources.map((ds) => [ds.id, ds]));
    const sourceIds = new Set<string>(dsById.keys());
    for (const binding of bindingsByStudent.get(studentId) ?? []) {
      const sourceId = binding['sourceId'] as string | undefined;
      if (sourceId) sourceIds.add(sourceId);
    }

    const sources: IHouseholdChildSource[] = [...sourceIds].map((sourceId) => {
      const ds = dsById.get(sourceId);
      const ingest = ingestBySourceId.get(sourceId);
      const provider = ds?.provider ?? ingest?.provider ?? 'unknown';
      const dataTypes = ds?.dataTypes ? [...ds.dataTypes] : [];
      const lastSyncedByUserId =
        ds?.lastSyncedByUserId ?? (ds?.lastRunId ? actorByRunId.get(ds.lastRunId) : undefined);
      const lastSuccessAt = toIso(ds?.lastSuccessAt) ?? toIso(ds?.lastSuccess);
      const status = sourceStatus(ds);
      return {
        sourceId,
        provider,
        displayName: ingest?.displayName ?? sourceDisplayName(provider),
        kind: householdSourceKind(provider, dataTypes),
        status,
        needsSignIn: householdSourceNeedsSignIn({ status, lastError: ds?.lastError }),
        ...(lastSuccessAt ? { lastSuccessAt } : {}),
        ...(lastSyncedByUserId ? { lastSyncedByUserId } : {}),
        ...(lastSyncedByUserId && nameById.get(lastSyncedByUserId)
          ? { lastSyncedByName: nameById.get(lastSyncedByUserId) }
          : {}),
        ...(ds?.lastCounts ? { lastCounts: ds.lastCounts as ISourceIngestLastCounts } : {}),
        dataTypes,
      };
    });

    const ownerName = nameById.get(student.dataUserId()) ?? 'Owner';
    return {
      studentId,
      name: student.name,
      canManage: student.canAdmin(viewerUserId),
      sources,
      viewers: viewersOf(student, ownerName),
    };
  });

  const loginsByPortal = new Map<string, IHouseholdLogin>();
  const childNameById = new Map(children.map((c) => [c.studentId, c.name]));
  for (const binding of bindingDocs) {
    const studentId = asIdString(binding['studentId']);
    if (!visibleHex.has(studentId)) continue;
    const portalAccountId = binding['portalAccountId'] as string | undefined;
    if (!portalAccountId) continue;
    const portal = portalById.get(portalAccountId);
    const existing = loginsByPortal.get(portalAccountId);
    const child = { studentId, name: childNameById.get(studentId) ?? studentId };
    if (existing) {
      if (!existing.children.some((c) => c.studentId === studentId)) {
        loginsByPortal.set(portalAccountId, {
          ...existing,
          children: [...existing.children, child],
        });
      }
      continue;
    }
    const provider = portal?.provider ?? (binding['provider'] as string | undefined) ?? 'unknown';
    loginsByPortal.set(portalAccountId, {
      portalAccountId,
      provider,
      displayName: portal?.displayName ?? sourceDisplayName(provider),
      children: [child],
    });
  }

  return { children, logins: [...loginsByPortal.values()] };
}

export function householdSourcesRouter(config: IHouseholdSourcesRouterConfig): Router {
  const router = Router();

  router.get(
    '/sources',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) throw new AuthenticationError('Unauthorized');
      const data = await buildHouseholdSources(config.database, userId);
      res.status(200).json(data);
    })
  );

  return router;
}
