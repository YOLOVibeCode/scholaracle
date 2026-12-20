import express, { type Request, type Response, type Router } from 'express';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Db, Document } from 'mongodb';
import { AuthService, ConnectorTokenService } from '@scholaracle/auth';
import {
  SLC_INGEST_SCHEMA_VERSION_V1,
  AiBudgetError,
  AuthenticationError,
  ConflictError,
  ERROR_CODES,
  NotFoundError,
  ValidationError,
  type ISlcIngestEnvelopeV1,
  type ISlcDeltaOp,
  type ISlcAssignment,
  type ISlcEventSeries,
  type ISlcEventOverride,
  type IIngestRunStartResponse,
  type IIngestSourceRegisterResponse,
  type IIngestRunCompleteResponse,
  type IIngestEnvelopeAcceptResponse,
  type IIngestRunTraceResponse,
  type IIngestRunSkeletonUploadRequest,
  type IIngestRunSkeletonUploadResponse,
  type ISlcRunCoverage,
  collectEnvelopeEntityWarnings,
} from '@scholaracle/contracts';
import {
  computeRunCoverage,
  resolveCanonicalAdapterId,
  validateEnvelope as validateEnvelopeFull,
} from '@scholaracle/scraper-core';
import { authMiddleware } from '../../../middleware/auth';
import { requireParent } from '../../../middleware/requireRole';
import {
  connectorAuthMiddleware,
  type IConnectorAuthenticatedRequest,
} from '../../../middleware/connectorAuth';
import { asyncHandler } from '../../../middleware/asyncHandler';
import { parseFailureContext, parseIngestRunStats, parseIngestRunStep } from './ingestTraceHelpers';
import { assertIngestRunActor, assertRunStatus } from './ingestRunLifecycle';
import { mintConnectorTokenForDevice } from '../../../services/connectorDeviceTokens';
import {
  IngestDeviceAuthRepository,
  hiddenSkywardRowKeysForUser,
  slcAssignmentRowKey,
  IngestRunRepository,
  IngestSourceRepository,
  StudentRepository,
  UserRepository,
  AlertRepository,
  getCurrentSemesterStart,
  assignmentChange,
  gradeSnapshotChange,
  syncChangeFields,
  type IRowChange,
  type ISyncChangeFields,
} from '@scholaracle/database';
import {
  AlertType,
  buildMissingSummaryData,
  effectiveDueAt,
  localCalendarDay,
  localCalendarDaysBetween,
} from '@scholaracle/contracts';
import {
  INGEST_PLAN_LIMIT_CODE,
  IngestStudentPlanLimitError,
  assertIngestWithinStudentPlanLimit,
} from '../../../services/billing/studentPlanLimit';
import { assertIngestBindingsForOps } from '../../../services/ingest/assertIngestBindings';
import { attachStudentDataSourcesFromBindings } from '../../../services/ingest/attachStudentDataSourcesFromBindings';
import { IngestMissingBindingError } from '../../../services/ingest/IngestMissingBindingError';
import { INGEST_MISSING_BINDING_CODE } from '@scholaracle/contracts';
import {
  INGEST_REACT_JOB_NAME,
  INGEST_REACT_JOB_TYPE,
  INGEST_REACT_MAX_WAIT_MS,
  INGEST_REACT_QUIET_MS,
  ingestReactJobKey,
  recordEscalationEvent,
  type IIngestReactBatchItem,
  type MongoQueue,
} from '@scholaracle/agents';
import { AssetRepository } from '../../../services/assets/AssetRepository';
import type { IAssignmentMatch, ISourceCourse } from '@scholaracle/connector';
import {
  reconcileAssignmentsByStudent,
  type IStudentAssignment,
} from '../../../services/courses/reconcileAssignmentsByStudent';
import { logger } from '../../../logger';

/** Reject ingest that lacks a portal-account binding only once bindings are backfilled. */
function ingestRequiresBindings(): boolean {
  return process.env['INGEST_REQUIRE_BINDINGS'] === 'true';
}
import { prepareIngestOps, resolveEnrichOpsMode, type EnrichOpsMode } from './enrichOps';
import { scheduleGuidanceJobsFromOps } from '../../../services/guidance/scheduleFromIngest';
import type { IAssetStore } from '../../../services/assets/IAssetStore';
import { runPostIngestIntelligence } from '../../../services/materialMatching/postIngestIntelligence';
import { createScraperAssistRouter } from './scraperAssist';
import { encryptRunSkeleton } from '../../../services/runSkeletons/runSkeletonCipher';
import { RunSkeletonRepository } from '../../../services/runSkeletons/RunSkeletonRepository';
import {
  syncStudentDataSourcesAfterIngestFailure,
  syncStudentDataSourcesAfterIngestSuccess,
} from './syncStudentDataSourcesFromIngest';
import { recordRepairCandidatesFromCoverage } from '../../../services/repairCandidates/recordRepairCandidatesFromCoverage';
import { listServedSelectorPatchesForHost } from '../../../services/selectorPatches/listServedSelectorPatches';
import { recordSelectorPatchVerification } from '../../../services/selectorPatches/recordSelectorPatchVerification';
import { ServedSelectorPatchRepository } from '@scholaracle/database';

export interface IIngestV1RouterConfig {
  readonly database: Db;
  readonly jwtSecret?: string;
  readonly connectorJwtSecret?: string;
  /**
   * When set, a run's `/complete` queues the account's after-sync react job here (the
   * account reacts once its sync's runs have stopped landing and been joined), and that job
   * queues the notify jobs. Without a queue (tests, scripts) the account reacts inline.
   */
  readonly queue?: MongoQueue;
  /** Quiet window / cap for the react job. Defaults: env, else 5 and 30 minutes. */
  readonly reactTiming?: Partial<IIngestReactTiming>;
  /** The clock the react job is scheduled by. Tests inject it. */
  readonly clock?: () => Date;
  /** Asset blob store for post-ingest vision dedupe. */
  readonly assetStore?: IAssetStore;
  /**
   * Join-gap enrichment mode for envelope ingest. Defaults to ENRICH_OPS_MODE
   * or `off`. Tests inject this so they do not mutate process.env.
   */
  readonly enrichOpsMode?: EnrichOpsMode;
}

function warningsFromFullValidation(envelope: ISlcIngestEnvelopeV1): readonly string[] {
  const joinWarnings = validateEnvelopeFull(envelope)
    .checks.filter((c) => c.severity === 'warning')
    .map((c) => c.message);
  return [...joinWarnings, ...collectEnvelopeEntityWarnings(envelope)];
}

function statsFromEnvelope(envelope: ISlcIngestEnvelopeV1): Record<string, number> {
  const report = validateEnvelopeFull(envelope);
  const fromEnvelope = envelope.stats ?? {};
  const fromCounts: Record<string, number> = {};
  for (const [entity, count] of Object.entries(report.entityCounts)) {
    fromCounts[`entity_${entity}`] = count;
  }
  return {
    ...fromEnvelope,
    ...fromCounts,
    opsTotal: envelope.ops.length,
  };
}

function parseOptionalCoverage(raw: unknown): ISlcRunCoverage | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || !Array.isArray((raw as ISlcRunCoverage)['students'])) {
    return undefined;
  }
  return raw as ISlcRunCoverage;
}

function parseOptionalStringArray(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x === 'string') out.push(x);
  }
  return out;
}

function parseOptionalSkeletonHash(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(trimmed)) return undefined;
  return trimmed;
}

function randomUserCode(): string {
  // Human-friendly code: XXXX-XXXX
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (): string => alphabet[Math.floor(Math.random() * alphabet.length)] ?? 'A';
  return `${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}

function normalizeEnvelopeAdapterIds(envelope: ISlcIngestEnvelopeV1): ISlcIngestEnvelopeV1 {
  const ops = envelope.ops.map((op) => ({
    ...op,
    key: {
      ...op.key,
      adapterId: resolveCanonicalAdapterId(op.key.adapterId),
    },
  }));
  return {
    ...envelope,
    run: {
      ...envelope.run,
      adapterId: resolveCanonicalAdapterId(envelope.run.adapterId),
    },
    ops,
  };
}

function validateEnvelope(envelope: ISlcIngestEnvelopeV1): { valid: boolean; error?: string } {
  if (!envelope || typeof envelope !== 'object') return { valid: false, error: 'Missing envelope' };
  if (envelope.schemaVersion !== SLC_INGEST_SCHEMA_VERSION_V1)
    return { valid: false, error: 'Invalid schemaVersion' };
  if (!envelope.run?.runId) return { valid: false, error: 'Missing run.runId' };
  if (envelope.run.mode !== 'delta') return { valid: false, error: 'Only delta mode is supported' };
  if (!envelope.source?.sourceId) return { valid: false, error: 'Missing source.sourceId' };
  if (!Array.isArray(envelope.ops)) return { valid: false, error: 'Missing ops array' };
  if (!envelope.run.timezone) return { valid: false, error: 'Missing run.timezone' };

  for (const op of envelope.ops) {
    const v = validateOp(op);
    if (!v.valid) return v;
  }
  return { valid: true };
}

function validateOp(op: ISlcDeltaOp): { valid: boolean; error?: string } {
  if (!op?.op || (op.op !== 'upsert' && op.op !== 'delete'))
    return { valid: false, error: 'Invalid op.op' };
  if (!op.entity) return { valid: false, error: 'Missing op.entity' };
  if (!op.key?.provider || !op.key?.adapterId || !op.key?.externalId)
    return { valid: false, error: 'Missing op.key fields' };
  if (!op.observedAt) return { valid: false, error: 'Missing op.observedAt' };

  if (op.op === 'upsert' && !op.record)
    return { valid: false, error: 'Missing op.record for upsert' };

  // Minimal entity-specific checks (v0.1)
  if (op.entity === 'assignment') {
    if (!op.key.studentExternalId || !op.key.institutionExternalId) {
      return {
        valid: false,
        error: 'assignment requires studentExternalId and institutionExternalId in key',
      };
    }
    const r = op.record as ISlcAssignment | undefined;
    if (op.op === 'upsert' && (!r || typeof r.title !== 'string' || r.title.trim().length === 0)) {
      return { valid: false, error: 'assignment upsert requires record.title' };
    }
  }

  if (op.entity === 'eventSeries') {
    if (!op.key.studentExternalId || !op.key.institutionExternalId) {
      return {
        valid: false,
        error: 'eventSeries requires studentExternalId and institutionExternalId in key',
      };
    }
    const r = op.record as ISlcEventSeries | undefined;
    if (op.op === 'upsert' && (!r?.recurrence?.rrule || !r.timezone || !r.startsAt)) {
      return {
        valid: false,
        error: 'eventSeries upsert requires recurrence.rrule, timezone, startsAt',
      };
    }
  }

  if (op.entity === 'eventOverride') {
    if (!op.key.studentExternalId || !op.key.institutionExternalId) {
      return {
        valid: false,
        error: 'eventOverride requires studentExternalId and institutionExternalId in key',
      };
    }
    const r = op.record as ISlcEventOverride | undefined;
    if (op.op === 'upsert' && (!r?.seriesExternalId || !r.occurrenceStartAt || !r.op)) {
      return {
        valid: false,
        error: 'eventOverride upsert requires seriesExternalId, occurrenceStartAt, op',
      };
    }
  }

  return { valid: true };
}

/** Run assignment reconciliation (Canvas missing vs Skyward graded) per student and persist to slc_assignment_reconciliation. */
async function runAssignmentReconciliation(params: {
  readonly database: Db;
  readonly userId: string;
}): Promise<readonly IAssignmentMatch[]> {
  const courseDocs = await params.database
    .collection('slc_courses')
    .find({ userId: params.userId, deletedAt: null })
    .toArray();
  const courses: ISourceCourse[] = courseDocs.map((c) => {
    const rec = (c['record'] as Record<string, unknown>) ?? {};
    return {
      externalId: (c['externalId'] as string) ?? '',
      sourceId: (c['sourceId'] as string) ?? '',
      provider: (c['provider'] as string) ?? '',
      title: (rec['title'] as string) ?? (rec['name'] as string) ?? '',
      teacherName: rec['teacherName'] as string | undefined,
      period: rec['period'] as string | undefined,
      studentExternalId: (c['studentExternalId'] as string | null) ?? undefined,
    };
  });

  const assignmentDocs = await params.database
    .collection('slc_assignments')
    .find({ userId: params.userId, deletedAt: null })
    .toArray();

  const toForReconciliation = (doc: Record<string, unknown>): IStudentAssignment => {
    const rec = (doc['record'] as Record<string, unknown>) ?? {};
    return {
      externalId: (doc['externalId'] as string) ?? '',
      title: (rec['title'] as string) ?? '',
      courseExternalId: (doc['courseExternalId'] as string) ?? '',
      studentExternalId: (doc['studentExternalId'] as string | null) ?? undefined,
      status: (rec['status'] as string) ?? '',
      dueAt: rec['dueAt'] as string | undefined,
      pointsPossible: rec['pointsPossible'] as number | undefined,
      pointsEarned: rec['pointsEarned'] as number | undefined,
      category: rec['category'] as string | undefined,
      observedAt: (doc['observedAt'] as string) ?? undefined,
      provider: (doc['provider'] as string) ?? '',
      assignedAt: rec['assignedAt'] as string | undefined,
    };
  };

  const LMS_PROVIDERS = ['canvas', 'google_classroom'] as const;

  const lms = assignmentDocs
    .filter(
      (d) =>
        LMS_PROVIDERS.includes(d['provider'] as string as 'canvas' | 'google_classroom') &&
        (d['record'] as Record<string, unknown>)?.['status'] === 'missing'
    )
    .map((d) => toForReconciliation(d as Record<string, unknown>));
  const sis = assignmentDocs
    .filter(
      (d) =>
        (d['provider'] as string) === 'skyward' &&
        ['graded', 'submitted'].includes(
          (d['record'] as Record<string, unknown>)?.['status'] as string
        )
    )
    .map((d) => toForReconciliation(d as Record<string, unknown>));

  const matches = reconcileAssignmentsByStudent({ courses, lms, sis });
  const now = new Date();

  // Log reconciliation summary to activity log
  const matched = matches.filter((m) => m.skywardExternalId !== null);
  const unmatched = matches.filter((m) => m.skywardExternalId === null);
  const flaggedForReview = matches.filter((m) => m.requiresReview === true);
  const avgConfidence =
    matched.length > 0
      ? matched.reduce((sum, m) => sum + (m.aggregateScore ?? 0), 0) / matched.length
      : 0;

  await params.database.collection(ACTIVITY_LOG_COLLECTION).insertOne({
    activityId: randomUUID(),
    userId: params.userId,
    studentExternalId: null,
    courseExternalId: null,
    assignmentExternalId: null,
    eventType: 'reconciliation_summary',
    timestamp: now,
    metadata: {
      totalLms: lms.length,
      totalSis: sis.length,
      matched: matched.length,
      unmatched: unmatched.length,
      flaggedForReview: flaggedForReview.length,
      avgConfidence: avgConfidence.toFixed(3),
    },
    createdAt: now,
  });

  await params.database
    .collection(ASSIGNMENT_RECONCILIATION_COLLECTION)
    .updateOne(
      { userId: params.userId },
      { $set: { userId: params.userId, matches: [...matches], updatedAt: now } },
      { upsert: true }
    );
  return matches;
}

/** "12/04/2026": older rows kept the portal's own text, which sorts apart from ISO dates. */
const SLASH_DATE_DUE = /^\s*\d{1,2}\/\d{1,2}\/\d{4}\s*$/;

/** The UTC calendar day `days` days after `at`, as "YYYY-MM-DD". */
function utcDayKey(at: Date, days: number): string {
  return new Date(at.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * A `record.dueAt` filter that keeps every row that could be due from the day `from` (a
 * "YYYY-MM-DD" key) to the instant `to` by the shared rule (`effectiveDueAt`). Due values
 * are compared as text, and a bare date ("2026-12-04") sorts before the instant it stands
 * for (11:59 pm local, which can be the next UTC day), so the range runs a day past `to`;
 * the older "MM/DD/YYYY" text sorts with neither and is fetched by its shape. Callers keep
 * only rows whose effective due time is in range.
 */
function dueBetweenFilter(from: string, to: Date): Record<string, unknown> {
  return {
    $or: [
      { 'record.dueAt': { $gte: from, $lt: utcDayKey(to, 2) } },
      { 'record.dueAt': { $regex: SLASH_DATE_DUE } },
    ],
  };
}

/**
 * A source's first successful sync. Everything it reads is new to Scholarmancy, not new at
 * school, so its missing work is recorded as alert rows but nobody is messaged about it.
 */
export interface IAlertBaseline {
  readonly provider: string;
  /** The children that sync read; unset = every child with that provider's work. */
  readonly studentExternalIds?: ReadonlySet<string>;
}

/** The children a react found newly missing work for, and how many items each. */
export interface IReactNewMissing {
  readonly studentId: string;
  readonly count: number;
}

export async function generateAlertsFromIngestedAssignments(params: {
  readonly database: Db;
  readonly userId: string;
  readonly queue?: Pick<MongoQueue, 'add'>;
  /** The clock. Tests inject it. */
  readonly now?: Date;
  readonly baseline?: IAlertBaseline;
  /** Several sources' first syncs reacted to at once (the after-sync react job). */
  readonly baselines?: readonly IAlertBaseline[];
}): Promise<IReactNewMissing[]> {
  const userRepo = new UserRepository(params.database);
  const alertRepo = new AlertRepository(params.database);
  const studentRepo = new StudentRepository(params.database);

  const user = await userRepo.findById(params.userId);
  if (!user) return [];

  const reconciliationMatches = await runAssignmentReconciliation({
    database: params.database,
    userId: params.userId,
  });

  /**
   * Map assignment studentExternalId -> Student MongoDB _id. Used for notify job payloads and
   * for the `studentId` written on alert rows, so the inbox can match rows to students by
   * Mongo id alone (sharing-spec §4.5). Keys: the student's raw portal id (`provider:ext` or
   * bare), the bare id without its provider prefix, and the Mongo id itself.
   */
  const studentIdByExternal = new Map<string, string>();
  {
    const students = await studentRepo.findOwnedByUserId(params.userId);
    for (const s of students) {
      if (!s._id) continue;
      const mongoId = s._id.toString();
      const raw = s.studentId?.trim();
      if (raw) {
        studentIdByExternal.set(raw, mongoId);
        const parts = raw.split(':', 2);
        if (parts.length === 2 && parts[1]) studentIdByExternal.set(parts[1], mongoId);
      }
      // Also map by MongoDB _id so lookups work even when external studentId is null
      studentIdByExternal.set(mongoId, mongoId);
    }
    // Wildcard: when only one student has data sources, use it as the default
    const studentsWithSources = students.filter(
      (s) => s._id && Array.isArray(s.dataSources) && s.dataSources.length > 0
    );
    if (studentsWithSources.length === 1 && studentsWithSources[0]?._id) {
      studentIdByExternal.set('*', studentsWithSources[0]._id.toString());
    }
  }

  function resolveStudentIdForJob(studentExternalId: string): string | undefined {
    return (
      studentIdByExternal.get(studentExternalId) ??
      (studentIdByExternal.has('*') ? studentIdByExternal.get('*') : undefined)
    );
  }

  const daysBeforeDeadline = user.preferences.alerts?.daysBeforeDeadline ?? 2;
  const now = params.now ?? new Date();
  // A due date with no time of day (Aeries, Skyward) is due at the end of that day in the
  // family's zone, not at midnight UTC (the evening before in the Americas).
  const timeZone = user.timezone;
  const dueOf = (doc: Document): Date | undefined =>
    effectiveDueAt(doc['record']?.dueAt, timeZone, doc['provider']);
  const windowEnd = new Date(now.getTime() + daysBeforeDeadline * 24 * 60 * 60_000);
  const todayYMD = now.toISOString().slice(0, 10);

  const termEndDates = new Map<string, string>();
  const termDocs = await params.database
    .collection('slc_academic_terms')
    .find({ userId: params.userId, deletedAt: null })
    .toArray();
  for (const t of termDocs) {
    const extId = t['externalId'] as string | undefined;
    const endDate = (t['record'] as Record<string, unknown> | undefined)?.['endDate'] as
      string | undefined;
    if (extId && endDate) termEndDates.set(extId, endDate);
  }

  const semesterStartYmd = await getCurrentSemesterStart(params.database, params.userId, now);

  // Due soon assignments: due between now and the end of the reminder window
  const dueSoon = (
    await params.database
      .collection('slc_assignments')
      .find({
        userId: params.userId,
        deletedAt: null,
        ...dueBetweenFilter(utcDayKey(now, -1), windowEnd),
      })
      .toArray()
  ).filter((doc) => {
    const due = dueOf(doc);
    return due !== undefined && due >= now && due <= windowEnd;
  });

  // Past-due missing assignments (within current semester) — alert even though due date has passed
  const pastDueMissing = (
    await params.database
      .collection('slc_assignments')
      .find({
        userId: params.userId,
        deletedAt: null,
        'record.status': 'missing',
        ...dueBetweenFilter(semesterStartYmd, now),
      })
      .toArray()
  ).filter((doc) => {
    const due = dueOf(doc);
    return due !== undefined && due < now;
  });

  // Merge: dueSoon + pastDueMissing (deduplicate by externalId)
  const seenExternalIds = new Set(dueSoon.map((d) => d['externalId'] as string));
  for (const doc of pastDueMissing) {
    const extId = doc['externalId'] as string;
    if (!seenExternalIds.has(extId)) {
      dueSoon.push(doc);
      seenExternalIds.add(extId);
    }
  }

  // Skyward lists missing work twice (missing list + gradebook "M") and never clears its missing
  // list: alert on each piece of work once, and not on work Skyward has stopped listing.
  const hiddenSkyward = await hiddenSkywardRowKeysForUser(params.database, params.userId);
  const counted = dueSoon.filter((d) => !hiddenSkyward.has(slcAssignmentRowKey(d)));
  dueSoon.splice(0, dueSoon.length, ...counted);

  // Pre-fetch course names and student names for human-readable alert data
  const courseNameMap = new Map<string, string>();
  const courseDocs = await params.database
    .collection('slc_courses')
    .find({ userId: params.userId, deletedAt: null })
    .project({ externalId: 1, 'record.title': 1, 'record.name': 1 })
    .toArray();
  for (const c of courseDocs) {
    const name = (c['record']?.title as string) ?? (c['record']?.name as string);
    if (name && c['externalId']) courseNameMap.set(c['externalId'] as string, name);
  }

  const studentNameMap = new Map<string, string>();
  const studentDocs = await studentRepo.findOwnedByUserId(params.userId);
  // First pass: map by external studentId (indirect matches)
  for (const s of studentDocs) {
    if (s.studentId) studentNameMap.set(s.studentId, s.name ?? 'Student');
  }
  // Second pass: map by _id (direct matches override indirect — these are the canonical students)
  for (const s of studentDocs) {
    if (s._id) studentNameMap.set(s._id.toString(), s.name ?? 'Student');
  }

  // Newly missing work found by this sync, per child (Mongo id). Each item already has its own
  // alert row; after the scan, each child gets one message that lists them all.
  const newMissingByStudent = new Map<
    string,
    { studentName: string; items: Record<string, unknown>[] }
  >();
  const baselines = [
    ...(params.baseline !== undefined ? [params.baseline] : []),
    ...(params.baselines ?? []),
  ];
  const isBaselineItem = (provider: unknown, studentExtId: string): boolean =>
    baselines.some(
      (baseline) =>
        provider === baseline.provider &&
        (baseline.studentExternalIds === undefined || baseline.studentExternalIds.has(studentExtId))
    );

  for (const doc of dueSoon) {
    const dueAt = doc['record']?.dueAt as string | undefined;
    const title = doc['record']?.title as string | undefined;
    const status = doc['record']?.status as string | undefined;
    if (!dueAt || !title) continue;

    const courseExtId = doc['courseExternalId'] as string | undefined;
    const courseName =
      (courseExtId ? courseNameMap.get(courseExtId) : undefined) ?? 'Unknown Course';
    const studentExtId = (doc['studentExternalId'] as string | undefined) ?? 'unknown-student';
    const studentName = studentNameMap.get(studentExtId) ?? 'Student';
    const due = dueOf(doc);
    // Days late on the family's calendar: work due today is not "1 day overdue" tonight.
    const daysAgo =
      due === undefined ? 0 : Math.max(0, localCalendarDaysBetween(due, now, timeZone));

    const baseFingerprint = `${doc['provider']}|${doc['adapterId']}|${doc['externalId']}|${dueAt}`;

    // Missing assignment = critical (skip if assignment's term has ended or before current semester)
    if (status === 'missing') {
      const termExternalId = (doc['record'] as Record<string, unknown> | undefined)?.[
        'termExternalId'
      ] as string | undefined;
      const endDate = termExternalId ? termEndDates.get(termExternalId) : undefined;
      if (termExternalId && endDate && endDate < todayYMD) continue;
      const assignmentDateYmd =
        due !== undefined ? localCalendarDay(due, timeZone) : dueAt.slice(0, 10);
      if (assignmentDateYmd && assignmentDateYmd < semesterStartYmd) continue;
      // Skip MISSING_ASSIGNMENT when LMS assignment (Canvas/Google Classroom) is matched to a Skyward graded/submitted assignment
      const LMS_PROVIDERS = ['canvas', 'google_classroom'];
      if (LMS_PROVIDERS.includes(doc['provider'] as string)) {
        const match = reconciliationMatches.find(
          (m) => m.canvasExternalId === (doc['externalId'] as string)
        );
        if (
          match?.skywardExternalId &&
          (match.skywardStatus === 'graded' || match.skywardStatus === 'submitted')
        ) {
          continue;
        }
      }
      const fingerprint = `missing:${baseFingerprint}`;
      const existing = await params.database.collection('alerts').findOne({
        userId: params.userId,
        type: AlertType.MISSING_ASSIGNMENT,
        'relatedData.fingerprint': fingerprint,
      });
      if (existing) continue;

      const enrichedMissingData = {
        fingerprint,
        dueAt,
        title,
        assignment: title,
        course: courseName,
        studentName,
        daysAgo,
        provider: doc['provider'],
        adapterId: doc['adapterId'],
        externalId: doc['externalId'],
        courseExternalId: doc['courseExternalId'],
        institutionExternalId: doc['institutionExternalId'],
        termExternalId: doc['termExternalId'],
      };
      // Alert rows carry the student's Mongo id whenever it resolves (the portal id only as a
      // last resort), so the inbox matches them to students by Mongo id alone.
      const jobStudentId = resolveStudentIdForJob(studentExtId);
      const isBaseline = isBaselineItem(doc['provider'], studentExtId);
      await alertRepo.create({
        userId: params.userId,
        studentId: jobStudentId ?? studentExtId,
        type: AlertType.MISSING_ASSIGNMENT,
        severity: 'critical',
        message: `Missing assignment: ${title}`,
        relatedData: isBaseline ? { ...enrichedMissingData, baseline: true } : enrichedMissingData,
      });
      if (jobStudentId && !isBaseline) {
        const group = newMissingByStudent.get(jobStudentId) ?? { studentName, items: [] };
        group.items.push(enrichedMissingData);
        newMissingByStudent.set(jobStudentId, group);
      }
      continue;
    }

    // Deadline reminder = warning/info
    const fingerprint = `deadline:${baseFingerprint}`;
    const existing = await params.database.collection('alerts').findOne({
      userId: params.userId,
      type: AlertType.DEADLINE,
      'relatedData.fingerprint': fingerprint,
    });
    if (existing) continue;

    const dueDate = new Date(dueAt);
    const formattedDueDate = dueDate.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    const enrichedDeadlineData = {
      fingerprint,
      dueAt,
      dueDate: dueAt,
      title,
      assignment: title,
      course: courseName,
      studentName,
      formattedDueDate,
      provider: doc['provider'],
      adapterId: doc['adapterId'],
      externalId: doc['externalId'],
      courseExternalId: doc['courseExternalId'],
      institutionExternalId: doc['institutionExternalId'],
      termExternalId: doc['termExternalId'],
    };
    const jobStudentId = resolveStudentIdForJob(studentExtId);
    await alertRepo.create({
      userId: params.userId,
      studentId: jobStudentId ?? studentExtId,
      type: AlertType.DEADLINE,
      severity: 'warning',
      message: `Due soon: ${title}`,
      relatedData: enrichedDeadlineData,
    });
    if (params.queue) {
      if (jobStudentId) {
        void params.queue
          .add(
            'notify',
            'deliver-notification',
            {
              alert: {
                studentId: jobStudentId,
                type: AlertType.DEADLINE,
                severity: 'warning',
                relatedData: enrichedDeadlineData,
                userId: params.userId,
              },
            },
            { maxAttempts: 5 }
          )
          .catch((err: unknown) => {
            console.error('Ingest: failed to enqueue notify job for deadline', err);
          });
      }
    }
  }

  // Serious missing work (many new items for one child) is also recorded for the workers'
  // escalation rule, which texts parents at once, whatever they chose for texts.
  for (const [studentId, group] of newMissingByStudent) {
    await recordEscalationEvent(params.database, { studentId, items: group.items, at: now });
  }

  // One message per child for this sync's newly missing work, not one per assignment.
  if (params.queue) {
    for (const [studentId, group] of newMissingByStudent) {
      const relatedData = buildMissingSummaryData(group.items, group.studentName);
      void params.queue
        .add(
          'notify',
          'deliver-notification',
          {
            alert: {
              studentId,
              type: AlertType.MISSING_ASSIGNMENT,
              severity: 'critical',
              relatedData,
              userId: params.userId,
            },
          },
          { maxAttempts: 5 }
        )
        .catch((err: unknown) => {
          console.error('Ingest: failed to enqueue notify job for missing assignments', err);
        });
    }
  }
  return [...newMissingByStudent].map(([studentId, group]) => ({
    studentId,
    count: group.items.length,
  }));
}

/**
 * The join/AI step after a sync (material matching, vision describe), behind the account's
 * server-AI consent. Its failures never stop the sync's reaction: a budget hit is reported
 * back, anything else is logged.
 */
export async function runPostIngestStep(params: {
  readonly database: Db;
  readonly userId: string;
  readonly assetStore?: IAssetStore;
}): Promise<{ readonly aiBudgetHit: boolean }> {
  try {
    await runPostIngestIntelligence({
      database: params.database,
      userId: params.userId,
      assetStore: params.assetStore,
    });
    return { aiBudgetHit: false };
  } catch (err: unknown) {
    if (err instanceof AiBudgetError) return { aiBudgetHit: true };
    logger.error({ err, userId: params.userId }, 'MaterialMatcher post-ingest intelligence failed');
    return { aiBudgetHit: false };
  }
}

/** A batch item's baseline, as the react job keeps it (JSON), back to an alert baseline. */
export function alertBaselineFromBatch(
  baseline: IIngestReactBatchItem['baseline']
): IAlertBaseline | undefined {
  if (baseline === undefined || typeof baseline.provider !== 'string') return undefined;
  const ids = Array.isArray(baseline.studentExternalIds)
    ? baseline.studentExternalIds.filter((id): id is string => typeof id === 'string')
    : [];
  return {
    provider: baseline.provider,
    ...(ids.length > 0 ? { studentExternalIds: new Set(ids) } : {}),
  };
}

/** How long the account waits for a sync's runs to stop landing (env-tunable for E2E). */
export interface IIngestReactTiming {
  readonly quietMs: number;
  readonly maxWaitMs: number;
}

function envMs(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function resolveIngestReactTiming(
  override?: Partial<IIngestReactTiming>
): IIngestReactTiming {
  const quietMs = override?.quietMs ?? envMs('INGEST_REACT_QUIET_MS', INGEST_REACT_QUIET_MS);
  const maxWaitMs =
    override?.maxWaitMs ?? envMs('INGEST_REACT_MAX_WAIT_MS', INGEST_REACT_MAX_WAIT_MS);
  return { quietMs, maxWaitMs: Math.max(maxWaitMs, quietMs) };
}

/**
 * The alert baseline for a committed run: set when it is its source's first committed run.
 * Unknown sources (no row) are not treated as new, so nothing is held back by mistake.
 */
async function alertBaselineForRun(params: {
  readonly runRepo: IngestRunRepository;
  readonly sourceRepo: IngestSourceRepository;
  readonly userId: string;
  readonly runId: string;
}): Promise<IAlertBaseline | undefined> {
  const run = await params.runRepo.findByUserIdAndRunId(params.userId, params.runId);
  if (!run?.sourceId) return undefined;
  if (await params.runRepo.hasCommittedRunBefore(params.userId, run.sourceId, params.runId)) {
    return undefined;
  }
  const source = await params.sourceRepo.findByUserIdAndSourceId(params.userId, run.sourceId);
  if (!source?.provider) return undefined;
  const ids = (run.coverage?.students ?? [])
    .map((s) => s.studentExternalId)
    .filter((id): id is string => typeof id === 'string' && id !== '');
  return {
    provider: source.provider,
    ...(ids.length > 0 ? { studentExternalIds: new Set(ids) } : {}),
  };
}

/** Maps entity type to MongoDB collection name. */
const ENTITY_COLLECTION_MAP: Record<string, string> = {
  assignment: 'slc_assignments',
  eventSeries: 'slc_event_series',
  eventOverride: 'slc_event_overrides',
  course: 'slc_courses',
  gradeSnapshot: 'slc_grade_snapshots',
  attendanceEvent: 'slc_attendance_events',
  academicTerm: 'slc_academic_terms',
  institution: 'slc_institutions',
  teacher: 'slc_teachers',
  courseMaterial: 'slc_course_materials',
  message: 'slc_messages',
  studentProfile: 'slc_student_profiles',
};

const ACTIVITY_LOG_COLLECTION = 'slc_activity_log';
const ASSIGNMENT_RECONCILIATION_COLLECTION = 'slc_assignment_reconciliation';

/**
 * Resolves the data-owner userId for slc_* writes/reads.
 *
 * Ingest always authenticates the *actor* (the account whose connector token was used).
 * When the actor is a co-parent with shared access, the owner is the student's primary
 * owner and all slc_* data must land in the owner's partition.
 *
 * Resolution order:
 *  1. If `sourceId` given, find the student that has this source → return owner userId.
 *  2. If `studentExternalId` given, find the student by externalId → return owner userId.
 *  3. Fall back to actorUserId (first-time owner setup; no shared student exists yet).
 */
async function resolveDataUserId(
  database: Db,
  actorUserId: string,
  sourceId?: string,
  studentExternalId?: string
): Promise<string> {
  const repo = new StudentRepository(database);
  const students = await repo.findByUserId(actorUserId);

  if (sourceId) {
    const match = students.find((s) => s.dataSources.some((ds) => ds.id === sourceId));
    if (match) return match.dataUserId();
  }

  if (studentExternalId) {
    const match = students.find((s) => {
      if (!s.studentId) return false;
      const parts = s.studentId.split(':', 2);
      const extId = parts.length === 2 ? parts[1]! : s.studentId;
      return extId === studentExternalId;
    });
    if (match) return match.dataUserId();
  }

  return actorUserId;
}

const ENTITIES_WITH_ASSETS = ['course', 'courseMaterial', 'assignment', 'message'] as const;

async function logDataQuality(params: {
  readonly database: Db;
  readonly userId: string;
  readonly ops: readonly ISlcDeltaOp[];
}): Promise<void> {
  const assignmentOps = params.ops.filter((op) => op.entity === 'assignment' && op.op === 'upsert');
  if (assignmentOps.length === 0) return;

  const assignmentsWithoutDate = assignmentOps.filter((op) => {
    const record = op.record as ISlcAssignment | undefined;
    return !record?.dueAt;
  });

  if (assignmentsWithoutDate.length > 0) {
    console.warn(
      `[Ingest] Data quality: ${assignmentsWithoutDate.length} of ${assignmentOps.length} assignments for user ${params.userId} have no dueAt`
    );

    const courseGroups = new Map<string, number>();
    for (const op of assignmentsWithoutDate) {
      const record = op.record as ISlcAssignment | undefined;
      const courseId = record?.courseExternalId ?? 'unknown';
      courseGroups.set(courseId, (courseGroups.get(courseId) ?? 0) + 1);
    }

    const coll = params.database.collection(ACTIVITY_LOG_COLLECTION);
    const now = new Date();

    for (const [courseId, count] of courseGroups.entries()) {
      await coll.insertOne({
        activityId: randomUUID(),
        userId: params.userId,
        studentExternalId: null,
        courseExternalId: courseId,
        assignmentExternalId: null,
        eventType: 'data_quality_warning',
        timestamp: now,
        metadata: {
          message: `${count} assignment(s) in this course have no due date — date-based filtering unavailable`,
          count,
        },
        createdAt: now,
      });
    }
  }
}

/** Which sync is writing, so rows it changes carry its mark (`syncChanges`). */
interface IApplyOpsChangeContext {
  readonly runId: string;
  readonly at: Date;
  /**
   * False on a source's first sync: everything it reads is new to Scholarmancy, not new at
   * school, so rows are not marked "new" (changes to rows already there still are).
   */
  readonly markNew: boolean;
}

/** The change fields to `$set` for an upsert, or none when nothing a parent cares about changed. */
function changeFieldsFor(
  context: IApplyOpsChangeContext | undefined,
  change: IRowChange | null
): Partial<ISyncChangeFields> {
  if (context === undefined || change === null) return {};
  if (change.kind === 'new' && !context.markNew) return {};
  return syncChangeFields(change, context.runId, context.at);
}

/** A row's record as it stood, or undefined when there was no live row (a new item). */
function liveRecord(existing: Document | null): Record<string, unknown> | undefined {
  if (existing === null || existing['deletedAt'] != null) return undefined;
  return (existing['record'] as Record<string, unknown> | undefined) ?? {};
}

/** The grading period a grade snapshot names (`termName`, `termStart`, `termEnd`), when it names one. */
function historyTermFields(rec: Record<string, unknown> | undefined): {
  termName?: string;
  termStart?: string;
  termEnd?: string;
} {
  const text = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 40) : undefined;
  const termName = text(rec?.['termName']);
  const termStart = text(rec?.['termStart']);
  const termEnd = text(rec?.['termEnd']);
  return {
    ...(termName !== undefined ? { termName } : {}),
    ...(termStart !== undefined ? { termStart } : {}),
    ...(termEnd !== undefined ? { termEnd } : {}),
  };
}

/** Semester / exam / final marks a grade snapshot carries (`periodGrades`), cleaned and capped. */
function historyPeriodGrades(rec: Record<string, unknown> | undefined): {
  periodGrades?: Record<string, string>;
} {
  const raw = rec?.['periodGrades'];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [label, value] of Object.entries(raw as Record<string, unknown>).slice(0, 8)) {
    if (typeof value !== 'string' || value.trim() === '' || label.length > 8) continue;
    out[label] = value.trim().slice(0, 12);
  }
  return Object.keys(out).length > 0 ? { periodGrades: out } : {};
}

async function applyOps(params: {
  readonly database: Db;
  readonly userId: string;
  readonly sourceId?: string;
  readonly ops: readonly ISlcDeltaOp[];
  readonly change?: IApplyOpsChangeContext;
}): Promise<void> {
  const assetRepo = params.sourceId ? new AssetRepository(params.database) : null;

  for (const op of params.ops) {
    const collectionName = ENTITY_COLLECTION_MAP[op.entity];
    if (!collectionName) continue;

    const collection = params.database.collection(collectionName);
    const key = op.key;

    const baseFilter = {
      userId: params.userId,
      provider: key.provider,
      adapterId: key.adapterId,
      externalId: key.externalId,
      studentExternalId: key.studentExternalId ?? null,
      institutionExternalId: key.institutionExternalId ?? null,
      courseExternalId: key.courseExternalId ?? null,
      termExternalId: key.termExternalId ?? null,
    };

    const commonFields = {
      observedAt: new Date(op.observedAt),
      updatedAt: new Date(),
    };

    if (op.op === 'delete') {
      let materialTitleForLog: string | undefined;
      if (op.entity === 'courseMaterial') {
        const existingDoc = await collection.findOne(baseFilter);
        const rec = existingDoc?.['record'] as Record<string, unknown> | undefined;
        materialTitleForLog =
          (rec?.['title'] as string) || (key.externalId as string) || 'Course material';
      }
      await collection.updateOne(
        baseFilter,
        { $set: { ...commonFields, deletedAt: new Date(op.observedAt) } },
        { upsert: true }
      );
      if (
        assetRepo &&
        params.sourceId &&
        ENTITIES_WITH_ASSETS.includes(op.entity as (typeof ENTITIES_WITH_ASSETS)[number])
      ) {
        if (op.entity === 'course') {
          await assetRepo.softDeleteByCourse(params.userId, params.sourceId, key.externalId);
        } else {
          await assetRepo.softDeleteByEntity(
            params.userId,
            params.sourceId,
            op.entity,
            key.externalId
          );
        }
      }
      if (op.entity === 'courseMaterial' && materialTitleForLog) {
        const activityColl = params.database.collection(ACTIVITY_LOG_COLLECTION);
        await activityColl.insertOne({
          userId: params.userId,
          studentExternalId: key.studentExternalId ?? undefined,
          courseExternalId: key.courseExternalId ?? undefined,
          eventType: 'material_removed',
          title: materialTitleForLog,
          metadata: { externalId: key.externalId, type: 'course_material' },
          occurredAt: new Date(op.observedAt),
          provider: key.provider,
          adapterId: key.adapterId,
        });
      }
    } else {
      if (op.entity === 'assignment' && op.record) {
        const record = op.record as Record<string, unknown>;
        const existing = await collection.findOne(baseFilter);
        const prev = (existing?.['record'] as Record<string, unknown> | undefined) ?? {};
        const gradeRelevant = (
          r: Record<string, unknown>
        ): {
          status: unknown;
          pointsEarned: unknown;
          pointsPossible: unknown;
          percentScore: unknown;
          letterGrade: unknown;
          teacherFeedback: unknown;
        } => ({
          status: r['status'],
          pointsEarned: r['pointsEarned'],
          pointsPossible: r['pointsPossible'],
          percentScore: r['percentScore'],
          letterGrade: r['letterGrade'],
          teacherFeedback: r['teacherFeedback'],
        });
        const prevGrade = gradeRelevant(prev);
        const nextGrade = gradeRelevant(record);
        const changed =
          prevGrade.status !== nextGrade.status ||
          prevGrade.pointsEarned !== nextGrade.pointsEarned ||
          prevGrade.pointsPossible !== nextGrade.pointsPossible ||
          prevGrade.percentScore !== nextGrade.percentScore ||
          prevGrade.letterGrade !== nextGrade.letterGrade ||
          prevGrade.teacherFeedback !== nextGrade.teacherFeedback;

        const historyEntry = {
          observedAt: op.observedAt,
          status: record['status'] ?? prev['status'],
          pointsEarned: record['pointsEarned'],
          pointsPossible: record['pointsPossible'],
          percentScore: record['percentScore'],
          letterGrade: record['letterGrade'],
          teacherFeedback: record['teacherFeedback'],
        };

        // What changed that a parent cares about (new, missing, grade, ...). A re-observation
        // that changes nothing leaves the row's last change mark as it was.
        const changeFields = changeFieldsFor(
          params.change,
          assignmentChange(liveRecord(existing), record)
        );

        if (changed) {
          const updateWithHistory = {
            $set: {
              ...baseFilter,
              ...commonFields,
              ...changeFields,
              deletedAt: null,
              record: op.record,
            },
            $push: { _history: { $each: [historyEntry], $slice: -100 } },
          };
          await collection.updateOne(baseFilter, updateWithHistory as never, { upsert: true });
        } else {
          await collection.updateOne(
            baseFilter,
            {
              $set: {
                ...baseFilter,
                ...commonFields,
                ...changeFields,
                deletedAt: null,
                record: op.record,
              },
            },
            { upsert: true }
          );
        }
      } else if (op.entity === 'courseMaterial' && op.record) {
        const existing = await collection.findOne(baseFilter);
        const record = op.record as Record<string, unknown>;
        // Preserve LLM/vision-derived fields when the incoming op doesn't provide them.
        // These fields are set by post-processing (Layers 3+4) and would be lost if
        // overwritten with undefined on every sync.
        if (existing) {
          const prev = (existing['record'] as Record<string, unknown>) ?? {};
          // eslint-disable-next-line max-depth
          if (!record['assignmentExternalId'] && prev['assignmentExternalId']) {
            record['assignmentExternalId'] = prev['assignmentExternalId'];
          }
          // eslint-disable-next-line max-depth
          if (!record['extractedText'] && prev['extractedText']) {
            record['extractedText'] = prev['extractedText'];
          }
        }
        const title =
          (record['title'] as string) ?? (key.externalId as string) ?? 'Course material';
        const activityColl = params.database.collection(ACTIVITY_LOG_COLLECTION);
        if (existing) {
          await collection.updateOne(
            baseFilter,
            {
              $set: {
                ...baseFilter,
                ...commonFields,
                deletedAt: null,
                record,
              },
            },
            { upsert: true }
          );
          const prev = (existing['record'] as Record<string, unknown>) ?? {};
          const changed =
            prev['title'] !== record['title'] ||
            prev['type'] !== record['type'] ||
            (prev['courseExternalId'] as string) !== (record['courseExternalId'] as string);
          // eslint-disable-next-line max-depth
          if (changed) {
            await activityColl.insertOne({
              userId: params.userId,
              studentExternalId: key.studentExternalId ?? undefined,
              courseExternalId: key.courseExternalId ?? undefined,
              eventType: 'material_updated',
              title,
              metadata: {
                externalId: key.externalId,
                type: record['type'],
                fileName: record['fileName'],
              },
              occurredAt: new Date(op.observedAt),
              provider: key.provider,
              adapterId: key.adapterId,
            });
          }
        } else {
          await collection.updateOne(
            baseFilter,
            {
              $set: {
                ...baseFilter,
                ...commonFields,
                deletedAt: null,
                record: op.record,
              },
              $setOnInsert: { createdAt: new Date() },
            },
            { upsert: true }
          );
          await activityColl.insertOne({
            userId: params.userId,
            studentExternalId: key.studentExternalId ?? undefined,
            courseExternalId: key.courseExternalId ?? undefined,
            eventType: 'material_added',
            title,
            metadata: {
              externalId: key.externalId,
              type: record['type'],
              fileName: record['fileName'],
            },
            occurredAt: new Date(op.observedAt),
            provider: key.provider,
            adapterId: key.adapterId,
          });
        }

        // Post-commit vision runs in runVisionDescribeByContentHash (deduped by content hash).
      } else if (op.entity === 'gradeSnapshot' && op.record) {
        // A course grade: mark it when it is new or moved (and which way).
        const existing = await collection.findOne(baseFilter);
        const changeFields = changeFieldsFor(
          params.change,
          gradeSnapshotChange(liveRecord(existing), op.record as Record<string, unknown>)
        );
        await collection.updateOne(
          baseFilter,
          {
            $set: {
              ...baseFilter,
              ...commonFields,
              ...changeFields,
              deletedAt: null,
              record: op.record,
            },
          },
          { upsert: true }
        );
      } else {
        await collection.updateOne(
          baseFilter,
          { $set: { ...baseFilter, ...commonFields, deletedAt: null, record: op.record } },
          { upsert: true }
        );
      }

      if (op.entity === 'gradeSnapshot' && op.op === 'upsert') {
        const rec = op.record as Record<string, unknown> | undefined;
        const pct = rec?.['percentGrade'] as number | undefined;
        if (pct != null) {
          const historyDate = (rec?.['asOfDate'] as string) || op.observedAt.split('T')[0];
          await params.database.collection('slc_grade_history').updateOne(
            {
              userId: params.userId,
              provider: key.provider,
              courseExternalId: key.courseExternalId ?? key.externalId,
              studentExternalId: key.studentExternalId ?? null,
              date: historyDate,
            },
            {
              $set: {
                userId: params.userId,
                provider: key.provider,
                adapterId: key.adapterId,
                courseExternalId: key.courseExternalId ?? key.externalId,
                studentExternalId: key.studentExternalId ?? null,
                date: historyDate,
                percentGrade: pct,
                letterGrade: (rec?.['letterGrade'] as string) || undefined,
                sourceType: (rec?.['sourceType'] as string) || undefined,
                ...historyTermFields(rec),
                ...historyPeriodGrades(rec),
                observedAt: new Date(op.observedAt),
                updatedAt: new Date(),
              },
              $setOnInsert: { createdAt: new Date() },
            },
            { upsert: true }
          );
        }
      }
    }
  }
}

export function ingestV1Router(config: IIngestV1RouterConfig): Router {
  const router = express.Router();

  const authService = new AuthService(config.database, config.jwtSecret);
  const connectorJwtSecret = config.connectorJwtSecret ?? config.jwtSecret;
  const connectorTokenService = new ConnectorTokenService(connectorJwtSecret);
  const connectorAuth = connectorAuthMiddleware(connectorTokenService, {
    database: config.database,
  });

  const deviceRepo = new IngestDeviceAuthRepository(config.database);
  const sourceRepo = new IngestSourceRepository(config.database);
  const runRepo = new IngestRunRepository(config.database);
  const studentRepo = new StudentRepository(config.database);

  if (connectorJwtSecret) {
    router.use('/ai', createScraperAssistRouter({ database: config.database, connectorJwtSecret }));
  }

  // --- Device auth (public start/poll; approve requires user JWT) ---

  router.post(
    '/device/start',
    asyncHandler(async (_req: Request, res: Response) => {
      const deviceCode = randomUUID();
      const userCode = randomUserCode();
      const expiresAt = new Date(Date.now() + 15 * 60_000);

      const created = await deviceRepo.createPending({ deviceCode, userCode, expiresAt });
      res.status(200).json({
        success: true,
        deviceCode: created.deviceCode,
        userCode: created.userCode,
        verificationUrl: '/connector/activate',
        expiresInSeconds: 15 * 60,
        intervalSeconds: 2,
      });
    })
  );

  router.post(
    '/device/poll',
    asyncHandler(async (req: Request, res: Response) => {
      const deviceCode = (req.body?.deviceCode as string | undefined) ?? '';
      if (!deviceCode) {
        throw new ValidationError('Missing deviceCode');
      }

      const result = await deviceRepo.deliverTokenOnce(deviceCode);
      if (result.status === 'expired') {
        throw new NotFoundError('Device code expired or not found');
      }

      res.status(200).json({
        success: true,
        status: result.status,
        connectorToken: result.token,
      });
    })
  );

  router.post(
    '/device/approve',
    authMiddleware(authService),
    requireParent,
    asyncHandler(async (req: Request, res: Response) => {
      const userCode = (req.body?.userCode as string | undefined) ?? '';
      const userId = (req as unknown as { userId?: string }).userId ?? '';
      if (!userCode) {
        throw new ValidationError('Missing userCode');
      }
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      const pending = await deviceRepo.findPendingByUserCode(userCode);
      if (!pending) {
        throw new NotFoundError('User code not found or expired');
      }
      const minted = await mintConnectorTokenForDevice({
        database: config.database,
        connectorTokenService,
        userId,
        deviceId: pending.deviceCode,
      });
      const ok = await deviceRepo.approveByUserCode(userCode, userId, minted.token);
      if (!ok) {
        throw new NotFoundError('User code not found or expired');
      }

      res.status(200).json({ success: true });
    })
  );

  // --- Connector-authenticated ingestion endpoints ---

  router.get(
    '/connector/students',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const userId = req.connectorUserId ?? '';
      const students = await studentRepo.findByUserId(userId);
      const result = await Promise.all(
        students.map(async (student) => {
          const idStr = student._id?.toString() ?? '';
          const ownerUserId = student.dataUserId();
          const dataSources: Array<{
            sourceId: string;
            provider: string;
            displayName: string;
            portalBaseUrl?: string;
          }> = [];
          for (const ds of student.dataSources) {
            const ingestSource = await sourceRepo.findByUserIdAndSourceId(ownerUserId, ds.id);
            if (ingestSource) {
              dataSources.push({
                sourceId: ds.id,
                provider: ingestSource.provider,
                displayName: ingestSource.displayName,
                portalBaseUrl: ingestSource.portalBaseUrl,
              });
            }
          }
          return {
            id: idStr,
            name: student.name,
            externalId: student.studentId ?? idStr,
            grade: student.grade,
            dataSources,
          };
        })
      );
      res.status(200).json(result);
    })
  );

  router.get(
    '/sources',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const userId = req.connectorUserId ?? '';
      const sources = await sourceRepo.listByUserId(userId);
      res.status(200).json({ success: true, sources });
    })
  );

  router.get(
    '/selector-patches',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const portalHost =
        typeof req.query['portalHost'] === 'string' ? req.query['portalHost'].trim() : '';
      if (!portalHost) {
        throw new ValidationError('Missing portalHost query parameter');
      }
      const body = await listServedSelectorPatchesForHost(config.database, portalHost);
      res.status(200).json(body);
    })
  );

  // Stored credentials never leave the server; portal logins live on the parent's device.
  router.get('/sources/:sourceId/credentials', connectorAuth, (_req, res: Response) => {
    res.status(410).json({
      success: false,
      error:
        'Stored credentials are not returned by the server. Use the mobile app, browser extension, or local CLI to manage school portal credentials.',
    });
  });

  router.post(
    '/sources',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const userId = req.connectorUserId ?? '';
      const { sourceId, provider, adapterId, displayName, portalBaseUrl } = req.body ?? {};
      if (!sourceId || !provider || !adapterId || !displayName) {
        throw new ValidationError('Missing required fields');
      }

      const stored = await sourceRepo.upsert({
        userId,
        sourceId,
        provider,
        adapterId,
        displayName,
        portalBaseUrl,
      });

      res
        .status(200)
        .json({ success: true, source: stored } satisfies IIngestSourceRegisterResponse);
    })
  );

  router.post(
    '/runs',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const actorUserId = req.connectorUserId ?? '';
      const { sourceId, clientMeta, runId: clientRunId } = req.body ?? {};
      if (!sourceId) {
        throw new ValidationError('Missing sourceId');
      }

      const dataUserId = await resolveDataUserId(config.database, actorUserId, sourceId);
      const lastCursor = await runRepo.findLastCommittedCursor(dataUserId, sourceId);
      const runId =
        typeof clientRunId === 'string' && clientRunId.length > 0 ? clientRunId : randomUUID();
      const meta =
        clientMeta && typeof clientMeta === 'object' && !Array.isArray(clientMeta)
          ? (clientMeta as Record<string, string>)
          : null;
      const initialStep = parseIngestRunStep(req.body?.step);
      await runRepo.startRun({
        userId: dataUserId,
        actorUserId,
        sourceId,
        runId,
        lastCursor,
        clientMeta: meta,
        ...(initialStep !== null ? { initialStep } : {}),
      });

      res.status(200).json({
        success: true,
        runId,
        mode: 'delta',
        lastCursor,
      } satisfies IIngestRunStartResponse);
    })
  );

  router.post(
    '/runs/:runId/trace',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const actorUserId = req.connectorUserId ?? '';
      const runId = req.params['runId'];
      if (!runId) {
        throw new ValidationError('Missing runId');
      }
      const step = parseIngestRunStep(req.body?.step);
      if (step === null) {
        throw new ValidationError('Invalid trace step');
      }
      const existingRun = await runRepo.findByRunId(runId);
      if (!existingRun) {
        throw new NotFoundError('Run not found');
      }
      assertIngestRunActor(existingRun, actorUserId);
      const runDataUserId = existingRun.userId.toString();
      const traceStats = parseIngestRunStats(req.body?.stats);
      const traceWarnings = parseOptionalStringArray(req.body?.warnings);
      await runRepo.appendTraceStep(runDataUserId, runId, {
        step,
        ...(traceStats !== undefined ? { stats: traceStats } : {}),
        ...(traceWarnings !== undefined ? { warnings: traceWarnings } : {}),
      });
      res.status(200).json({ success: true } satisfies IIngestRunTraceResponse);
    })
  );

  router.post(
    '/runs/:runId/envelope',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const actorUserId = req.connectorUserId ?? '';
      const runId = req.params['runId'];
      if (!runId) {
        throw new ValidationError('Missing runId');
      }
      const envelope = normalizeEnvelopeAdapterIds(req.body as ISlcIngestEnvelopeV1);

      const v = validateEnvelope(envelope);
      if (!v.valid) {
        throw new ValidationError(v.error ?? 'Invalid envelope');
      }
      if (envelope.run.runId !== runId) {
        throw new ValidationError('runId mismatch');
      }

      const runRecord = await runRepo.findByRunId(runId);
      if (!runRecord) {
        throw new NotFoundError('Run not found');
      }
      assertIngestRunActor(runRecord, actorUserId);
      assertRunStatus(runRecord, ['started']);

      // Resolve the owner's userId from the ops' studentExternalId.
      const firstStudentExtId = envelope.ops.find(
        (op) => typeof op.key?.studentExternalId === 'string'
      )?.key?.studentExternalId;
      const dataUserId = await resolveDataUserId(
        config.database,
        actorUserId,
        envelope.source?.sourceId,
        firstStudentExtId
      );

      const envelopeSourceId = envelope.source?.sourceId ?? '';
      try {
        await assertIngestBindingsForOps({
          database: config.database,
          userId: dataUserId,
          sourceId: envelopeSourceId,
          ops: envelope.ops,
        });
      } catch (err) {
        if (err instanceof IngestMissingBindingError && !ingestRequiresBindings()) {
          // Existing sources have no bindings yet (no backfill), and installed app builds
          // and the desktop CLI do not create them. Warn until INGEST_REQUIRE_BINDINGS=true.
          logger.warn(
            { runId: req.params['runId'], sourceId: envelopeSourceId },
            'Ingest without a portal-account binding (allowed: INGEST_REQUIRE_BINDINGS off)'
          );
        } else if (err instanceof IngestMissingBindingError) {
          res.status(422).json({
            success: false,
            error: err.message,
            code: INGEST_MISSING_BINDING_CODE,
          });
          return;
        } else {
          throw err;
        }
      }

      try {
        await assertIngestWithinStudentPlanLimit(config.database, dataUserId, envelope.ops);
      } catch (err) {
        if (err instanceof IngestStudentPlanLimitError) {
          res.status(403).json({
            success: false,
            error: err.message,
            code: INGEST_PLAN_LIMIT_CODE,
            currentPlan: err.currentPlan,
            maxStudents: err.maxStudents,
            currentCount: err.currentCount,
          });
          return;
        }
        throw err;
      }

      const prepared = await prepareIngestOps({
        ops: envelope.ops,
        mode: resolveEnrichOpsMode(config.enrichOpsMode),
        revalidate: (ops) => validateEnvelope({ ...envelope, ops }),
      });
      logger.info(
        {
          runId,
          enrichOpsMode: prepared.mode,
          enrichPatchCount: prepared.patchCount,
          enrichApplied: prepared.applied,
          enrichFailed: prepared.failed,
          clientEnrichmentSource: envelope.run.meta?.['enrichmentSource'] ?? 'none',
        },
        'ingest envelope enrichment'
      );

      const envelopeSource = envelope.source?.sourceId;
      const appliedAt = config.clock?.() ?? new Date();
      await applyOps({
        database: config.database,
        userId: dataUserId,
        sourceId: envelopeSource,
        ops: prepared.ops,
        change: {
          runId,
          at: appliedAt,
          markNew:
            envelopeSource !== undefined &&
            envelopeSource !== '' &&
            (await runRepo.hasCommittedRunBefore(dataUserId, envelopeSource, runId)),
        },
      });

      // Reminders keep their own times; one that would run before this sync has landed and
      // been joined waits a quiet window (the workers hold it further while the react waits).
      await scheduleGuidanceJobsFromOps({
        queue: config.queue,
        database: config.database,
        userId: dataUserId,
        timezone: envelope.run.timezone,
        ops: prepared.ops,
        now: appliedAt,
        notBefore: new Date(
          appliedAt.getTime() + resolveIngestReactTiming(config.reactTiming).quietMs
        ),
      });

      await logDataQuality({
        database: config.database,
        userId: dataUserId,
        ops: prepared.ops,
      });

      const sourceId = envelope.source?.sourceId ?? '';
      if (sourceId) {
        await attachStudentDataSourcesFromBindings({
          database: config.database,
          userId: dataUserId,
          sourceId,
          ops: prepared.ops,
          provider: envelope.run?.provider ?? 'unknown',
          adapterId: envelope.run?.adapterId ?? 'unknown',
          portalBaseUrl: envelope.source?.portalBaseUrl,
        });

        // Ensure the ingest source metadata is stored under the owner's partition
        // (important when a co-parent registers the source under their own userId).
        if (dataUserId !== actorUserId) {
          await sourceRepo.upsert({
            userId: dataUserId,
            sourceId,
            provider: envelope.run?.provider ?? 'unknown',
            adapterId: envelope.run?.adapterId ?? 'unknown',
            displayName: envelope.source?.portalBaseUrl ?? sourceId,
            portalBaseUrl: envelope.source?.portalBaseUrl,
          });
        }
      }
      const preparedEnvelope = { ...envelope, ops: prepared.ops };
      const coverageSnapshot = computeRunCoverage(prepared.ops);
      const warningLines = warningsFromFullValidation(preparedEnvelope);
      const runStats = statsFromEnvelope(preparedEnvelope);
      const markedUploaded = await runRepo.markUploaded(dataUserId, runId, {
        coverage: coverageSnapshot,
        warnings: [...warningLines],
        stats: runStats,
        opCount: prepared.ops.length,
      });
      if (!markedUploaded) {
        throw new ConflictError('Run is not in a valid state for this request');
      }
      res
        .status(200)
        .json({ success: true, accepted: true } satisfies IIngestEnvelopeAcceptResponse);
    })
  );

  router.post(
    '/runs/:runId/complete',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const actorUserId = req.connectorUserId ?? '';
      const runId = req.params['runId'];
      if (!runId) {
        throw new ValidationError('Missing runId');
      }

      // Look up the run (which is stored under dataUserId/owner) by runId only.
      const existingRun = await runRepo.findByRunId(runId);
      if (!existingRun) {
        throw new NotFoundError('Run not found');
      }
      // Verify the actor initiated this run or is the owner.
      assertIngestRunActor(existingRun, actorUserId);
      const runDataUserId = existingRun.userId.toString();

      const status = (req.body?.status as string | undefined) ?? 'success';
      if (status === 'failed') {
        if (existingRun.status === 'failed' || existingRun.status === 'committed') {
          throw new ConflictError('Run is not in a valid state for this request');
        }
        const error =
          typeof req.body?.error === 'string' && req.body.error.length > 0
            ? req.body.error
            : 'Run failed';
        const failureContext = parseFailureContext(req.body?.context);
        const failed = await runRepo.failRun({
          userId: runDataUserId,
          runId,
          error,
          ...(failureContext !== undefined ? { failureContext } : {}),
        });
        if (!failed) {
          throw new ConflictError('Run is not in a valid state for this request');
        }
        const srcId = existingRun.sourceId;
        if (srcId) {
          await syncStudentDataSourcesAfterIngestFailure({
            database: config.database,
            dataUserId: runDataUserId,
            sourceId: srcId,
            runId,
            error,
          });
        }
        res.status(200).json({ success: true, committed: false, failed: true, error });
        return;
      }

      if (existingRun.status !== 'uploaded') {
        throw new ConflictError('Run is not in a valid state for this request');
      }

      const cursor = req.body?.cursor as { type: 'opaque'; value: string } | undefined;
      const bodyCoverage = parseOptionalCoverage(req.body?.coverage);
      const bodyWarnings = parseOptionalStringArray(req.body?.warnings);
      const committed = await runRepo.commitRun({
        userId: runDataUserId,
        runId,
        newCursor: cursor ?? null,
        ...(bodyCoverage !== undefined ? { coverage: bodyCoverage } : {}),
        ...(bodyWarnings !== undefined ? { warnings: bodyWarnings } : {}),
      });
      if (!committed) {
        throw new ConflictError('Run is not in a valid state for this request');
      }
      // Stamp lastSyncedAt on the data source
      const committedRun = await runRepo.findByUserIdAndRunId(runDataUserId, runId);
      if (committedRun?.sourceId) {
        await sourceRepo.updateLastSyncedAt(runDataUserId, committedRun.sourceId);
        const committedAt = committedRun.committedAt ?? new Date();
        await syncStudentDataSourcesAfterIngestSuccess({
          database: config.database,
          dataUserId: runDataUserId,
          sourceId: committedRun.sourceId,
          runId,
          committedAt,
          coverage: committedRun.coverage,
          opCount: committedRun.opCount,
          actorUserId: existingRun.actorUserId?.toString() ?? actorUserId,
        });

        const skeletonHash = parseOptionalSkeletonHash(req.body?.skeletonHash);
        const coverageForRepair = committedRun.coverage ?? undefined;
        const source = await sourceRepo.findByUserIdAndSourceId(
          runDataUserId,
          committedRun.sourceId
        );
        if (skeletonHash && coverageForRepair && source?.portalBaseUrl) {
          await recordRepairCandidatesFromCoverage({
            database: config.database,
            portalBaseUrl: source.portalBaseUrl,
            recipeId: source.adapterId,
            skeletonHash,
            coverage: coverageForRepair,
          });
        }
        const appliedPatchId =
          typeof req.body?.appliedSelectorPatchId === 'string'
            ? req.body.appliedSelectorPatchId.trim()
            : '';
        if (appliedPatchId && coverageForRepair) {
          const servedRepo = new ServedSelectorPatchRepository(config.database);
          const served = await servedRepo.findByPatchId(appliedPatchId);
          if (served) {
            await recordSelectorPatchVerification({
              database: config.database,
              patchId: appliedPatchId,
              key: {
                portalHost: served.portalHost,
                recipeId: served.recipeId,
                step: served.step,
                skeletonHash: served.skeletonHash,
                gapKind: served.gapKind,
              },
              coverage: coverageForRepair,
            });
          }
        }
      }
      // The account reacts (join/AI step, then missing-work alerts and their messages) once,
      // after every source of this sync has landed: each run pushes the account's one react
      // job back until the runs stop landing (capped). On a source's first successful sync
      // its backlog is recorded without messaging anyone.
      const baseline = await alertBaselineForRun({
        runRepo,
        sourceRepo,
        userId: runDataUserId,
        runId,
      });
      let budgetNotice: readonly string[] | undefined;
      if (config.queue) {
        const timing = resolveIngestReactTiming(config.reactTiming);
        const item: IIngestReactBatchItem = {
          runId,
          ...(baseline !== undefined
            ? {
                baseline: {
                  provider: baseline.provider,
                  ...(baseline.studentExternalIds !== undefined
                    ? { studentExternalIds: [...baseline.studentExternalIds] }
                    : {}),
                },
              }
            : {}),
        };
        const queued = await config.queue.addDebounced({
          type: INGEST_REACT_JOB_TYPE,
          name: INGEST_REACT_JOB_NAME,
          key: ingestReactJobKey(runDataUserId),
          data: { userId: runDataUserId },
          item,
          quietMs: timing.quietMs,
          maxWaitMs: timing.maxWaitMs,
          ...(config.clock !== undefined ? { now: config.clock() } : {}),
        });
        // The last react's AI step hit the relay budget (sticky until one gets through).
        if (queued.data['aiBudgetHitAt'] instanceof Date) {
          budgetNotice = [ERROR_CODES.AI_BUDGET];
        }
        logger.info(
          {
            runId,
            reactJobId: queued.jobId,
            reactAt: queued.scheduledFor.toISOString(),
            queuedBehindRun: queued.isQueuedBehindRun,
          },
          'ingest: account reacts after the joined view'
        );
      } else {
        // No queue to wait on: react now, in the same order the react job does.
        const post = await runPostIngestStep({
          database: config.database,
          userId: runDataUserId,
          assetStore: config.assetStore,
        });
        if (post.aiBudgetHit) budgetNotice = [ERROR_CODES.AI_BUDGET];
        await generateAlertsFromIngestedAssignments({
          database: config.database,
          userId: runDataUserId,
          baseline,
        });
      }
      res.status(200).json({
        success: true,
        committed: true,
        newCursor: cursor ?? null,
        derivedAlertsQueued: true,
        ...(budgetNotice !== undefined ? { codes: budgetNotice } : {}),
      } satisfies IIngestRunCompleteResponse);
    })
  );

  router.post(
    '/runs/:runId/skeletons',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const actorUserId = req.connectorUserId ?? '';
      const runId = req.params['runId'];
      if (!runId) {
        throw new ValidationError('Missing runId');
      }
      const body = req.body as IIngestRunSkeletonUploadRequest;
      if (
        !body ||
        typeof body.step !== 'string' ||
        !body.step ||
        typeof body.skeleton !== 'string' ||
        typeof body.sha256 !== 'string' ||
        typeof body.byteLength !== 'number' ||
        typeof body.capturedAt !== 'string'
      ) {
        throw new ValidationError('Invalid skeleton payload');
      }
      if (body.sha256.length < 32) {
        throw new ValidationError('Invalid skeleton sha256');
      }
      const store = config.assetStore;
      if (!store) {
        throw new ValidationError('Skeleton storage is not configured');
      }

      const existingRun = await runRepo.findByRunId(runId);
      if (!existingRun) {
        throw new NotFoundError('Run not found');
      }
      const runActorUserId = existingRun.actorUserId?.toString() ?? existingRun.userId.toString();
      const runDataUserId = existingRun.userId.toString();
      if (runActorUserId !== actorUserId && runDataUserId !== actorUserId) {
        throw new AuthenticationError('Not authorized to upload skeleton for this run');
      }

      const encrypted = encryptRunSkeleton(
        JSON.stringify({
          step: body.step,
          capturedAt: body.capturedAt,
          pagePath: body.pagePath,
          skeleton: body.skeleton,
          byteLength: body.byteLength,
          sha256: body.sha256,
          truncated: body.truncated,
        })
      );
      if (!encrypted) {
        throw new ValidationError('Skeleton encryption is not configured');
      }

      const safeStep = body.step.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
      const storageKey = `skeletons/${runDataUserId}/${runId}/${safeStep}-${body.sha256.slice(0, 12)}.json.enc`;
      const blob = JSON.stringify(encrypted);
      const blobBytes = Buffer.from(blob, 'utf8');
      await store.put(storageKey, Readable.from(blobBytes), {
        contentType: 'application/json',
        contentLength: blobBytes.length,
      });

      const skeletonRepo = new RunSkeletonRepository(config.database);
      const saved = await skeletonRepo.insert({
        userId: runDataUserId,
        runId,
        step: body.step,
        sha256: body.sha256,
        storageKey,
        byteLength: body.byteLength,
      });

      res.status(200).json({
        success: true,
        storageKey,
        expiresAt: saved.expiresAt.toISOString(),
      } satisfies IIngestRunSkeletonUploadResponse);
    })
  );

  router.post(
    '/validate',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const envelope = req.body as ISlcIngestEnvelopeV1;
      const v = validateEnvelope(envelope);
      if (!v.valid) {
        res
          .status(400)
          .json({ success: false, error: v.error ?? 'Invalid envelope', validated: false });
        return;
      }
      res.status(200).json({ success: true, validated: true });
    })
  );

  return router;
}
