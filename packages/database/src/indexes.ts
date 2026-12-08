import type { Db } from 'mongodb';
import { MESSAGE_RECORD_RETENTION_DAYS } from '@scholaracle/contracts';

/**
 * How long the queue (`jobs`) keeps a job after the time it was due, in seconds.
 *
 * A day covers every retry (the backoff is counted in seconds), leaves a failed job there to
 * be looked at, and matches how long the queue keeps a completed one (`MongoQueue`, on
 * `completedAt`). It is also the limit on how late something can go out after an outage.
 */
export const JOB_RECORD_TTL_SECONDS = 24 * 60 * 60;

interface IIndexDescription {
  readonly name?: string;
  readonly key: Record<string, unknown>;
  readonly expireAfterSeconds?: number;
}

async function dueTimeIndex(database: Db): Promise<IIndexDescription | undefined> {
  const hasQueue = await database.listCollections({ name: 'jobs' }, { nameOnly: true }).hasNext();
  if (!hasQueue) {
    return undefined;
  }
  const indexes: IIndexDescription[] = await database.collection('jobs').indexes();
  return indexes.find((index) => Object.keys(index.key).join(',') === 'scheduledFor');
}

/**
 * How many seconds after its due time the database removes a queue job, as the database has
 * it now. `null` when nothing removes one (no queue yet, or an index with no limit).
 */
export async function jobRecordTtlSeconds(database: Db): Promise<number | null> {
  return (await dueTimeIndex(database))?.expireAfterSeconds ?? null;
}

/**
 * Has the database remove a queue job a day after it was due.
 *
 * The index used to be created with `expireAfterSeconds: 0`, which is right for an
 * `expiresAt` field and wrong here: `scheduledFor` is when a job is due, so the database
 * removed every job within a minute of that moment. A job the workers had not picked up by
 * then was lost, a job being sent lost its record (so a failure could not be retried), and a
 * failed job left nothing to look at.
 *
 * Databases that exist have the old index, and `createIndex` refuses to change the options
 * of an index that is already there, so it is changed in place.
 */
async function ensureJobRecordTtl(database: Db): Promise<void> {
  const jobs = database.collection('jobs');
  const existing = await dueTimeIndex(database);
  if (existing?.expireAfterSeconds === JOB_RECORD_TTL_SECONDS) {
    return;
  }
  if (existing !== undefined && typeof existing.expireAfterSeconds === 'number') {
    await database.command({
      collMod: 'jobs',
      index: { keyPattern: { scheduledFor: 1 }, expireAfterSeconds: JOB_RECORD_TTL_SECONDS },
    });
    return;
  }
  if (existing?.name !== undefined) {
    // An index with no limit at all. Not every server version can add one in place.
    await jobs.dropIndex(existing.name);
  }
  await jobs.createIndex({ scheduledFor: 1 }, { expireAfterSeconds: JOB_RECORD_TTL_SECONDS });
}

/**
 * Rows written before message rows expired get the same limit: a year after they were
 * written. Only rows with no `expiresAt` are touched, so after the first run this matches
 * nothing (the TTL index answers the query).
 */
export async function backfillCommunicationLogExpiry(database: Db): Promise<number> {
  const result = await database
    .collection('communication_logs')
    .updateMany({ expiresAt: null, createdAt: { $type: 'date' } }, [
      {
        $set: {
          expiresAt: {
            $add: ['$createdAt', MESSAGE_RECORD_RETENTION_DAYS * 24 * 60 * 60 * 1000],
          },
        },
      },
    ]);
  return result.modifiedCount;
}

/**
 * Create all database indexes.
 *
 * @param database - MongoDB database instance
 */
export async function createIndexes(database: Db): Promise<void> {
  // Users collection indexes
  const usersCollection = database.collection('users');
  await usersCollection.createIndex({ email: 1 }, { unique: true });
  await usersCollection.createIndex({ 'devices.pushToken': 1 });
  // One student login per profile. Devices share that user (sparse: parents have no studentId).
  await usersCollection.createIndex({ studentId: 1 }, { unique: true, sparse: true });

  // Students collection indexes
  const studentsCollection = database.collection('students');
  await studentsCollection.createIndex({ userId: 1 });
  await studentsCollection.createIndex({ userId: 1, studentId: 1 }, { unique: true, sparse: true });
  await studentsCollection.createIndex({ 'dataSources.id': 1 });
  await studentsCollection.createIndex({ 'dataSources.pluginId': 1 });
  // Sharing (sharing-spec §4.3): pending invitations by email, and the students of one invite group.
  await studentsCollection.createIndex({ 'sharedWith.email': 1 });
  await studentsCollection.createIndex({ 'sharedWith.inviteGroupId': 1 }, { sparse: true });

  // Sharing rate-limit counters: one row per (scope, UTC day); rows expire an hour after the day ends.
  const sharingRateLimits = database.collection('sharing_rate_limits');
  await sharingRateLimits.createIndex({ key: 1 }, { unique: true });
  await sharingRateLimits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 60 * 60 });

  // Grades collection indexes (if exists)
  const gradesCollection = database.collection('grades');
  await gradesCollection.createIndex({ studentId: 1 });
  await gradesCollection.createIndex({ courseId: 1 });
  await gradesCollection.createIndex({ scrapedAt: -1 });

  // Assignments collection indexes (if exists)
  const assignmentsCollection = database.collection('assignments');
  await assignmentsCollection.createIndex({ studentId: 1 });
  await assignmentsCollection.createIndex({ dueDate: 1 });
  await assignmentsCollection.createIndex({ status: 1 });
  await assignmentsCollection.createIndex({ scrapedAt: -1 });

  // Jobs collection indexes (for MongoQueue)
  const jobsCollection = database.collection('jobs');
  await jobsCollection.createIndex({ status: 1, priority: -1, scheduledFor: 1 });
  await ensureJobRecordTtl(database);
  await jobsCollection.createIndex({ createdAt: 1 });

  // Admin users collection indexes
  const adminUsersCollection = database.collection('admin_users');
  await adminUsersCollection.createIndex({ email: 1 }, { unique: true });
  await adminUsersCollection.createIndex({ role: 1 });
  await adminUsersCollection.createIndex({ isActive: 1 });

  // Audit logs collection indexes
  const auditLogsCollection = database.collection('audit_logs');
  await auditLogsCollection.createIndex({ adminUserId: 1, timestamp: -1 });
  await auditLogsCollection.createIndex({ action: 1, timestamp: -1 });
  await auditLogsCollection.createIndex({ entityType: 1, entityId: 1 });

  // Subscriptions collection indexes
  const subscriptionsCollection = database.collection('subscriptions');
  await subscriptionsCollection.createIndex({ userId: 1 }, { unique: true });
  await subscriptionsCollection.createIndex({ status: 1 });
  await subscriptionsCollection.createIndex({ plan: 1 });
  await subscriptionsCollection.createIndex({ currentPeriodEnd: 1 });

  // Payments collection indexes
  const paymentsCollection = database.collection('payments');
  await paymentsCollection.createIndex({ userId: 1, createdAt: -1 });
  await paymentsCollection.createIndex({ status: 1 });
  await paymentsCollection.createIndex({ storePaymentId: 1 });

  // Communication logs collection indexes
  const communicationLogsCollection = database.collection('communication_logs');
  await communicationLogsCollection.createIndex({ userId: 1, createdAt: -1 });
  await communicationLogsCollection.createIndex({ channel: 1, status: 1 });
  await communicationLogsCollection.createIndex({ providerId: 1 });
  // "Messages to you": a person's own messages, newest first.
  await communicationLogsCollection.createIndex({ recipientUserId: 1, createdAt: -1 });
  // A message row (its body included) is kept for MESSAGE_RECORD_RETENTION_DAYS.
  await communicationLogsCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await backfillCommunicationLogExpiry(database);

  const smsConsents = database.collection('sms_consents');
  await smsConsents.createIndex({ phoneE164: 1, purpose: 1 }, { unique: true });

  const consents = database.collection('consents');
  await consents.createIndex({ userId: 1, purpose: 1 }, { unique: true });

  const smsContactOptInInvites = database.collection('sms_contact_optin_invites');
  await smsContactOptInInvites.createIndex({ token: 1 }, { unique: true });
  await smsContactOptInInvites.createIndex({ studentId: 1, contactEmail: 1, createdAt: -1 });

  // Alerts collection indexes (if not already created)
  const alertsCollection = database.collection('alerts');
  await alertsCollection.createIndex({ userId: 1, createdAt: -1 });
  await alertsCollection.createIndex({ acknowledged: 1 });

  // SLC (Scholaracle Local Connector) collections
  const slcDeviceAuth = database.collection('slc_device_auth');
  await slcDeviceAuth.createIndex({ deviceCode: 1 }, { unique: true });
  await slcDeviceAuth.createIndex({ userCode: 1 }, { unique: true });
  await slcDeviceAuth.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  const slcDevices = database.collection('slc_devices');
  await slcDevices.createIndex({ userId: 1, deviceId: 1 }, { unique: true });
  await slcDevices.createIndex({ activeJti: 1 });

  const slcSources = database.collection('slc_sources');
  await slcSources.createIndex({ userId: 1, sourceId: 1 }, { unique: true });
  await slcSources.createIndex({ userId: 1, updatedAt: -1 });

  const slcPortalAccounts = database.collection('slc_portal_accounts');
  await slcPortalAccounts.createIndex({ userId: 1, portalAccountId: 1 }, { unique: true });
  await slcPortalAccounts.createIndex(
    { userId: 1, provider: 1, institutionExternalId: 1 },
    { unique: true }
  );

  const slcBindings = database.collection('slc_bindings');
  await slcBindings.createIndex({ userId: 1, sourceId: 1 }, { unique: true });
  await slcBindings.createIndex({ userId: 1, studentId: 1 });
  await slcBindings.createIndex({ userId: 1, portalAccountId: 1 });

  const slcRuns = database.collection('slc_runs');
  await slcRuns.createIndex({ userId: 1, runId: 1 }, { unique: true });
  await slcRuns.createIndex({ userId: 1, sourceId: 1, committedAt: -1 });
  try {
    await slcRuns.dropIndex('runId_1');
  } catch {
    /* legacy non-unique index may be absent or already replaced */
  }
  await slcRuns.createIndex({ runId: 1 }, { unique: true });
  await slcRuns.createIndex({ status: 1, startedAt: 1 });

  const slcRunSkeletons = database.collection('slc_run_skeletons');
  await slcRunSkeletons.createIndex({ userId: 1, runId: 1, createdAt: -1 });
  await slcRunSkeletons.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  const repairCandidates = database.collection('repair_candidates');
  await repairCandidates.createIndex(
    { portalHost: 1, recipeId: 1, step: 1, skeletonHash: 1, gapKind: 1 },
    { unique: true }
  );

  const repairProposals = database.collection('repair_proposals');
  await repairProposals.createIndex({ candidateId: 1, createdAt: -1 });

  const servedSelectorPatches = database.collection('served_selector_patches');
  await servedSelectorPatches.createIndex({ patchId: 1 }, { unique: true });
  await servedSelectorPatches.createIndex({ portalHost: 1, status: 1, servedAt: -1 });

  const syncRequests = database.collection('sync_requests');
  await syncRequests.createIndex({ syncRequestId: 1 }, { unique: true });
  await syncRequests.createIndex({ studentId: 1, sourceId: 1, createdAt: -1 });
  await syncRequests.createIndex({ requestedByUserId: 1, fulfilledAt: 1, createdAt: -1 });

  // Agenda overrides (snooze)
  const agendaOverrides = database.collection('agenda_overrides');
  await agendaOverrides.createIndex(
    { userId: 1, itemType: 1, itemKey: 1, scope: 1 },
    { unique: true }
  );
  await agendaOverrides.createIndex({ userId: 1, snoozedUntil: 1 });

  const courseTutorialOverrides = database.collection('course_tutorial_overrides');
  await courseTutorialOverrides.createIndex(
    { userId: 1, studentId: 1, mergedCourseId: 1 },
    { unique: true }
  );

  // Refresh tokens (TTL for automatic cleanup)
  const refreshTokensCollection = database.collection('refresh_tokens');
  await refreshTokensCollection.createIndex({ tokenHash: 1 }, { unique: true });
  await refreshTokensCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await refreshTokensCollection.createIndex({ familyId: 1 });

  // Admin revoked tokens (TTL for automatic cleanup)
  const adminRevokedTokens = database.collection('admin_revoked_tokens');
  await adminRevokedTokens.createIndex({ jti: 1 }, { unique: true });
  await adminRevokedTokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  // Admin MFA pending tokens (TTL for automatic cleanup)
  const adminMFATokens = database.collection('admin_mfa_tokens');
  await adminMFATokens.createIndex({ mfaToken: 1 }, { unique: true });
  await adminMFATokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  // Admin step-up challenges (TTL for automatic cleanup)
  const adminStepUpChallenges = database.collection('admin_step_up_challenges');
  await adminStepUpChallenges.createIndex({ stepUpId: 1 }, { unique: true });
  await adminStepUpChallenges.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  // Admin password reset tokens (TTL for automatic cleanup)
  const adminPasswordResetTokens = database.collection('admin_password_reset_tokens');
  await adminPasswordResetTokens.createIndex({ token: 1 });
  await adminPasswordResetTokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  // Sessions (multi-device session management)
  const sessionsCollection = database.collection('sessions');
  await sessionsCollection.createIndex({ userId: 1, userType: 1 });
  await sessionsCollection.createIndex({ refreshTokenFamilyId: 1 });
  await sessionsCollection.createIndex({ revokedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 }); // 30 days after revoke

  // OAuth accounts (provider + providerAccountId unique)
  const oauthAccountsCollection = database.collection('oauth_accounts');
  await oauthAccountsCollection.createIndex(
    { provider: 1, providerAccountId: 1 },
    { unique: true }
  );
  await oauthAccountsCollection.createIndex({ userId: 1 });

  // SLC entity collection indexes (used by grades endpoint, materials, digest)
  const slcAssignments = database.collection('slc_assignments');
  await slcAssignments.createIndex({
    userId: 1,
    deletedAt: 1,
    studentExternalId: 1,
    institutionExternalId: 1,
  });
  await slcAssignments.createIndex({ userId: 1, deletedAt: 1, studentId: 1 });
  await slcAssignments.createIndex({ userId: 1, courseExternalId: 1 });

  const slcGradeSnapshots = database.collection('slc_grade_snapshots');
  await slcGradeSnapshots.createIndex({
    userId: 1,
    deletedAt: 1,
    studentExternalId: 1,
    institutionExternalId: 1,
  });
  await slcGradeSnapshots.createIndex({ userId: 1, deletedAt: 1, studentId: 1 });

  const slcCourseMaterials = database.collection('slc_course_materials');
  await slcCourseMaterials.createIndex({
    userId: 1,
    deletedAt: 1,
    studentExternalId: 1,
    institutionExternalId: 1,
  });
  await slcCourseMaterials.createIndex({
    userId: 1,
    deletedAt: 1,
    courseExternalId: 1,
    'record.assignmentExternalId': 1,
  });

  const slcCourses = database.collection('slc_courses');
  await slcCourses.createIndex({ userId: 1, externalId: 1 });

  const slcAcademicTerms = database.collection('slc_academic_terms');
  await slcAcademicTerms.createIndex({ userId: 1, deletedAt: 1 });

  const slcGradeHistory = database.collection('slc_grade_history');
  await slcGradeHistory.createIndex({ userId: 1, studentExternalId: 1, date: 1 });
  await slcGradeHistory.createIndex({ userId: 1, courseExternalId: 1, date: 1 });

  const slcAssets = database.collection('slc_assets');
  await slcAssets.createIndex({ userId: 1, entityType: 1, entityExternalId: 1 });
  await slcAssets.createIndex({ userId: 1, sourceId: 1, contentHash: 1 });

  const slcComments = database.collection('slc_assignment_comments');
  await slcComments.createIndex({ userId: 1, assignmentExternalId: 1, deletedAt: 1 });
  await slcComments.createIndex({ authorUserId: 1 });

  const sourceInvites = database.collection('source_invites');
  await sourceInvites.createIndex({ tokenHash: 1 }, { unique: true });
  await sourceInvites.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await sourceInvites.createIndex({
    userId: 1,
    'payload.studentId': 1,
    'payload.provider': 1,
    'payload.institutionExternalId': 1,
    consumedAt: 1,
  });

  const slcExternalIdAliases = database.collection('slc_external_id_aliases');
  await slcExternalIdAliases.createIndex({ alias: 1, kind: 1 }, { unique: true });

  const studentMagicTokens = database.collection('student_magic_tokens');
  await studentMagicTokens.createIndex({ tokenHash: 1 }, { unique: true });
  await studentMagicTokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await studentMagicTokens.createIndex({ userId: 1, usedAt: 1 });

  // The daily text summary: one row per person.
  await database.collection('text_summary_state').createIndex({ userId: 1 }, { unique: true });

  // Escalation texts for serious missing work: events (TTL) and one claim per person, child, day.
  const escalationEvents = database.collection('missing_escalation_events');
  await escalationEvents.createIndex({ createdAt: 1 });
  await escalationEvents.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  const escalationClaims = database.collection('missing_escalation_claims');
  await escalationClaims.createIndex({ userId: 1, studentId: 1, day: 1 }, { unique: true });
  await escalationClaims.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  // Why each alert was sent, held, kept for a digest or skipped, per person and channel (60 days).
  const decisions = database.collection('notification_decisions');
  await decisions.createIndex({ studentId: 1, at: -1 });
  await decisions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  // Short personal links in texts (/s/<code>): looked up by code, removed by the database after
  // their 30 days, and deleted with the recipient's account.
  const shortLinks = database.collection('short_links');
  await shortLinks.createIndex({ code: 1 }, { unique: true });
  await shortLinks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await shortLinks.createIndex({ recipientUserId: 1 });

  // Student "Need help": one student_needs_help alert per assignment per 24 h (student review §3.2)
  const studentHelpRequests = database.collection('student_help_requests');
  await studentHelpRequests.createIndex(
    { studentId: 1, assignmentExternalId: 1 },
    { unique: true }
  );

  // Weekly review: one send per (student, ISO week); the unique index is the idempotency guard
  // across worker ticks and restarts (student review §3.3, R4).
  const weeklyReviewSends = database.collection('weekly_review_sends');
  await weeklyReviewSends.createIndex({ studentId: 1, weekKey: 1 }, { unique: true });

  // eslint-disable-next-line no-console
  console.log('Database indexes created successfully');
}
