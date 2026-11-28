import type { Db } from 'mongodb';
import type { ISlcRunCoverage, ISourceIngestLastCounts } from '@scholaracle/contracts';
import {
  IngestSourceRepository,
  SlcBindingRepository,
  StudentRepository,
  type IDataSource,
  type IngestSource,
  type Student,
} from '@scholaracle/database';

function externalIdFromStudentId(studentId: string | undefined): string | undefined {
  if (!studentId) return undefined;
  const parts = studentId.split(':', 2);
  return parts.length === 2 ? parts[1]! : studentId;
}

function coverageSliceForStudent(
  full: ISlcRunCoverage | null | undefined,
  studentExternalId: string
): ISlcRunCoverage {
  if (!full?.students?.length) {
    return { students: [] };
  }
  const row = full.students.find((s) => s.studentExternalId === studentExternalId);
  return row ? { students: [row] } : { students: [] };
}

function buildLastCounts(params: {
  readonly coverage: ISlcRunCoverage | null | undefined;
  readonly opCount: number | undefined;
  readonly studentExternalId: string;
}): ISourceIngestLastCounts | undefined {
  if (params.coverage == null && params.opCount === undefined) {
    return undefined;
  }
  const opsTotal = params.opCount ?? 0;
  const slice = coverageSliceForStudent(params.coverage, params.studentExternalId);
  return { opsTotal, coverage: slice };
}

function baseDataSourceFromIngest(
  sourceId: string,
  meta: Pick<IngestSource, 'provider' | 'adapterId'>
): IDataSource {
  return {
    id: sourceId,
    pluginId: meta.adapterId,
    enabled: true,
    provider: meta.provider,
  };
}

function coverageIncludesStudent(
  coverage: ISlcRunCoverage | null | undefined,
  student: Student
): boolean {
  const ids = coverage?.students?.map((s) => s.studentExternalId) ?? [];
  if (ids.length === 0) return false;
  const extId = externalIdFromStudentId(student.studentId);
  const raw = student.studentId ?? '';
  return ids.some((id) => id === extId || id === raw || id === student._id?.toHexString());
}

async function studentWasInThisSync(params: {
  readonly database: Db;
  readonly dataUserId: string;
  readonly sourceId: string;
  readonly coverage: ISlcRunCoverage | null | undefined;
  readonly student: Student;
}): Promise<boolean> {
  if (coverageIncludesStudent(params.coverage, params.student)) return true;
  if (!params.student._id) return false;
  const bindings = await new SlcBindingRepository(params.database).findByStudentId(
    params.dataUserId,
    params.student._id
  );
  return bindings.some((binding) => binding.sourceId === params.sourceId);
}

/** After a successful ingest commit, refresh per-student data source health fields. */
export async function syncStudentDataSourcesAfterIngestSuccess(params: {
  readonly database: Db;
  readonly dataUserId: string;
  readonly sourceId: string;
  readonly runId: string;
  readonly committedAt: Date;
  readonly coverage: ISlcRunCoverage | null | undefined;
  readonly opCount: number | undefined;
  readonly actorUserId?: string;
}): Promise<void> {
  const sourceRepo = new IngestSourceRepository(params.database);
  let meta = await sourceRepo.findByUserIdAndSourceId(params.dataUserId, params.sourceId);
  if (!meta) {
    await sourceRepo.upsert({
      userId: params.dataUserId,
      sourceId: params.sourceId,
      provider: 'unknown',
      adapterId: 'unknown',
      displayName: params.sourceId,
    });
    meta = await sourceRepo.findByUserIdAndSourceId(params.dataUserId, params.sourceId);
  }
  if (!meta) return;

  const studentRepo = new StudentRepository(params.database);
  const students = await studentRepo.findOwnedByUserId(params.dataUserId);

  for (const student of students) {
    if (
      !(await studentWasInThisSync({
        database: params.database,
        dataUserId: params.dataUserId,
        sourceId: params.sourceId,
        coverage: params.coverage,
        student,
      }))
    ) {
      continue;
    }
    const extId = externalIdFromStudentId(student.studentId) ?? student._id?.toHexString();
    if (!extId) continue;

    const dsList = [...student.dataSources];
    let idx = dsList.findIndex((d) => d.id === params.sourceId);
    if (idx < 0) {
      dsList.push(baseDataSourceFromIngest(params.sourceId, meta));
      idx = dsList.findIndex((d) => d.id === params.sourceId);
    }
    const prev = dsList[idx]!;
    const lastCounts = buildLastCounts({
      coverage: params.coverage,
      opCount: params.opCount,
      studentExternalId: extId,
    });
    dsList[idx] = {
      ...prev,
      pluginId: prev.pluginId || meta.adapterId,
      provider: prev.provider ?? meta.provider,
      lastSuccessAt: params.committedAt,
      lastSuccess: params.committedAt,
      lastScraped: params.committedAt,
      lastRunId: params.runId,
      ...(params.actorUserId ? { lastSyncedByUserId: params.actorUserId } : {}),
      ...(lastCounts !== undefined ? { lastCounts } : {}),
      lastError: null,
      status: 'active',
    };
    await studentRepo.update(student._id!, { dataSources: dsList });
  }
}

/** Record a failed run on matching student data sources (by source id). */
export async function syncStudentDataSourcesAfterIngestFailure(params: {
  readonly database: Db;
  readonly dataUserId: string;
  readonly sourceId: string;
  readonly runId: string;
  readonly error: string;
}): Promise<void> {
  const sourceRepo = new IngestSourceRepository(params.database);
  let meta = await sourceRepo.findByUserIdAndSourceId(params.dataUserId, params.sourceId);
  if (!meta) {
    await sourceRepo.upsert({
      userId: params.dataUserId,
      sourceId: params.sourceId,
      provider: 'unknown',
      adapterId: 'unknown',
      displayName: params.sourceId,
    });
    meta = await sourceRepo.findByUserIdAndSourceId(params.dataUserId, params.sourceId);
  }
  if (!meta) return;

  const studentRepo = new StudentRepository(params.database);
  const students = await studentRepo.findOwnedByUserId(params.dataUserId);

  for (const student of students) {
    if (
      !(await studentWasInThisSync({
        database: params.database,
        dataUserId: params.dataUserId,
        sourceId: params.sourceId,
        coverage: null,
        student,
      }))
    ) {
      continue;
    }
    const extId = externalIdFromStudentId(student.studentId) ?? student._id?.toHexString();
    if (!extId) continue;

    const dsList = [...student.dataSources];
    let idx = dsList.findIndex((d) => d.id === params.sourceId);
    if (idx < 0) {
      dsList.push(baseDataSourceFromIngest(params.sourceId, meta));
      idx = dsList.findIndex((d) => d.id === params.sourceId);
    }
    const prev = dsList[idx]!;
    dsList[idx] = {
      ...prev,
      pluginId: prev.pluginId || meta.adapterId,
      provider: prev.provider ?? meta.provider,
      lastRunId: params.runId,
      lastError: params.error,
      status: 'error',
    };
    await studentRepo.update(student._id!, { dataSources: dsList });
  }
}
