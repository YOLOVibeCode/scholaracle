import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { ObjectId, type Db } from 'mongodb';
import {
  StudentRepository,
  IngestSourceRepository,
  IngestRunRepository,
  SlcBindingRepository,
  PortalAccountRepository,
  AlertRepository,
  UserRepository,
  CourseTutorialOverrideRepository,
  collapseSkywardMissingRows,
  latestCommittedRunIds,
  syncChangeMarkOf,
  type ISyncChangeMarkFields,
  getCurrentSemesterStart,
  isPastTermSkywardWork,
  stillCountsAsMissing,
  accountTexts,
  accountTextsOn,
  effectiveOwnerAlertPrefs,
  ownerTextsOffAfterSave,
  effectiveSharedAlertPrefs,
  sharedTextsOffAfterSave,
  type IAccountTexts,
  type IDataSource,
  type IDataSourceCredentials,
  type IStudentData,
  type Student,
} from '@scholaracle/database';
import {
  GradeRiskService,
  resolveLlmConfig,
  resolveStudentTimeZone,
  slcQueryForChild,
  slcRowsOfChildren,
  buildAlertSmsBody,
  TermSummaryTemplate,
} from '@scholaracle/agents';
import {
  AuthenticationError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type IActionAsset,
  type IActionItem,
  type IActionBucket,
  type IActionBoardResponse,
  type ICourseGradeChangeMark,
  type GradeChangeDirection,
  type SyncChangeKind,
  type IStudentListItem,
  type ISharingPendingInvite,
  type ISharingPerson,
  type IStudentGradesResponse,
  type ICourseTermGrade,
  type ICoursePeriodGrade,
  type ITermSummarySettings,
  type TermSummaryTextStyle,
  TERM_SUMMARY_TEXT_STYLES,
  AlertType,
  PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID,
  type ISchoolMessageAttachment,
  type IStudentSchoolMessagesResponse,
  type ISourceListItem,
  type ITriggerSyncResponse,
  type IStudentMaterialsResponse,
  type ISlcCourse,
  effectiveDueAt,
  uniqueSourceDisplayNames,
} from '@scholaracle/contracts';
import { isThinGrade } from './thinGrade';
import { dueTermSummaries } from '../ingest/v1/termSummaries';
import type { IAuthenticatedRequest } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { studentPlanLimitRefusal } from '../../services/billing/studentPlanLimit';
import type { IEmailTransferConfirmationSender } from '../../services/EmailTransferConfirmationSender';
import { mergeCourses, type ISourceCourse } from '@scholaracle/connector';
import { encryptCredentials } from '../../utils/credentialsCipher';
import {
  addSourceSchema,
  updateSourceSchema,
  credentialsSchema,
  patchCourseTutorialSchema,
} from './schemas';
import { validateGradeHistoryQuery } from './gradeHistoryQueryValidator';
import { serializeIngestRunListItem } from './ingestRunSerialize';
import { checkAiRateLimit, recordAiUsage } from '../../services/ai-rate-limit';
import { hasServerAiConsentForAll } from '../../services/consent/serverAiConsent';
import { signAssetUrl } from '../../services/assets/signedUrl';
import { resolveApiBaseUrl, signOwnAssetAttachments } from './attachmentSigning';
import { loadStudentMaterials } from '../../services/materials/loadStudentMaterials';
import { buildMergedCourseScheduleMaps } from '../../services/courses/courseScheduleForGrades';
import { adoptJoinedTutorialOverrides } from '../../services/courses/adoptJoinedTutorialOverrides';
import { StudentProvisioner } from '../../services/provision/StudentProvisioner';
import { MongoStudentLoginAudit } from '../../services/provision/MongoStudentLoginAudit';
import { registerStudentLoginRoutes } from './studentLogin';
import type { IMagicLinkSender } from '../../services/provision/MagicLinkSender';
import { registerNudgeRoutes } from './nudge';
import type { ISharingEmailSender } from '../../services/sharing/SharingInviteEmailSender';
import {
  SharingService,
  parseChannels,
  parseSharingInviteBody,
} from '../../services/sharing/SharingService';
import { createSharingAuditRecorder } from '../../services/sharing/sharingAudit';
import { getUserEmail, getUserId, requireOwnEmail } from '../../services/sharing/sharingIdentity';
import { inviterIdFor, inviterNameMap } from '../../services/sharing/inviterNames';
import { acceptedSharedWith, declinedSharedWith } from '../../services/sharing/sharedWithOps';
import {
  ownerAlertPrefsAfterPatch,
  parseAlertTypesPatch,
  parseDeliveryPatch,
  withAlertTypes,
  withDelivery,
  withTextsOff,
  type IOwnerAlertPrefsPatch,
} from './contactAlertTypes';
import { toIsoDate } from '../studio/studioTaskClassify';
import { HELP_FIELDS_UNSET } from '../studio/studentHelpRequests';
import { listStudentAlerts } from '../../services/alerts/alertInbox';
import { textsPromptUrlFor } from '../../services/textsPrompt';

export interface IStudentsRouterConfig {
  readonly database: Db;
  readonly baseUrl?: string;
  /** JWT secret for signing asset download URLs. */
  readonly jwtSecret?: string;
  /** Sender for the two confirmation mails of a shared adult's email transfer. */
  readonly emailTransferConfirmation?: IEmailTransferConfirmationSender;
  /**
   * The process-wide SharingService (built once in server.ts and shared with /api/sharing).
   * When absent (tests), the router builds one from `sharingEmailSender` and `baseUrl`.
   */
  readonly sharing?: SharingService;
  /** Sender for sharing invitations and owner notices; used only when `sharing` is absent. */
  readonly sharingEmailSender?: ISharingEmailSender;
  /**
   * What sends a parent's nudge to the student. Without one the nudge route answers 503
   * rather than recording a nudge that goes nowhere.
   */
  readonly nudgeSink?: import('@scholaracle/interfaces').INotificationSink;
  /** Optional sender for magic login links (email + SMS). */
  readonly magicLinkSender?: IMagicLinkSender;
  /** Request clock for the action board's due-soon and overdue checks. Tests inject it. */
  readonly clock?: () => Date;
}

// Action-board wire types live in @scholaracle/contracts (types/api/actionBoard.ts).
// Re-exported here for backwards compatibility with existing importers.
export type { IActionAsset, IActionItem, IActionBucket, IActionBoardResponse };

/** Assignment status for workflow (aligns with ICourseAssignment). */
export type WorkflowAssignmentStatus =
  | 'missing'
  | 'submitted'
  | 'graded'
  | 'late'
  | 'unknown'
  | 'not_started'
  | 'in_progress'
  | 'excused'
  | 'pending';

export interface IWorkflowAssignment {
  readonly externalId: string;
  readonly title: string;
  readonly dueAt?: string;
  readonly assignedAt?: string;
  readonly status: WorkflowAssignmentStatus;
  readonly category?: string;
  readonly pointsPossible?: number;
  readonly pointsEarned?: number;
  readonly percentScore?: number;
  readonly letterGrade?: string;
  readonly isLate: boolean;
  readonly isMissing: boolean;
  readonly isOverdue: boolean;
  readonly isUpcoming: boolean;
  readonly courseExternalId: string;
  readonly courseName: string;
  readonly courseGrade?: number;
  readonly courseLetterGrade?: string;
  readonly teacherFeedback?: string;
  readonly submittedAt?: string;
  readonly gradedAt?: string;
  readonly studentNote?: string;
  readonly studentStatus?: string;
}

export interface IAssignmentWorkflowResponse {
  readonly studentId: string;
  readonly studentName: string;
  readonly assignments: readonly IWorkflowAssignment[];
  readonly summary: {
    readonly total: number;
    readonly missing: number;
    readonly late: number;
    readonly graded: number;
    readonly upcoming: number;
  };
}

export interface IAssignmentHistoryEntry {
  readonly observedAt: string;
  readonly status: string;
  readonly pointsEarned?: number;
  readonly pointsPossible?: number;
  readonly percentScore?: number;
  readonly letterGrade?: string;
  readonly teacherFeedback?: string;
}

export interface IAssignmentHistoryResponse {
  readonly externalId: string;
  readonly title: string;
  readonly courseName: string;
  readonly history: readonly IAssignmentHistoryEntry[];
}

export type ActivityEventType =
  | 'grade_change'
  | 'material_added'
  | 'material_removed'
  | 'material_updated'
  | 'alert_created'
  | 'comment_added'
  | 'grade_snapshot';

export interface IActivityEvent {
  readonly id: string;
  readonly eventType: ActivityEventType;
  readonly occurredAt: string;
  readonly courseExternalId?: string;
  readonly courseName?: string;
  readonly assignmentExternalId?: string;
  readonly assignmentTitle?: string;
  readonly title: string;
  readonly description?: string;
  readonly severity?: 'positive' | 'negative' | 'neutral' | 'info';
  readonly metadata?: Record<string, unknown>;
}

export interface IActivityTimelineResponse {
  readonly studentId: string;
  readonly events: readonly IActivityEvent[];
  readonly hasMore: boolean;
}

// Identity helpers (getUserId / getUserEmail / requireOwnEmail) live in
// services/sharing/sharingIdentity.ts and are shared with /api/sharing.

/** Projection of a student for the list, create and update responses. */
/**
 * One row of GET /api/students. `inviterNames` (user id → display name) comes from
 * `inviterNameMap` so a list of shared students costs one lookup per distinct inviter.
 */
function toStudentListItem(
  student: Student,
  userId: string,
  inviterNames: ReadonlyMap<string, string> = new Map()
): IStudentListItem {
  const inviterId = inviterIdFor(student, userId);
  const inviterName = inviterId ? inviterNames.get(inviterId) : undefined;
  return {
    id: student._id?.toString() ?? '',
    userId: student.userId.toString(),
    name: student.name,
    grade: student.grade,
    studentId: student.studentId,
    stats: student.stats
      ? { ...student.stats, lastUpdated: student.stats.lastUpdated?.toISOString() }
      : undefined,
    access: student.accessFor(userId) ?? 'member',
    peopleCount: student.peopleCount(),
    ...(inviterId
      ? { invitedBy: { userId: inviterId, ...(inviterName ? { name: inviterName } : {}) } }
      : {}),
  };
}

/** Term summaries as delivery reads them: on unless turned off, text lists movers unless `all`. */
function effectiveTermSummary(settings: ITermSummarySettings | undefined): {
  enabled: boolean;
  textStyle: TermSummaryTextStyle;
} {
  return {
    enabled: settings?.enabled !== false,
    textStyle: settings?.textStyle === 'all' ? 'all' : 'movers',
  };
}

function percentToLetter(pct: number): string {
  if (pct >= 93) return 'A';
  if (pct >= 90) return 'A-';
  if (pct >= 87) return 'B+';
  if (pct >= 83) return 'B';
  if (pct >= 80) return 'B-';
  if (pct >= 77) return 'C+';
  if (pct >= 73) return 'C';
  if (pct >= 70) return 'C-';
  if (pct >= 67) return 'D+';
  if (pct >= 63) return 'D';
  if (pct >= 60) return 'D-';
  return 'F';
}

function trendFromScores(
  recentPossible: number,
  recentEarned: number,
  olderPossible: number,
  olderEarned: number
): 'improving' | 'stable' | 'declining' {
  if (recentPossible <= 0 || olderPossible <= 0) return 'stable';
  const recentPct = (recentEarned / recentPossible) * 100;
  const olderPct = (olderEarned / olderPossible) * 100;
  const diff = recentPct - olderPct;
  if (diff >= 5) return 'improving';
  if (diff <= -5) return 'declining';
  return 'stable';
}

function riskFromGradeAndMissing(
  grade: number,
  missingCount: number,
  totalAssignments: number
): { level: 'none' | 'low' | 'medium' | 'high' | 'critical'; explanation?: string } {
  const missingRatio = totalAssignments > 0 ? missingCount / totalAssignments : 0;
  if (grade < 60) return { level: 'critical', explanation: 'Grade below 60%' };
  if (grade < 70 || missingRatio > 0.2)
    return {
      level: 'high',
      explanation: missingRatio > 0.2 ? 'Multiple missing assignments' : 'Grade in D range',
    };
  if (grade < 80 || missingRatio > 0.1)
    return {
      level: 'medium',
      explanation: missingRatio > 0.1 ? 'Some missing work' : 'Grade in C range',
    };
  if (missingCount > 0) return { level: 'low', explanation: 'At least one missing assignment' };
  return { level: 'none' };
}

type ActionBoardAssetDoc = {
  assetId?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  entityType?: string;
  contentHash?: string;
  record?: Record<string, unknown>;
};

type ActionBoardAssignmentDoc = {
  externalId?: string;
  record?: Record<string, unknown>;
  studentStatus?: string;
  lastNudgedAt?: Date | string;
};

type BucketId = 'needs_attention' | 'due_soon' | 'in_progress' | 'recently_graded' | 'caught_up';

function buildActionAsset(
  doc: ActionBoardAssetDoc,
  baseUrl: string,
  jwtSecret?: string
): IActionAsset {
  const entityType = (doc.entityType ?? '') as string;
  const matRecord = doc.record as Record<string, unknown> | undefined;
  const materialType =
    entityType === 'courseMaterial'
      ? ((matRecord?.['type'] as string) ?? 'document')
      : 'attachment';
  const aid = (doc.assetId as string) ?? '';
  return {
    assetId: aid,
    fileName: (doc.fileName as string) ?? 'file',
    materialType,
    mimeType: (doc.mimeType as string) ?? 'application/octet-stream',
    fileSize: (doc.fileSize as number) ?? 0,
    downloadUrl:
      baseUrl && aid
        ? jwtSecret
          ? signAssetUrl(baseUrl, aid, jwtSecret)
          : `${baseUrl.replace(/\/$/, '')}/api/assets/${aid}`
        : '',
    ...(doc.contentHash != null && doc.contentHash !== '' ? { contentHash: doc.contentHash } : {}),
  };
}

/** need_help is an open ask; once the portal shows the work in, it is history. */
function asksForHelp(item: IActionItem): boolean {
  return (
    item.studentStatus === 'need_help' && item.status !== 'submitted' && item.status !== 'graded'
  );
}

/**
 * `dueAt` is when the work is due by the shared rule (`effectiveDueAt`), in ms: a portal date
 * with no time of day is due at the end of that day in the family's zone, so it is due soon,
 * not past due, all of that day.
 */
function determineActionBucket(
  item: IActionItem,
  dueAt: number | null,
  assignmentDocs: ActionBoardAssignmentDoc[],
  nowMs: number,
  seventyTwoHoursMs: number,
  sevenDaysMs: number,
  termEndDates?: Map<string, string>,
  semesterStartYmd?: string
): BucketId {
  const doc = assignmentDocs.find((d) => d.externalId === item.assignmentExternalId) as
    ActionBoardAssignmentDoc | undefined;
  const docGradedAt = (doc?.record as Record<string, unknown> | undefined)?.['gradedAt'] as
    string | undefined;
  const gradedAtMs = docGradedAt ? new Date(docGradedAt).getTime() : 0;

  if (item.status === 'missing') {
    // The one missing-work rule the texted summaries count by as well.
    const counts = stillCountsAsMissing(
      {
        assignmentExternalId: item.assignmentExternalId,
        dueAt: item.dueAt,
        termExternalId: item.termExternalId,
      },
      { termEndDates: termEndDates ?? new Map(), semesterStartYmd, now: new Date(nowMs) }
    );
    return counts ? 'needs_attention' : 'caught_up';
  }
  if (item.status === 'late') return 'needs_attention';
  // A student who tapped "Need help" lands here even if the item is merely due soon (R3).
  if (asksForHelp(item)) return 'needs_attention';
  if (item.course.currentGrade != null && item.course.currentGrade < 70) return 'needs_attention';
  if (
    dueAt != null &&
    dueAt - nowMs <= seventyTwoHoursMs &&
    dueAt >= nowMs &&
    item.status !== 'submitted' &&
    item.status !== 'graded'
  )
    return 'due_soon';
  if (item.status === 'graded' && gradedAtMs && nowMs - gradedAtMs <= sevenDaysMs)
    return 'recently_graded';
  if (item.status === 'in_progress' || item.status === 'submitted') return 'in_progress';
  return 'caught_up';
}

/**
 * Create students router.
 *
 * @param config - Router configuration
 * @returns Express router
 */
// eslint-disable-next-line max-lines-per-function, complexity
export function studentsRouter(config: IStudentsRouterConfig): Router {
  const router = Router();
  const recordSharingEvent = createSharingAuditRecorder(config.database);
  const studentRepository = new StudentRepository(config.database);
  const ingestSourceRepository = new IngestSourceRepository(config.database);
  const bindingRepository = new SlcBindingRepository(config.database);
  // Sources are listed from portal-account bindings (#93), but a binding can exist
  // before the first ingest adds the source to student.dataSources. Accept either, or
  // the runs routes 404 a source the list just returned and the app dashboard fails.
  const studentHasSource = async (
    student: { dataSources: readonly { id?: string }[]; dataUserId(): string },
    studentId: string,
    sourceId: string
  ): Promise<boolean> => {
    if (student.dataSources.some((ds) => ds.id === sourceId)) return true;
    const bindings = await bindingRepository.findByStudentId(student.dataUserId(), studentId);
    return bindings.some((b) => b.sourceId === sourceId);
  };
  const portalAccountRepository = new PortalAccountRepository(config.database);
  const ingestRunRepository = new IngestRunRepository(config.database);
  const alertRepository = new AlertRepository(config.database);
  const userRepository = new UserRepository(config.database);
  const webOrigin = config.baseUrl ?? process.env['BASE_URL'] ?? 'http://localhost:2800';
  const clock = config.clock ?? ((): Date => new Date());
  // One sharing graph for /contacts, /parents and /api/sharing: server.ts builds it and injects
  // it; a router created without it (tests) builds its own from the same inputs.
  const sharing =
    config.sharing ??
    new SharingService({
      database: config.database,
      baseUrl: webOrigin,
      emailSender: config.sharingEmailSender,
      audit: recordSharingEvent,
    });
  const magicLoginLink = sharing.magicLoginLink;
  const contactSmsOptIn = sharing.contactSmsOptIn;
  registerStudentLoginRoutes(router, {
    studentRepository,
    provisioner: new StudentProvisioner({
      studentRepository,
      userRepository,
      audit: new MongoStudentLoginAudit(config.database),
    }),
    magicLoginLink,
    magicLinkSender: config.magicLinkSender,
  });
  registerNudgeRoutes(router, {
    database: config.database,
    studentRepository,
    userRepository,
    sink: config.nudgeSink,
  });

  /**
   * GET /api/students
   * Get all students for the authenticated user.
   */
  router.get(
    '/',
    asyncHandler(async (req: Request, res: Response) => {
      const authReq = req as IAuthenticatedRequest;
      const userId = authReq.userId;

      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      const students = await studentRepository.findByUserId(userId);
      const inviterNames = await inviterNameMap(
        userRepository,
        students.flatMap((s) => {
          const inviterId = inviterIdFor(s, userId);
          return inviterId ? [inviterId] : [];
        })
      );

      res
        .status(200)
        .json(students.map((student) => toStudentListItem(student, userId, inviterNames)));
    })
  );

  /**
   * GET /api/students/invites/pending
   * List all pending invites for the current user (by email).
   * Must be registered BEFORE /:id to avoid matching "invites" as an id.
   */
  router.get(
    '/invites/pending',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      // The caller's own email only (from the JWT). A query `email` is ignored: it used to let any
      // signed-in user list someone else's invitations and the students' names.
      const email = getUserEmail(req);
      if (email === null) {
        res.status(200).json([]);
        return;
      }

      const students = await studentRepository.findPendingInvites(email);
      const invites = students.flatMap((s): ISharingPendingInvite[] => {
        const sp = s.sharedWith.find((e) => e.email === email && e.status === 'pending');
        if (!sp) return [];
        return [
          {
            studentId: s._id?.toString() ?? '',
            studentName: s.name,
            invitedBy: sp.invitedByUserId ?? s.userId.toString(),
            ...(sp.inviteGroupId ? { inviteGroupId: sp.inviteGroupId } : {}),
            invite: {
              email: sp.email,
              role: sp.role,
              status: 'pending',
              invitedAt: sp.invitedAt.toISOString(),
              isAdmin: sp.isAdmin === true,
            },
          },
        ];
      });

      res.status(200).json(invites);
    })
  );

  // =========================================================================
  // Family & guardians: /:id/contacts is canonical (sharing-spec §4.3).
  // /:id/parents/* further down are thin aliases of these handlers for one release.
  // =========================================================================

  /**
   * GET /api/students/:id/contacts
   * List owner + all contacts with status (consent-first contact list).
   */
  const listContacts = asyncHandler(async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) {
      throw new AuthenticationError('Unauthorized');
    }
    const student = await studentRepository.findById(req.params['id'] ?? '');
    if (!student || !student.hasAccess(userId)) {
      throw new NotFoundError('Student not found');
    }
    const [smsStatuses, owner, accounts] = await Promise.all([
      Promise.all(
        student.sharedWith.map((sp) => contactSmsOptIn.statusFor(student._id!.toString(), sp))
      ),
      // The owner has no sharedWith row: their name and email come from the account.
      userRepository.findById(student.userId.toString()).catch(() => null),
      // An accepted adult's texts follow their own account, as the owner's do.
      Promise.all(
        student.sharedWith.map(async (sp): Promise<IAccountTexts | undefined> => {
          if (sp.status !== 'accepted' || !sp.userId) return undefined;
          const user = await userRepository.findById(sp.userId).catch(() => null);
          return user === null ? undefined : accountTexts(user);
        })
      ),
    ]);
    // Defaults come from the Student model so what people see is what delivery uses.
    const contacts: ISharingPerson[] = [
      {
        userId: student.userId.toString(),
        ...(owner?.email ? { email: owner.email } : {}),
        ...(owner?.name ? { name: owner.name } : {}),
        role: 'parent',
        status: 'accepted',
        isOwner: true,
        isAdmin: true,
        // Shown as delivery reads them: the owner's own account decides whether text is one.
        ...effectiveOwnerAlertPrefs(student.ownerAlertPrefs, { texts: accountTextsOn(owner) }),
      },
      ...student.sharedWith.map((sp, i): ISharingPerson => ({
        userId: sp.userId,
        email: sp.email,
        name: sp.name,
        phone: sp.phone,
        role: sp.role,
        status: sp.status,
        isAdmin: sp.isAdmin ?? false,
        invitedAt: sp.invitedAt?.toISOString?.(),
        acceptedAt: sp.acceptedAt?.toISOString?.(),
        isOwner: false,
        // Shown as delivery reads them: text follows their own account (`effectiveSharedAlertPrefs`).
        ...effectiveSharedAlertPrefs(sp, accounts[i]),
        smsStatus: smsStatuses[i],
        inviteGroupId: sp.inviteGroupId,
        invitedByUserId: sp.invitedByUserId,
      })),
    ];
    res.status(200).json(contacts);
  });
  router.get('/:id/contacts', listContacts);

  /**
   * POST /api/students/:id/contacts
   * Invite one adult to this student: a single-student invite group with one email that carries
   * a working 7-day accept link. An email already invited or accepted here is a 409 (the
   * cross-student POST /api/sharing/invites reports it per student instead).
   */
  const addContact = asyncHandler(async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) {
      throw new AuthenticationError('Unauthorized');
    }
    const student = await studentRepository.findById(req.params['id'] ?? '');
    if (!student) {
      throw new NotFoundError('Student not found');
    }
    if (!student.canAdmin(userId)) {
      throw new ForbiddenError('Only an admin can add contacts');
    }
    const studentId = student._id!.toString();
    const input = parseSharingInviteBody(req.body, [studentId]);
    const outcome = await sharing.invite(req, userId, input);
    const status = outcome.perStudent[0]?.status;
    if (status === 'already_invited' || status === 'already_accepted' || !outcome.contact) {
      throw new ConflictError('This email is already a contact');
    }
    const contact = outcome.contact;
    res.status(201).json({
      success: true,
      message: `Invitation sent to ${input.email}`,
      inviteGroupId: outcome.inviteGroupId,
      invite: { email: contact.email, role: contact.role, status: 'pending' },
      contact: {
        email: contact.email,
        name: contact.name,
        phone: contact.phone,
        role: contact.role,
        status: 'pending',
        isAdmin: contact.isAdmin === true,
        invitedAt: contact.invitedAt.toISOString(),
        receiveAlerts: true,
        alertChannels: contact.alertChannels,
        alertTypes: contact.alertTypes,
        smsStatus: outcome.smsOptInUrl ? 'invited' : 'none',
        inviteGroupId: outcome.inviteGroupId,
      },
      ...(outcome.smsOptInUrl ? { smsOptInUrl: outcome.smsOptInUrl } : {}),
    });
  });
  router.post('/:id/contacts', addContact);

  /**
   * POST /api/students/:id/contacts/accept
   * Accept a pending invite (authenticated user; the JWT email must be the invited one).
   */
  const acceptContact = asyncHandler(async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) {
      throw new AuthenticationError('Unauthorized');
    }
    const normalizedEmail = requireOwnEmail(req, (req.body as { email?: unknown }).email);
    const student = await studentRepository.findById(req.params['id'] ?? '');
    if (!student) {
      throw new NotFoundError('Student not found');
    }
    const updatedShared = acceptedSharedWith(student, normalizedEmail, userId);
    if (!updatedShared) {
      throw new NotFoundError('No pending invite found for this email');
    }
    await studentRepository.update(student._id!, { sharedWith: updatedShared });
    await sharing.invalidateTokens(normalizedEmail, student._id!.toString());
    await recordSharingEvent(req, 'sharing:accept', student._id!.toString(), normalizedEmail);
    res.status(200).json({ success: true, message: 'Invite accepted' });
  });
  router.post('/:id/contacts/accept', acceptContact);

  /**
   * POST /api/students/:id/contacts/decline
   * Decline a pending invite (authenticated user; the JWT email must be the invited one).
   */
  const declineContact = asyncHandler(async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) {
      throw new AuthenticationError('Unauthorized');
    }
    const normalizedEmail = requireOwnEmail(req, (req.body as { email?: unknown }).email);
    const student = await studentRepository.findById(req.params['id'] ?? '');
    if (!student) {
      throw new NotFoundError('Student not found');
    }
    const updatedShared = declinedSharedWith(student, normalizedEmail);
    if (!updatedShared) {
      throw new NotFoundError('No pending invite found for this email');
    }
    await studentRepository.update(student._id!, { sharedWith: updatedShared });
    await sharing.invalidateTokens(normalizedEmail, student._id!.toString());
    await recordSharingEvent(req, 'sharing:decline', student._id!.toString(), normalizedEmail);
    res.status(200).json({ success: true, message: 'Invite declined' });
  });
  router.post('/:id/contacts/decline', declineContact);

  /**
   * PUT /api/students/:id/contacts/:email/admin
   * Promote or demote an accepted adult. Owner or admin only.
   */
  const setContactAdmin = asyncHandler(async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) {
      throw new AuthenticationError('Unauthorized');
    }
    const student = await studentRepository.findById(req.params['id'] ?? '');
    if (!student || !student.hasAccess(userId)) {
      throw new NotFoundError('Student not found');
    }
    if (!student.canAdmin(userId)) {
      throw new ForbiddenError('Only an admin parent can change admin rights');
    }
    const targetEmail = decodeURIComponent(req.params['email'] ?? '')
      .toLowerCase()
      .trim();
    const { isAdmin } = req.body as { isAdmin?: boolean };
    if (typeof isAdmin !== 'boolean') {
      throw new ValidationError('isAdmin (boolean) is required');
    }
    const idx = student.sharedWith.findIndex(
      (sp) => sp.email === targetEmail && sp.status === 'accepted'
    );
    if (idx === -1) {
      throw new NotFoundError('Accepted shared parent not found with that email');
    }
    const updatedShared = [...student.sharedWith];
    updatedShared[idx] = { ...updatedShared[idx]!, isAdmin };
    await studentRepository.update(student._id!, { sharedWith: updatedShared });
    await recordSharingEvent(req, 'sharing:admin_changed', student._id!.toString(), targetEmail, {
      isAdmin,
    });
    if (isAdmin === true) {
      const actor = await userRepository.findById(userId).catch(() => null);
      await sharing.notifyAdminGranted({
        to: targetEmail,
        recipientName: updatedShared[idx]?.name,
        actorName: actor?.name?.trim() || 'A parent',
        studentName: student.name,
      });
    }
    res.status(200).json({
      success: true,
      message: isAdmin
        ? `${targetEmail} has been promoted to admin`
        : `${targetEmail} has been demoted from admin`,
    });
  });
  router.put('/:id/contacts/:email/admin', setContactAdmin);

  /**
   * PUT /api/students/:id/contacts/:email
   * Update contact. Owner/admin: any field. Contact: only receiveAlerts, alertChannels, alertTypes.
   */
  router.put(
    '/:id/contacts/:email',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const targetEmail = decodeURIComponent(req.params['email'] ?? '')
        .toLowerCase()
        .trim();
      let idx = student.sharedWith.findIndex((sp) => sp.email === targetEmail);
      if (idx === -1) {
        // A shared adult editing their own prefs may address the row by their account email
        // while the row still carries the invite address (alias, transfer). Their accepted
        // row is theirs by userId; only the caller's own address unlocks this, so an admin's
        // typo for someone else stays a 404 instead of silently editing the admin's row.
        const caller = await userRepository.findById(userId).catch(() => null);
        if (caller?.email.toLowerCase().trim() === targetEmail) {
          idx = student.sharedWith.findIndex(
            (sp) => sp.status === 'accepted' && sp.userId === userId
          );
        }
      }
      if (idx === -1) {
        throw new NotFoundError('Contact not found');
      }
      const isOwnerOrAdmin = student.canAdmin(userId);
      const isSelf = student.sharedWith[idx]!.userId === userId;
      const body = req.body as {
        name?: string;
        phone?: string;
        role?: string;
        receiveAlerts?: boolean;
        alertChannels?: unknown;
        alertTypes?: unknown;
        weeklyReviewCopy?: unknown;
        delivery?: unknown;
      };
      // Reject unknown channels and deduplicate before anything is stored.
      const alertChannels = parseChannels(body.alertChannels);
      // How this adult hears about this student: absent = unchanged, null = account decides.
      const delivery = parseDeliveryPatch(body.delivery);
      // absent = unchanged, array = set, null = every type again (clears a narrowed list).
      const alertTypes = parseAlertTypesPatch(body.alertTypes);
      // Weekly review copy (student review §3.3 Q2): a boolean or absent, never coerced.
      if (body.weeklyReviewCopy !== undefined && typeof body.weeklyReviewCopy !== 'boolean') {
        throw new ValidationError('weeklyReviewCopy must be a boolean');
      }
      const weeklyReviewCopy = body.weeklyReviewCopy;
      const updatedShared = [...student.sharedWith];
      const current = updatedShared[idx]!;
      // Their texts follow their own account, as the owner's do: leaving text out while it was
      // shown on turns texts off for this student (`textsOff`), the same rule as the owner's.
      const textsOff =
        alertChannels !== undefined && current.status === 'accepted' && current.userId
          ? sharedTextsOffAfterSave(
              current,
              alertChannels,
              accountTexts(await userRepository.findById(current.userId).catch(() => null))
            )
          : current.textsOff === true;
      const prefsPatch = {
        ...(body.receiveAlerts !== undefined && { receiveAlerts: body.receiveAlerts }),
        ...(alertChannels !== undefined && { alertChannels }),
        ...(weeklyReviewCopy !== undefined && { weeklyReviewCopy }),
      };
      const base = withTextsOff(current, textsOff);
      if (isOwnerOrAdmin) {
        updatedShared[idx] = withAlertTypes(
          {
            ...base,
            ...(body.name !== undefined && { name: body.name?.trim() }),
            ...(body.phone !== undefined && { phone: body.phone?.trim() }),
            ...(body.role !== undefined && {
              role: (body.role === 'guardian' || body.role === 'caregiver'
                ? body.role
                : 'parent') as 'parent' | 'guardian' | 'caregiver',
            }),
            ...prefsPatch,
          },
          alertTypes
        );
        updatedShared[idx] = withDelivery(updatedShared[idx]!, delivery);
      } else if (isSelf) {
        updatedShared[idx] = withDelivery(
          withAlertTypes({ ...base, ...prefsPatch }, alertTypes),
          delivery
        );
      } else {
        throw new ForbiddenError('You can only edit your own contact prefs');
      }
      await studentRepository.update(student._id!, { sharedWith: updatedShared });
      const nextContact = updatedShared[idx]!;
      const smsOptInUrl =
        isOwnerOrAdmin && (body.phone !== undefined || body.alertChannels !== undefined)
          ? await contactSmsOptIn.issueIfTexting({
              studentId: student._id!.toString(),
              contactEmail: nextContact.email,
              inviterName: (await userRepository.findById(userId))?.name ?? 'A parent',
              phone: nextContact.phone,
              alertChannels: nextContact.alertChannels,
            })
          : undefined;
      res.status(200).json({ success: true, ...(smsOptInUrl ? { smsOptInUrl } : {}) });
    })
  );

  /**
   * POST /api/students/:id/contacts/:email/magic-link/send
   * canAdmin only: issue a 24h magic link for an accepted or pending-invite contact and send it.
   */
  router.post(
    '/:id/contacts/:email/magic-link/send',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      if (!student.canAdmin(userId)) {
        throw new ForbiddenError('Only an admin can send magic links to contacts');
      }
      if (!magicLoginLink || !config.magicLinkSender) {
        throw new NotFoundError('Magic link delivery is not configured');
      }

      const targetEmail = decodeURIComponent(req.params['email'] ?? '')
        .toLowerCase()
        .trim();
      const contact = student.sharedWith.find((sp) => sp.email === targetEmail);
      if (!contact) {
        throw new NotFoundError('Contact not found');
      }

      const body = req.body as { channel?: unknown; to?: unknown };
      const channel = body.channel;
      const toOverride = typeof body.to === 'string' ? body.to.trim() : undefined;

      if (channel !== 'email' && channel !== 'sms') {
        throw new ValidationError('channel must be "email" or "sms"');
      }

      let to: string;
      if (channel === 'email') {
        to = toOverride ?? contact.email;
      } else {
        to = toOverride ?? contact.phone ?? '';
        if (!to) {
          throw new ValidationError(
            'No phone number available for SMS; provide "to" in the request body'
          );
        }
      }

      const issued = await magicLoginLink.issueForContact(
        student._id!.toString(),
        contact.userId ?? null,
        contact.userId ? null : contact.email
      );

      // The link signs this contact in, wherever it is sent: it is theirs in the history.
      const history = {
        ...(contact.userId ? { recipientUserId: contact.userId } : {}),
        senderUserId: userId,
        studentIds: [student._id!.toString()],
      };
      if (channel === 'email') {
        // The contact's account (or the one with their address): without texts on, the email
        // asks them to add a number and turn texts on.
        const textsSettingsUrl = await textsPromptUrlFor(
          userRepository,
          { userId: contact.userId, email: contact.email },
          webOrigin
        );
        await config.magicLinkSender.sendEmail({
          to,
          loginUrl: issued.loginUrl,
          recipientName: contact.name,
          ...history,
          ...(textsSettingsUrl !== undefined ? { textsSettingsUrl } : {}),
        });
      } else {
        await config.magicLinkSender.sendSms({ to, loginUrl: issued.loginUrl, ...history });
      }

      res.status(200).json({ success: true, expiresAt: issued.expiresAt.toISOString() });
    })
  );

  /**
   * DELETE /api/students/:id/contacts/:email
   * Remove a contact (pending or accepted); their invitation and sign-in links die with it.
   * Owner or admin only. An adult who wants to stop following a student uses
   * POST /api/sharing/leave (owner decision 2026-11-09).
   */
  const removeContact = asyncHandler(async (req: Request, res: Response) => {
    const userId = getUserId(req);
    if (!userId) {
      throw new AuthenticationError('Unauthorized');
    }
    const student = await studentRepository.findById(req.params['id'] ?? '');
    if (!student || !student.hasAccess(userId)) {
      throw new NotFoundError('Student not found');
    }
    const targetEmail = decodeURIComponent(req.params['email'] ?? '')
      .toLowerCase()
      .trim();
    if (!student.canAdmin(userId)) {
      throw new ForbiddenError(
        'Only the account owner or admin can remove contacts. To stop following a student yourself, use Leave.'
      );
    }
    await sharing.removeByAdmin(req, student, targetEmail);
    res.status(200).json({ success: true });
  });
  router.delete('/:id/contacts/:email', removeContact);

  /**
   * POST /api/students/:id/contacts/:email/transfer-email
   * Initiate email transfer for a shared parent contact.
   * Only the shared parent themselves can initiate their own email transfer.
   */
  router.post(
    '/:id/contacts/:email/transfer-email',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const currentEmail = decodeURIComponent(req.params['email'] ?? '')
        .toLowerCase()
        .trim();

      // Find the shared parent entry
      const sharedParent = student.sharedWith.find((sp) => sp.email === currentEmail);
      if (!sharedParent) {
        throw new NotFoundError('Shared parent not found');
      }

      // Only the shared parent themselves can initiate their own transfer
      if (sharedParent.userId !== userId) {
        throw new ForbiddenError('You can only initiate email transfer for your own account');
      }

      const { newEmail } = req.body as { newEmail?: string };
      if (!newEmail || !newEmail.trim()) {
        throw new ValidationError('New email required');
      }

      const normalizedNewEmail = newEmail.trim().toLowerCase();
      if (normalizedNewEmail === currentEmail) {
        throw new ValidationError('New email must be different from current email');
      }

      // Check if new email is already used
      if (student.hasContact(normalizedNewEmail)) {
        throw new ValidationError('New email is already a contact for this student');
      }

      // Generate tokens
      const oldEmailToken = randomUUID();
      const newEmailToken = randomUUID();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1000); // 48 hours

      // Update shared parent with transfer request
      const updatedShared = student.sharedWith.map((sp) =>
        sp.email === currentEmail
          ? {
              ...sp,
              transferRequest: {
                newEmail: normalizedNewEmail,
                initiatedAt: now,
                expiresAt,
                oldEmailToken,
                newEmailToken,
              },
            }
          : sp
      );

      await studentRepository.update(student._id!, { sharedWith: updatedShared });

      // Both addresses get a confirmation mail (if a sender is configured)
      if (config.emailTransferConfirmation) {
        const studentId = student._id!.toString();
        const confirmBaseUrl = `${webOrigin}/dashboard/students/${studentId}/contacts/transfer-confirm`;
        const confirmUrl = (token: string, email: string): string =>
          `${confirmBaseUrl}?token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;

        try {
          await config.emailTransferConfirmation.sendConfirmation({
            to: currentEmail,
            studentName: student.name,
            confirmUrl: confirmUrl(oldEmailToken, currentEmail),
            expiresInHours: 48,
          });
          await config.emailTransferConfirmation.sendConfirmation({
            to: normalizedNewEmail,
            studentName: student.name,
            confirmUrl: confirmUrl(newEmailToken, normalizedNewEmail),
            expiresInHours: 48,
          });
        } catch {
          // Best-effort: transfer is recorded in DB even if emails fail
        }
      }

      res.status(200).json({
        success: true,
        message:
          'Email transfer initiated. Please check both email addresses for confirmation links.',
      });
    })
  );

  /**
   * POST /api/students/:id/contacts/transfer-confirm
   * Confirm email transfer for a shared parent.
   * Body: { token, email } where email is either old or new email
   */
  router.post(
    '/:id/contacts/transfer-confirm',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student) {
        throw new NotFoundError('Student not found');
      }
      if (!student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const { token, email } = req.body as { token?: string; email?: string };
      if (!token || !email) {
        throw new ValidationError('Token and email required');
      }

      const normalizedEmail = email.trim().toLowerCase();

      // Find shared parent with pending transfer
      const sharedParentIdx = student.sharedWith.findIndex(
        (sp) =>
          sp.transferRequest &&
          (sp.email === normalizedEmail || sp.transferRequest.newEmail === normalizedEmail)
      );

      if (sharedParentIdx === -1) {
        throw new NotFoundError('No pending email transfer found');
      }

      const sharedParent = student.sharedWith[sharedParentIdx]!;
      const transfer = sharedParent.transferRequest!;

      // Check expiry
      if (transfer.expiresAt < new Date()) {
        const updatedShared = [...student.sharedWith];
        updatedShared[sharedParentIdx] = { ...sharedParent, transferRequest: undefined };
        await studentRepository.update(student._id!, { sharedWith: updatedShared });
        throw new ValidationError('Transfer request expired');
      }

      // Validate token
      const isOldEmail = normalizedEmail === sharedParent.email;
      const isNewEmail = normalizedEmail === transfer.newEmail;
      const validToken = isOldEmail
        ? token === transfer.oldEmailToken
        : isNewEmail && token === transfer.newEmailToken;

      if (!validToken) {
        throw new ValidationError('Invalid confirmation token');
      }

      // Store confirmation
      const confirmColl = config.database.collection('shared_parent_transfer_confirmations');
      const confirmType = isOldEmail ? 'old' : 'new';
      await confirmColl.updateOne(
        { studentId: student._id!.toString(), email: sharedParent.email, type: confirmType },
        {
          $set: {
            studentId: student._id!.toString(),
            email: sharedParent.email,
            type: confirmType,
            confirmedAt: new Date(),
          },
        },
        { upsert: true }
      );

      // Check if both confirmations exist
      const [oldConfirm, newConfirm] = await Promise.all([
        confirmColl.findOne({
          studentId: student._id!.toString(),
          email: sharedParent.email,
          type: 'old',
        }),
        confirmColl.findOne({
          studentId: student._id!.toString(),
          email: sharedParent.email,
          type: 'new',
        }),
      ]);

      if (oldConfirm && newConfirm) {
        // Both confirmed - complete transfer
        const updatedShared = [...student.sharedWith];
        updatedShared[sharedParentIdx] = {
          ...sharedParent,
          email: transfer.newEmail,
          transferRequest: undefined,
        };
        await studentRepository.update(student._id!, { sharedWith: updatedShared });
        await confirmColl.deleteMany({
          studentId: student._id!.toString(),
          email: sharedParent.email,
        });

        res.status(200).json({
          success: true,
          completed: true,
          message: 'Email transfer completed successfully!',
        });
      } else {
        res.status(200).json({
          success: true,
          completed: false,
          message: `${confirmType === 'old' ? 'Old' : 'New'} email confirmed. Waiting for ${confirmType === 'old' ? 'new' : 'old'} email confirmation.`,
        });
      }
    })
  );

  /**
   * PUT /api/students/:id/owner-alert-prefs
   * The owner's own alert preferences for one student. A patch, like PUT contacts/:email: a
   * field left out keeps what is stored; `alertTypes: null` = every type, `delivery: null` =
   * the owner's account decides.
   */
  router.put(
    '/:id/owner-alert-prefs',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student) {
        throw new NotFoundError('Student not found');
      }
      if (student.userId.toString() !== userId) {
        throw new ForbiddenError('Only the account owner can set owner alert prefs');
      }
      const body = req.body as {
        receiveAlerts?: unknown;
        alertChannels?: unknown;
        alertTypes?: unknown;
        weeklyReviewCopy?: unknown;
        delivery?: unknown;
      };
      // Booleans or absent, never coerced: a stored non-boolean would read as "on".
      for (const key of ['receiveAlerts', 'weeklyReviewCopy'] as const) {
        if (body[key] !== undefined && typeof body[key] !== 'boolean') {
          throw new ValidationError(`${key} must be a boolean`);
        }
      }
      const patch: IOwnerAlertPrefsPatch = {
        receiveAlerts: body.receiveAlerts as boolean | undefined,
        // Same validation as the sharing routes: only email | sms | push, deduplicated.
        alertChannels: parseChannels(body.alertChannels),
        // absent = unchanged, array = exactly these, null = every type again.
        alertTypes: parseAlertTypesPatch(body.alertTypes),
        weeklyReviewCopy: body.weeklyReviewCopy as boolean | undefined,
        // absent = unchanged, 'now' | 'digest' = set, null = the account decides again.
        delivery: parseDeliveryPatch(body.delivery),
      };
      // The owner's texts follow their own account. Leaving text out here turns texts off for
      // this student only while the account has texts on; otherwise text was not on offer.
      const owner = await userRepository.findById(userId).catch(() => null);
      const account = { texts: accountTextsOn(owner) };
      const before = student.ownerAlertPrefs;
      const textsOff = ownerTextsOffAfterSave(before, patch.alertChannels, account);
      const prefs = ownerAlertPrefsAfterPatch(before, patch, textsOff);
      await studentRepository.update(student._id!, { ownerAlertPrefs: prefs });
      // What the owner is told is what delivery will do: the same view as the contacts list.
      res
        .status(200)
        .json({ success: true, ownerAlertPrefs: effectiveOwnerAlertPrefs(prefs, account) });
    })
  );

  /**
   * GET /api/students/:id
   * Get student by ID.
   */
  router.get(
    '/:id',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id } = req.params;
      if (!id) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(id);
      if (!student) {
        throw new NotFoundError('Student not found');
      }
      if (!student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const inviterId = inviterIdFor(student, userId);
      const inviterNames = await inviterNameMap(userRepository, inviterId ? [inviterId] : []);

      res.status(200).json({
        ...toStudentListItem(student, userId, inviterNames),
        stats: student.stats,
        dataSources: student.dataSources,
        alertPreferences: student.alertPreferences,
        alertEmail: student.alertEmail,
        termSummary: effectiveTermSummary(student.termSummary),
      });
    })
  );

  /**
   * PUT /api/students/:id/term-summary
   * End-of-term summaries for this child: on (default) or off, and how much the text lists
   * (`movers`: only classes that moved 10 points or more, the default; `all`: every class).
   * Owner or admin. `textStyle: null` returns to the default.
   */
  router.put(
    '/:id/term-summary',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) throw new AuthenticationError('Unauthorized');
      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student || !student.hasAccess(userId)) throw new NotFoundError('Student not found');
      if (!student.canAdmin(userId)) {
        throw new ForbiddenError('Only account owner or admin can change term summaries');
      }
      const body = req.body as { enabled?: unknown; textStyle?: unknown };
      if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
        throw new ValidationError('enabled must be a boolean');
      }
      if (
        body.textStyle !== undefined &&
        body.textStyle !== null &&
        !TERM_SUMMARY_TEXT_STYLES.includes(body.textStyle as TermSummaryTextStyle)
      ) {
        throw new ValidationError('textStyle must be "movers", "all" or null');
      }
      const before = student.termSummary ?? {};
      const next: ITermSummarySettings = {
        ...(typeof body.enabled === 'boolean'
          ? { enabled: body.enabled }
          : before.enabled !== undefined
            ? { enabled: before.enabled }
            : {}),
        ...(body.textStyle === undefined
          ? before.textStyle !== undefined
            ? { textStyle: before.textStyle }
            : {}
          : body.textStyle === null
            ? {}
            : { textStyle: body.textStyle as TermSummaryTextStyle }),
      };
      await studentRepository.update(student._id!, { termSummary: next });
      res.status(200).json({ success: true, termSummary: effectiveTermSummary(next) });
    })
  );

  /**
   * GET /api/students/:id/term-summary/preview
   * What the next end-of-term messages would say, as the text and the email, built from the
   * data now. Sends nothing and marks nothing as told.
   */
  router.get(
    '/:id/term-summary/preview',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) throw new AuthenticationError('Unauthorized');
      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student || !student.hasAccess(userId)) throw new NotFoundError('Student not found');
      if (!student.canAdmin(userId)) {
        throw new ForbiddenError('Only account owner or admin can preview term summaries');
      }
      const webOrigin = config.baseUrl ?? 'https://scholarmancy.com';
      const due = await dueTermSummaries({
        database: config.database,
        userId: student.dataUserId(),
        student,
        now: new Date(),
        webOrigin,
        isTold: () => Promise.resolve(false),
      });
      const messages = due.map(({ data }) => {
        const email = new TermSummaryTemplate().generate({ relatedData: data } as never);
        return {
          kind: data.kind,
          text: buildAlertSmsBody(
            { triggerType: AlertType.TERM_SUMMARY, triggerData: data, subject: data.textHeadline },
            webOrigin
          ),
          emailSubject: email.subject,
          emailBody: email.body,
        };
      });
      res.status(200).json({
        termSummary: effectiveTermSummary(student.termSummary),
        sends: false,
        messages,
      });
    })
  );

  /**
   * PATCH /api/students/:id/courses/:mergedCourseId/tutorial
   * Parent manual override for tutorial window (survives re-scrape until reset).
   */
  router.patch(
    '/:id/courses/:mergedCourseId/tutorial',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId, mergedCourseId } = req.params;
      if (!studentDbId || !mergedCourseId) {
        throw new ValidationError('Missing student ID or course ID');
      }
      const body = patchCourseTutorialSchema.parse(req.body);
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const repo = new CourseTutorialOverrideRepository(config.database);
      const saved = await repo.upsertManual({
        userId: student.dataUserId(),
        studentId: studentDbId,
        mergedCourseId,
        tutorialWindow: body.tutorialWindow,
      });
      res.status(200).json({
        tutorialWindow: saved.tutorialWindow,
        isTutorialManual: true,
        canResetTutorial: true,
      });
    })
  );

  router.delete(
    '/:id/courses/:mergedCourseId/tutorial',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId, mergedCourseId } = req.params;
      if (!studentDbId || !mergedCourseId) {
        throw new ValidationError('Missing student ID or course ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const repo = new CourseTutorialOverrideRepository(config.database);
      await repo.deleteByStudentAndMergedCourse({
        userId: student.dataUserId(),
        studentId: studentDbId,
        mergedCourseId,
      });
      res.status(200).json({ success: true });
    })
  );

  /**
   * GET /api/students/:id/messages
   * School posts, grade notices, and this child's messages. Staff threads that
   * cannot be tied to one child are included only when the viewer can see every
   * child of the owner.
   */
  router.get(
    '/:id/messages',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId } = req.params;
      if (!studentDbId) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const ownerId = student.dataUserId();
      const rows = await slcRowsOfChildren(config.database, ownerId, [student], [ownerId, userId]);
      const owned = await studentRepository.findByUserId(ownerId);
      const viewerSeesEveryChild =
        owned.length > 0 && owned.every((child) => child.hasAccess(userId));
      if (viewerSeesEveryChild) {
        rows.push({
          userId: ownerId,
          studentExternalId: PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID,
        });
      }
      if (rows.length === 0) {
        const empty: IStudentSchoolMessagesResponse = {
          studentId: studentDbId,
          messages: [],
        };
        res.status(200).json(empty);
        return;
      }
      const docs = await config.database
        .collection('slc_messages')
        .find({ deletedAt: null, $or: rows })
        .sort({ observedAt: -1 })
        .limit(200)
        .toArray();
      const messages = docs.map((doc) => {
        const record = (doc['record'] as Record<string, unknown> | undefined) ?? {};
        const observed =
          doc['observedAt'] instanceof Date
            ? doc['observedAt'].toISOString()
            : typeof doc['observedAt'] === 'string'
              ? doc['observedAt']
              : undefined;
        const rawAtts = record['attachments'];
        const attachments: ISchoolMessageAttachment[] | undefined = Array.isArray(rawAtts)
          ? rawAtts.flatMap((item): ISchoolMessageAttachment[] => {
              if (!item || typeof item !== 'object') return [];
              const att = item as Record<string, unknown>;
              const name = typeof att['name'] === 'string' ? att['name'] : '';
              if (!name) return [];
              const url = typeof att['url'] === 'string' ? att['url'] : undefined;
              return url !== undefined ? [{ name, url }] : [{ name }];
            })
          : undefined;
        return {
          id: String(doc['externalId'] ?? doc['_id'] ?? ''),
          subject: String(record['subject'] ?? ''),
          body: String(record['body'] ?? ''),
          senderName: String(record['senderName'] ?? ''),
          sentAt: String(record['sentAt'] ?? observed ?? ''),
          category: typeof record['category'] === 'string' ? record['category'] : undefined,
          provider: typeof doc['provider'] === 'string' ? doc['provider'] : undefined,
          observedAt: observed,
          attachments,
        };
      });
      const payload: IStudentSchoolMessagesResponse = { studentId: studentDbId, messages };
      res.status(200).json(payload);
    })
  );

  /**
   * GET /api/students/:id/grades
   * Get per-course grades and assignment breakdown for a student.
   */
  // eslint-disable-next-line complexity
  router.get(
    '/:id/grades',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId } = req.params;
      // Filter to current grading period by default; pass ?currentOnly=false to show all
      const currentOnly = req.query['currentOnly'] !== 'false';
      const attachmentBaseUrl = resolveApiBaseUrl(config.baseUrl);
      if (!studentDbId) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const dataUserId = student.dataUserId();
      const studentDbIdStr = student._id?.toString() ?? '';
      const assignmentsColl = config.database.collection('slc_assignments');
      const coursesColl = config.database.collection('slc_courses');
      const termsColl = config.database.collection('slc_academic_terms');
      const gradeSnapshotsColl = config.database.collection('slc_grade_snapshots');

      // studentId is either plain "avery-sample" (new) or legacy "institution:student"
      const rawStudentId = student.studentId ?? '';
      const legacyParts = rawStudentId.split(':', 2);
      const studentExternalId = legacyParts.length === 2 ? legacyParts[1]! : rawStudentId;

      // Collect all institutionExternalId values from the student's data sources
      const institutionIds = (student.dataSources ?? [])
        .map((ds) => ds.institutionExternalId ?? ds.baseUrl)
        .filter((v): v is string => Boolean(v));

      // Build query that spans ALL data sources for this student
      const studentOrClauses: Record<string, unknown>[] = [{ studentId: studentDbIdStr }];
      if (institutionIds.length > 0) {
        for (const instId of institutionIds) {
          studentOrClauses.push({ studentExternalId, institutionExternalId: instId });
        }
      } else if (studentExternalId) {
        studentOrClauses.push({ studentExternalId });
      }
      const assignmentFilter: Record<string, unknown> = {
        userId: dataUserId,
        deletedAt: null,
        $or: studentOrClauses,
      };

      const studentScopeFilter: Record<string, unknown> = {
        userId: dataUserId,
        deletedAt: null,
        $or: studentOrClauses,
      };
      const materialsColl = config.database.collection('slc_course_materials');
      const [rawAssignmentDocs, termDocs, gradeSnapshotDocs, materialDocs, latestRuns] =
        await Promise.all([
          assignmentsColl
            .find(assignmentFilter)
            .project({
              userId: 1,
              adapterId: 1,
              studentExternalId: 1,
              observedAt: 1,
              courseExternalId: 1,
              externalId: 1,
              'record.title': 1,
              'record.dueAt': 1,
              'record.status': 1,
              'record.pointsPossible': 1,
              'record.pointsEarned': 1,
              'record.termExternalId': 1,
              'record.attachments': 1,
              'record.category': 1,
              'record.letterGrade': 1,
              provider: 1,
              sourceId: 1,
              changedRunId: 1,
              changeKind: 1,
            })
            .toArray(),
          termsColl
            .find({ userId: dataUserId, deletedAt: null })
            .project({
              externalId: 1,
              'record.startDate': 1,
              'record.endDate': 1,
            })
            .toArray(),
          gradeSnapshotsColl
            .find(studentScopeFilter)
            .project({
              courseExternalId: 1,
              'record.courseExternalId': 1,
              'record.asOfDate': 1,
              'record.percentGrade': 1,
              'record.grade': 1,
              'record.letterGrade': 1,
              'record.sourceType': 1,
              provider: 1,
              changedRunId: 1,
              changeKind: 1,
              changeDirection: 1,
            })
            .toArray(),
          materialsColl
            .find(assignmentFilter)
            .project({
              courseExternalId: 1,
            })
            .toArray(),
          // Each source's latest committed sync: what it changed carries the "changed" mark.
          latestCommittedRunIds(config.database, dataUserId),
        ]);

      // Skyward lists missing work twice and never clears its missing list: count it once.
      const assignmentDocs = collapseSkywardMissingRows(rawAssignmentDocs);
      const termEndDates = new Map<string, string>();
      const termStartDates = new Map<string, string>();
      for (const t of termDocs) {
        const extId = t['externalId'] as string | undefined;
        const rec = t['record'] as Record<string, unknown> | undefined;
        const endDate = rec?.['endDate'] as string | undefined;
        const startDate = rec?.['startDate'] as string | undefined;
        if (extId && endDate) termEndDates.set(extId, endDate);
        if (extId && startDate) termStartDates.set(extId, startDate);
      }
      const materialCountByCourse = new Map<string, number>();
      for (const doc of materialDocs) {
        const courseId = (doc['courseExternalId'] as string) ?? '';
        if (courseId)
          materialCountByCourse.set(courseId, (materialCountByCourse.get(courseId) ?? 0) + 1);
      }

      // Collect courseIds from both assignments AND grade snapshots for complete merging
      const assignmentCourseIds = assignmentDocs
        .map((d) => d['courseExternalId'] as string)
        .filter(Boolean);
      const snapshotCourseIds = gradeSnapshotDocs
        .map((g) => {
          const rec = g['record'] as Record<string, unknown> | undefined;
          return ((g['courseExternalId'] ?? rec?.['courseExternalId']) as string) || '';
        })
        .filter(Boolean);
      const courseIds = [...new Set([...assignmentCourseIds, ...snapshotCourseIds])];

      const courseMap = new Map<string, string>();
      const courseRecordsByExternalId = new Map<string, Partial<ISlcCourse>>();
      const courseSourceInfo = new Map<
        string,
        { provider: string; sourceId: string; teacherName?: string; period?: string }
      >();
      if (courseIds.length > 0) {
        const courseDocs = await coursesColl
          .find({ userId: dataUserId, externalId: { $in: courseIds } })
          .project({
            externalId: 1,
            provider: 1,
            sourceId: 1,
            'record.title': 1,
            'record.name': 1,
            'record.teacherName': 1,
            'record.period': 1,
            'record.startTime': 1,
            'record.endTime': 1,
            'record.daysOfWeek': 1,
            'record.tutorialWindow': 1,
          })
          .toArray();
        for (const c of courseDocs) {
          const extId = c['externalId'] as string;
          const rec = c['record'] as Record<string, unknown> | undefined;
          const name = (rec?.['title'] as string) ?? (rec?.['name'] as string) ?? undefined;
          if (extId && name) courseMap.set(extId, name);
          if (extId && rec) {
            courseRecordsByExternalId.set(extId, {
              period: rec['period'] as string | undefined,
              startTime: rec['startTime'] as string | undefined,
              endTime: rec['endTime'] as string | undefined,
              daysOfWeek: rec['daysOfWeek'] as readonly number[] | undefined,
              tutorialWindow: rec['tutorialWindow'] as string | undefined,
            });
          }
          courseSourceInfo.set(extId, {
            provider: (c['provider'] as string) ?? '',
            sourceId: (c['sourceId'] as string) ?? '',
            teacherName: (rec?.['teacherName'] as string) ?? undefined,
            period: (rec?.['period'] as string) ?? undefined,
          });
        }
      }

      // Cross-source reconciliation: merge courses with the same normalized title
      const sourceCourses: ISourceCourse[] = courseIds.map((id) => {
        const info = courseSourceInfo.get(id);
        return {
          externalId: id,
          sourceId: info?.sourceId ?? '',
          provider: info?.provider ?? '',
          title: courseMap.get(id) ?? id,
          teacherName: info?.teacherName,
          period: info?.period,
        };
      });
      const mergedGroups = mergeCourses(sourceCourses);

      const extIdToMergedId = new Map<string, string>();
      const mergedIdToName = new Map<string, string>();
      const mergedIdToSources = new Map<string, readonly ISourceCourse[]>();
      for (const group of mergedGroups) {
        mergedIdToName.set(group.mergedId, group.normalizedTitle);
        mergedIdToSources.set(group.mergedId, group.sources);
        for (const src of group.sources) {
          extIdToMergedId.set(src.externalId, group.mergedId);
        }
      }

      const tutorialOverrideRepo = new CourseTutorialOverrideRepository(config.database);
      const tutorialOverrides = await tutorialOverrideRepo.listByStudent({
        userId: dataUserId,
        studentId: studentDbIdStr,
      });
      const tutorialOverrideByMerged = await adoptJoinedTutorialOverrides({
        groups: mergedGroups,
        overrides: tutorialOverrides,
        repo: tutorialOverrideRepo,
        userId: dataUserId,
        studentId: studentDbIdStr,
      });
      const mergedScheduleById = buildMergedCourseScheduleMaps({
        courseRecordsByExternalId,
        mergedIdToSources,
      });

      type AssignmentStatus = 'missing' | 'submitted' | 'graded' | 'late' | 'unknown';
      const courseData = new Map<
        string,
        {
          totalPointsPossible: number;
          totalPointsEarned: number;
          gradedCount: number;
          missingCount: number;
          lateCount: number;
          assignments: Array<{
            externalId: string;
            title: string;
            dueAt?: string;
            status: AssignmentStatus;
            pointsPossible?: number;
            pointsEarned?: number;
            isOverdue: boolean;
            fromEarlierTerm?: boolean;
            weight?: number;
            category?: string;
            categoryWeight?: number;
            rubricScores?: ReadonlyArray<{
              criterion: string;
              score?: number;
              possiblePoints?: number;
              rating?: string;
              comments?: string;
            }>;
            attachments?: Array<{
              name: string;
              url?: string;
              type?: string;
              downloadUrl?: string;
            }>;
            description?: string;
            lmsUrl?: string;
            provider?: string;
            observedAt?: string;
            changedSinceLastSync?: boolean;
            changeKind?: SyncChangeKind;
          }>;
          recentPointsPossible: number;
          recentPointsEarned: number;
          olderPointsPossible: number;
          olderPointsEarned: number;
        }
      >();

      for (const rawCourseId of courseIds) {
        const mergedCourseId = extIdToMergedId.get(rawCourseId) ?? rawCourseId;
        if (courseData.has(mergedCourseId)) continue;
        courseData.set(mergedCourseId, {
          totalPointsPossible: 0,
          totalPointsEarned: 0,
          gradedCount: 0,
          missingCount: 0,
          lateCount: 0,
          assignments: [],
          recentPointsPossible: 0,
          recentPointsEarned: 0,
          olderPointsPossible: 0,
          olderPointsEarned: 0,
        });
      }

      // Track per-course: latest assignment date (epoch ms) and associated termExternalIds
      const courseLatestAssignment = new Map<string, number>();
      const courseTermIds = new Map<string, Set<string>>();

      const now = new Date();
      const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
      const fourWeeksAgo = new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000);
      const semesterStartYmd = await getCurrentSemesterStart(config.database, dataUserId, now);

      // One grade per grading period the school named (the last one seen in each), newest first,
      // so a closed period's final grade stays visible after the next period starts.
      const termGradesByCourse = new Map<string, ICourseTermGrade[]>();
      {
        const termHistory = await config.database
          .collection('slc_grade_history')
          .find({
            userId: dataUserId,
            studentExternalId: student.studentId != null ? student.studentId : { $ne: null },
            termName: { $exists: true },
          })
          .sort({ date: 1 })
          .toArray();
        const lastByTerm = new Map<string, ICourseTermGrade>();
        for (const h of termHistory) {
          const rawId = h['courseExternalId'] as string | undefined;
          const termName = h['termName'] as string | undefined;
          const pct = h['percentGrade'];
          if (!rawId || !termName || typeof pct !== 'number') continue;
          const id = extIdToMergedId.get(rawId) ?? rawId;
          lastByTerm.set(`${id}\u0000${termName}`, {
            termName,
            ...(typeof h['termStart'] === 'string' ? { termStart: h['termStart'] } : {}),
            ...(typeof h['termEnd'] === 'string' ? { termEnd: h['termEnd'] } : {}),
            percentGrade: pct,
            asOfDate: (h['date'] as string) ?? '',
          });
        }
        for (const [key, grade] of lastByTerm) {
          const id = key.split('\u0000')[0]!;
          const list = termGradesByCourse.get(id) ?? [];
          list.push(grade);
          termGradesByCourse.set(id, list);
        }
        for (const list of termGradesByCourse.values()) {
          list.sort((a, b) => (b.termStart ?? b.asOfDate).localeCompare(a.termStart ?? a.asOfDate));
        }
      }

      // Semester, exam and final marks: the latest ones the school posted for each class.
      const periodGradesByCourse = new Map<string, ICoursePeriodGrade[]>();
      {
        const periodHistory = await config.database
          .collection('slc_grade_history')
          .find({
            userId: dataUserId,
            studentExternalId: student.studentId != null ? student.studentId : { $ne: null },
            periodGrades: { $exists: true },
          })
          .sort({ date: 1 })
          .toArray();
        for (const h of periodHistory) {
          const rawId = h['courseExternalId'] as string | undefined;
          const marks = h['periodGrades'] as Record<string, unknown> | undefined;
          if (!rawId || !marks || typeof marks !== 'object') continue;
          const list: ICoursePeriodGrade[] = [];
          for (const [label, value] of Object.entries(marks)) {
            if (typeof value === 'string' && value !== '') list.push({ label, value });
          }
          if (list.length === 0) continue;
          periodGradesByCourse.set(extIdToMergedId.get(rawId) ?? rawId, list);
        }
      }

      // The day the period now running began, per class. Work due before it belongs to the period
      // before: it stays listed (`fromEarlierTerm`) but no longer counts toward this period's
      // points, graded / missing / late counts or trend.
      const runningTermStart = new Map<string, string>();
      for (const [id, list] of termGradesByCourse) {
        const start = list[0]?.termStart;
        if (start) runningTermStart.set(id, start);
      }

      for (const doc of assignmentDocs) {
        const rawCourseId = (doc['courseExternalId'] as string) ?? '_unknown';
        const courseExternalId = extIdToMergedId.get(rawCourseId) ?? rawCourseId;
        const record = doc['record'] as Record<string, unknown> | undefined;
        const dueAt = record?.['dueAt'] as string | undefined;
        const status = (record?.['status'] as AssignmentStatus) ?? 'unknown';
        const pointsPossible =
          typeof record?.['pointsPossible'] === 'number' ? record!['pointsPossible'] : undefined;
        const pointsEarned =
          typeof record?.['pointsEarned'] === 'number' ? record!['pointsEarned'] : undefined;
        const title = (record?.['title'] as string) ?? 'Assignment';
        const externalId = (doc['externalId'] as string) ?? '';
        const attachments = signOwnAssetAttachments(
          (record?.['attachments'] as Array<{ name: string; url?: string; type?: string }>) ??
            undefined,
          attachmentBaseUrl,
          config.jwtSecret
        );
        const category = (record?.['category'] as string) ?? undefined;
        const categoryWeight =
          typeof record?.['categoryWeight'] === 'number' ? record!['categoryWeight'] : undefined;
        const rubricScores =
          (record?.['rubricScores'] as ReadonlyArray<{
            criterion: string;
            score?: number;
            possiblePoints?: number;
            rating?: string;
            comments?: string;
          }>) ?? undefined;

        if (!courseData.has(courseExternalId)) {
          courseData.set(courseExternalId, {
            totalPointsPossible: 0,
            totalPointsEarned: 0,
            gradedCount: 0,
            missingCount: 0,
            lateCount: 0,
            assignments: [],
            recentPointsPossible: 0,
            recentPointsEarned: 0,
            olderPointsPossible: 0,
            olderPointsEarned: 0,
          });
        }
        const data = courseData.get(courseExternalId)!;
        const earlierStart = runningTermStart.get(courseExternalId);
        const fromEarlierTerm =
          earlierStart !== undefined && dueAt !== undefined && dueAt.slice(0, 10) < earlierStart;
        const isOverdue = dueAt ? new Date(dueAt).getTime() < now.getTime() : false;
        const description = (record?.['description'] as string) ?? undefined;
        const lmsUrl = (record?.['url'] as string) ?? undefined;
        const provider =
          typeof doc['provider'] === 'string' && doc['provider'] ? doc['provider'] : undefined;
        const observedAtRaw = doc['observedAt'];
        const observedAt =
          observedAtRaw instanceof Date
            ? observedAtRaw.toISOString()
            : typeof observedAtRaw === 'string' && observedAtRaw
              ? observedAtRaw
              : undefined;

        const changeMark = syncChangeMarkOf(doc, latestRuns);
        data.assignments.push({
          externalId,
          title,
          dueAt,
          status,
          pointsPossible,
          pointsEarned,
          isOverdue,
          category,
          categoryWeight,
          rubricScores,
          attachments,
          description: description || undefined,
          lmsUrl: lmsUrl || undefined,
          ...(provider ? { provider } : {}),
          ...(observedAt ? { observedAt } : {}),
          changedSinceLastSync: changeMark.changedSinceLastSync,
          ...(changeMark.changeKind !== undefined ? { changeKind: changeMark.changeKind } : {}),
          ...(fromEarlierTerm ? { fromEarlierTerm: true } : {}),
        });

        // Track latest assignment date (as epoch ms) and term associations per course
        if (dueAt) {
          const dueMs = new Date(dueAt).getTime();
          if (!isNaN(dueMs)) {
            const prev = courseLatestAssignment.get(courseExternalId) ?? 0;
            if (dueMs > prev) courseLatestAssignment.set(courseExternalId, dueMs);
          }
        }
        const termExtId = record?.['termExternalId'] as string | undefined;
        if (termExtId) {
          if (!courseTermIds.has(courseExternalId)) courseTermIds.set(courseExternalId, new Set());
          courseTermIds.get(courseExternalId)!.add(termExtId);
        }

        if (fromEarlierTerm) continue;
        if (status === 'graded' && pointsPossible != null && pointsPossible > 0) {
          data.totalPointsPossible += pointsPossible;
          data.totalPointsEarned += pointsEarned ?? 0;
          data.gradedCount += 1;
          const dueTime = dueAt ? new Date(dueAt).getTime() : 0;
          if (dueTime >= twoWeeksAgo.getTime()) {
            data.recentPointsPossible += pointsPossible;
            data.recentPointsEarned += pointsEarned ?? 0;
          } else if (dueTime >= fourWeeksAgo.getTime()) {
            data.olderPointsPossible += pointsPossible;
            data.olderPointsEarned += pointsEarned ?? 0;
          }
        }
        if (status === 'missing') {
          const termExternalId = record?.['termExternalId'] as string | undefined;
          const endDate = termExternalId ? termEndDates.get(termExternalId) : undefined;
          const todayYMD = now.toISOString().slice(0, 10);
          const termOpen = !termExternalId || !endDate || endDate >= todayYMD;
          if (termOpen && !isPastTermSkywardWork(externalId, dueAt, semesterStartYmd)) {
            data.missingCount += 1;
          }
        }
        if (status === 'late') data.lateCount += 1;
      }

      const courseGrades: Array<{
        courseExternalId: string;
        courseName: string;
        officialGrade: number | null;
        letterGrade: string | null;
        gradeSource: 'sis' | 'lms' | 'computed' | 'none';
        gradeBreakdown?: {
          sisGrade?: number;
          lmsGrade?: number;
          computedGrade?: number;
        };
        totalAssignments: number;
        gradedAssignments: number;
        missingAssignments: number;
        lateAssignments: number;
        totalPointsPossible: number;
        totalPointsEarned: number;
        recentTrend: 'improving' | 'stable' | 'declining';
        riskLevel: 'none' | 'low' | 'medium' | 'high' | 'critical';
        riskExplanation?: string;
        materialCount: number;
        classMeetingSummary?: string;
        tutorialWindow?: string;
        isTutorialManual?: boolean;
        canResetTutorial?: boolean;
        sources: readonly string[];
        changedSinceLastSync: boolean;
        changeKind?: SyncChangeKind;
        changeDirection?: GradeChangeDirection;
        assignments: Array<{
          externalId: string;
          title: string;
          dueAt?: string;
          status: AssignmentStatus;
          pointsPossible?: number;
          pointsEarned?: number;
          isOverdue: boolean;
          weight?: number;
          category?: string;
          categoryWeight?: number;
          rubricScores?: ReadonlyArray<{
            criterion: string;
            score?: number;
            possiblePoints?: number;
            rating?: string;
            comments?: string;
          }>;
          attachments?: Array<{ name: string; url?: string; type?: string; downloadUrl?: string }>;
          description?: string;
          lmsUrl?: string;
          provider?: string;
          observedAt?: string;
          changedSinceLastSync?: boolean;
          changeKind?: SyncChangeKind;
          fromEarlierTerm?: boolean;
        }>;
      }> = [];

      // Build SIS grade snapshot lookup: prefer sourceType='sis' snapshots, pick latest asOfDate
      const sisGradeByCourse = new Map<
        string,
        { percent: number | null; letter?: string; asOf: string; mark: ISyncChangeMarkFields }
      >();
      const lmsGradeByCourse = new Map<
        string,
        { percent: number | null; letter?: string; asOf: string; mark: ISyncChangeMarkFields }
      >();
      for (const snap of gradeSnapshotDocs) {
        const rec = snap['record'] as Record<string, unknown> | undefined;
        if (!rec) continue;
        const rawCourseId = (snap['courseExternalId'] ?? rec['courseExternalId']) as
          string | undefined;
        if (!rawCourseId) continue;
        const courseExtId = extIdToMergedId.get(rawCourseId) ?? rawCourseId;
        const asOf = (rec['asOfDate'] as string) ?? '';
        const rawPct = rec['percentGrade'] ?? rec['grade'];
        const percent = typeof rawPct === 'number' && Number.isFinite(rawPct) ? rawPct : null;
        const letterRaw = rec['letterGrade'];
        const letter =
          typeof letterRaw === 'string' && letterRaw.trim() !== '' ? letterRaw.trim() : undefined;
        if (percent == null && letter == null) continue;
        const sourceType = (rec['sourceType'] as string) ?? (snap['provider'] as string) ?? '';
        const isSis = sourceType === 'sis' || ['skyward', 'aeries'].includes(sourceType);
        const target = isSis ? sisGradeByCourse : lmsGradeByCourse;
        const prev = target.get(courseExtId);
        if (!prev || asOf >= prev.asOf) {
          target.set(courseExtId, {
            percent,
            letter,
            asOf,
            mark: syncChangeMarkOf(snap, latestRuns),
          });
        }
      }

      for (const [courseExternalId, data] of courseData) {
        const totalAssignments = data.assignments.filter((a) => !a.fromEarlierTerm).length;
        // Prefer SIS grade snapshot (Skyward/Aeries), then LMS snapshot, then computed
        const sisSnap = sisGradeByCourse.get(courseExternalId);
        const lmsSnap = lmsGradeByCourse.get(courseExternalId);

        // Only compute grade if there are actually graded assignments with points
        const hasGradedWork = data.totalPointsPossible > 0 && data.gradedCount > 0;
        const computedGrade = hasGradedWork
          ? Math.round((data.totalPointsEarned / data.totalPointsPossible) * 1000) / 10
          : null;

        // Determine official grade and source
        let officialGrade: number | null;
        let gradeSource: 'sis' | 'lms' | 'computed' | 'none';

        if (sisSnap?.percent != null) {
          officialGrade = sisSnap.percent;
          gradeSource = 'sis';
        } else if (lmsSnap?.percent != null) {
          officialGrade = lmsSnap.percent;
          gradeSource = 'lms';
        } else if (computedGrade != null) {
          officialGrade = computedGrade;
          gradeSource = 'computed';
        } else if (sisSnap?.letter) {
          officialGrade = null;
          gradeSource = 'sis';
        } else if (lmsSnap?.letter) {
          officialGrade = null;
          gradeSource = 'lms';
        } else {
          officialGrade = null;
          gradeSource = 'none';
        }

        // The mark of the snapshot the official grade came from (new, or moved up / down).
        const gradeMark =
          gradeSource === 'sis' ? sisSnap?.mark : gradeSource === 'lms' ? lmsSnap?.mark : undefined;
        const letterGrade =
          sisSnap?.letter ??
          lmsSnap?.letter ??
          (officialGrade != null ? percentToLetter(officialGrade) : null);

        const gradeBreakdown = {
          ...(sisSnap?.percent != null && { sisGrade: sisSnap.percent }),
          ...(lmsSnap?.percent != null && { lmsGrade: lmsSnap.percent }),
          ...(computedGrade != null && { computedGrade }),
        };

        const trend = trendFromScores(
          data.recentPointsPossible,
          data.recentPointsEarned,
          data.olderPointsPossible,
          data.olderPointsEarned
        );
        const { level: riskLevel, explanation: riskExplanation } = riskFromGradeAndMissing(
          officialGrade ?? 100, // If no grade, assume OK for risk calculation
          data.missingCount,
          totalAssignments
        );

        // Resolve course name: prefer merged name, fall back to courseMap, then raw ID
        const courseName =
          mergedIdToName.get(courseExternalId) ??
          courseMap.get(courseExternalId) ??
          courseExternalId;

        // Aggregate material counts across all source courseExternalIds that mapped to this mergedId
        const sources = mergedIdToSources.get(courseExternalId);
        let matCount = materialCountByCourse.get(courseExternalId) ?? 0;
        if (sources) {
          for (const src of sources) {
            matCount += materialCountByCourse.get(src.externalId) ?? 0;
          }
        }

        const scheduleView = mergedScheduleById.get(courseExternalId);
        const manualOverride = tutorialOverrideByMerged.get(courseExternalId);
        const mergedSources = mergedIdToSources.get(courseExternalId);
        const sourceLabels = uniqueSourceDisplayNames([
          ...(mergedSources ?? []).map((s) => s.provider),
          ...data.assignments.map((a) => a.provider).filter((p): p is string => Boolean(p)),
        ]);
        let scrapedTutorial = scheduleView?.scrapedTutorialWindow;
        if (scrapedTutorial == null && mergedSources) {
          for (const src of mergedSources) {
            const rec = courseRecordsByExternalId.get(src.externalId);
            const tw = rec?.tutorialWindow;
            if (tw) {
              scrapedTutorial = tw;
              break;
            }
          }
        }
        const effectiveTutorial = manualOverride?.tutorialWindow ?? scrapedTutorial;

        courseGrades.push({
          courseExternalId,
          courseName,
          officialGrade,
          letterGrade,
          gradeSource,
          gradeBreakdown: Object.keys(gradeBreakdown).length > 0 ? gradeBreakdown : undefined,
          ...(termGradesByCourse.has(courseExternalId)
            ? { termGrades: termGradesByCourse.get(courseExternalId) }
            : {}),
          ...(periodGradesByCourse.has(courseExternalId)
            ? { periodGrades: periodGradesByCourse.get(courseExternalId) }
            : {}),
          totalAssignments,
          gradedAssignments: data.gradedCount,
          missingAssignments: data.missingCount,
          lateAssignments: data.lateCount,
          totalPointsPossible: data.totalPointsPossible,
          totalPointsEarned: data.totalPointsEarned,
          recentTrend: trend,
          riskLevel,
          riskExplanation,
          materialCount: matCount,
          classMeetingSummary: scheduleView?.classMeetingSummary,
          tutorialWindow: effectiveTutorial,
          isTutorialManual: manualOverride != null,
          canResetTutorial: manualOverride != null,
          sources: sourceLabels,
          changedSinceLastSync: gradeMark?.changedSinceLastSync === true,
          ...(gradeMark?.changeKind !== undefined ? { changeKind: gradeMark.changeKind } : {}),
          ...(gradeMark?.changeDirection !== undefined
            ? { changeDirection: gradeMark.changeDirection }
            : {}),
          assignments: data.assignments.sort((a, b) => {
            const ta = a.dueAt ? new Date(a.dueAt).getTime() : 0;
            const tb = b.dueAt ? new Date(b.dueAt).getTime() : 0;
            return tb - ta;
          }),
        });
      }

      // Filter out courses from ended grading periods when currentOnly is true (default).
      // A course is considered "ended" if ALL of its term associations have endDate < today
      // AND its latest assignment is older than 45 days.
      let filteredGrades = courseGrades;
      if (currentOnly) {
        const todayYMD = now.toISOString().slice(0, 10);
        const staleCutoffMs = now.getTime() - 45 * 24 * 60 * 60 * 1000;
        const staleCutoffYMD = new Date(staleCutoffMs).toISOString().slice(0, 10);
        filteredGrades = courseGrades.filter((c) => {
          const termIds = courseTermIds.get(c.courseExternalId);
          const latestAssignmentMs = courseLatestAssignment.get(c.courseExternalId);
          const hasRecentAssignment =
            latestAssignmentMs != null && latestAssignmentMs >= staleCutoffMs;

          // If course has term info, check whether all terms have ended
          if (termIds && termIds.size > 0) {
            const allTermsEnded = [...termIds].every((tid) => {
              const endDate = termEndDates.get(tid);
              return endDate && endDate < todayYMD;
            });
            if (!allTermsEnded) return true; // At least one term is still active
            return hasRecentAssignment;
          }

          // No term info — use assignment recency as heuristic
          if (latestAssignmentMs != null) return hasRecentAssignment;

          // No assignments (snapshot-only) — check snapshot date recency
          const sisSnap = sisGradeByCourse.get(c.courseExternalId);
          const lmsSnap = lmsGradeByCourse.get(c.courseExternalId);
          const latestSnapDate = [sisSnap?.asOf, lmsSnap?.asOf].filter(Boolean).sort().pop();
          return !latestSnapDate || latestSnapDate >= staleCutoffYMD;
        });
      }

      const overallGPA =
        student.stats?.currentGPA ??
        (filteredGrades.length > 0
          ? filteredGrades
              .filter((c) => c.officialGrade != null)
              .reduce((s, c, _i, arr) => s + (c.officialGrade ?? 0) / arr.length, 0)
          : 0);
      const atRiskCourses = filteredGrades.filter((c) =>
        ['medium', 'high', 'critical'].includes(c.riskLevel)
      ).length;

      let aiOverview: string | undefined;
      const gradeRiskLlm = resolveLlmConfig('triage');
      const gradeRiskService = new GradeRiskService({
        apiKey: gradeRiskLlm?.apiKey,
        baseUrl: gradeRiskLlm?.baseUrl,
        model: gradeRiskLlm?.model,
        cacheTtlMs: 5 * 60 * 1000,
      });
      const ownerUserId = student.dataUserId();
      // The summary goes to the model only when the child's account owner and the person
      // looking both have server AI on. Otherwise: no overview, the plain risk levels stay.
      const isServerAiAllowed =
        gradeRiskService.isAvailable() &&
        filteredGrades.length > 0 &&
        (await hasServerAiConsentForAll(config.database, [ownerUserId, userId]));
      const gradeRiskLimit = isServerAiAllowed
        ? await checkAiRateLimit(config.database, ownerUserId, 'grade_risk')
        : { allowed: false };
      if (isServerAiAllowed && gradeRiskLimit.allowed) {
        const input = filteredGrades
          .filter((c) => c.officialGrade != null)
          .map((c) => ({
            courseExternalId: c.courseExternalId,
            courseName: c.courseName,
            grade: c.officialGrade!,
            letterGrade: c.letterGrade ?? 'N/A',
            totalAssignments: c.totalAssignments,
            gradedAssignments: c.gradedAssignments,
            missingAssignments: c.missingAssignments,
            lateAssignments: c.lateAssignments,
            recentTrend: c.recentTrend,
            riskLevel: c.riskLevel,
            riskExplanation: c.riskExplanation,
          }));
        const riskResult = await gradeRiskService.analyze(student.name, input, overallGPA);
        aiOverview = riskResult.aiOverview;
        for (const c of filteredGrades) {
          const enh = riskResult.courseEnhancements.get(c.courseExternalId);
          if (enh) {
            c.riskLevel = enh.riskLevel;
            if (enh.riskExplanation != null) c.riskExplanation = enh.riskExplanation;
          }
        }
        await recordAiUsage(config.database, ownerUserId, 'grade_risk');
      }

      // The mark is secondary (courses keep their order); this is just the count.
      const changesSinceLastSync = filteredGrades.reduce(
        (sum, c) =>
          sum +
          (c.changedSinceLastSync ? 1 : 0) +
          c.assignments.filter((a) => a.changedSinceLastSync === true).length,
        0
      );
      res.status(200).json({
        studentId: studentDbId,
        studentName: student.name,
        overallGPA: Math.round(overallGPA * 10) / 10,
        courseGrades: filteredGrades,
        atRiskCourses,
        aiOverview,
        changesSinceLastSync,
      } satisfies IStudentGradesResponse);
    })
  );

  /**
   * GET /api/students/:id/materials
   * Get course materials for a student, optionally filtered by course.
   */
  router.get(
    '/:id/materials',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId } = req.params;
      if (!studentDbId) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const courseQueryParam = req.query['course'] as string | undefined;
      const assignmentParam = req.query['assignment'] as string | undefined;
      const payload = await loadStudentMaterials({
        database: config.database,
        ownerUserId: student.dataUserId(),
        studentDbId: student._id?.toString() ?? '',
        studentExternalId: student.studentId ?? '',
        studentName: student.name,
        baseUrl: config.baseUrl ?? '',
        jwtSecret: config.jwtSecret,
        ...(courseQueryParam !== undefined ? { courseFilter: courseQueryParam } : {}),
        ...(assignmentParam !== undefined ? { assignmentExternalId: assignmentParam } : {}),
      });

      res.status(200).json(payload satisfies IStudentMaterialsResponse);
    })
  );

  /**
   * GET /api/students/:id/grade-history
   * Get grade trend data for charting. Returns time-series grade snapshots per course.
   * Query params: ?course=<courseExternalId> (optional), ?from=<date>&to=<date> (optional), ?term=<termName> (optional).
   */
  router.get(
    '/:id/grade-history',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const studentId = req.params['id'] ?? '';
      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const dataUserId = student.dataUserId();
      const courseFilter = req.query['course'] as string | undefined;
      const fromParam = req.query['from'] as string | undefined;
      const toParam = req.query['to'] as string | undefined;
      const termParam = req.query['term'] as string | undefined;

      const validation = validateGradeHistoryQuery({ from: fromParam, to: toParam });
      if (!validation.valid) {
        throw new ValidationError(validation.error);
      }

      const query: Record<string, unknown> = {
        userId: dataUserId,
        studentExternalId: student.studentId != null ? student.studentId : { $ne: null },
      };
      if (courseFilter) {
        query['courseExternalId'] = courseFilter;
      }

      let dateFilter: { $gte?: string; $lte?: string } | undefined;
      if (fromParam || toParam) {
        dateFilter = {};
        if (fromParam) dateFilter.$gte = fromParam;
        if (toParam) dateFilter.$lte = toParam;
        query['date'] = dateFilter;
      } else if (termParam) {
        const termDocs = await config.database
          .collection('slc_academic_terms')
          .find({ userId: dataUserId })
          .toArray();
        const term = termDocs.find(
          (t) => (t['record'] as Record<string, unknown>)?.['title'] === termParam
        ) as { record?: { startDate?: string; endDate?: string } } | undefined;
        if (term?.record?.startDate != null || term?.record?.endDate != null) {
          const dateRange: Record<string, string> = {};
          if (term.record.startDate != null) dateRange['$gte'] = term.record.startDate;
          if (term.record.endDate != null) dateRange['$lte'] = term.record.endDate;
          query['date'] = dateRange;
        }
      }

      const docs = await config.database
        .collection('slc_grade_history')
        .find(query)
        .sort({ date: 1 })
        .toArray();

      const byCourse = new Map<
        string,
        Array<{ date: string; percentGrade: number; provider: string; sourceType?: string }>
      >();
      for (const doc of docs) {
        const cid = (doc['courseExternalId'] as string) ?? '';
        const list = byCourse.get(cid) ?? [];
        list.push({
          date: (doc['date'] as string) ?? '',
          percentGrade: (doc['percentGrade'] as number) ?? 0,
          provider: (doc['provider'] as string) ?? '',
          sourceType: (doc['sourceType'] as string) ?? undefined,
        });
        byCourse.set(cid, list);
      }

      const courseNames = new Map<string, string>();
      const courseDocs = await config.database
        .collection('slc_courses')
        .find({ userId: dataUserId })
        .toArray();
      for (const cd of courseDocs) {
        const eid = (cd['externalId'] as string) ?? (cd['courseExternalId'] as string) ?? '';
        const title = (cd['record'] as Record<string, unknown> | undefined)?.['title'] as
          string | undefined;
        if (eid && title) courseNames.set(eid, title);
      }

      const courses = Array.from(byCourse.entries()).map(([courseExternalId, snapshots]) => ({
        courseExternalId,
        courseName: courseNames.get(courseExternalId) ?? courseExternalId,
        snapshots,
      }));

      res.status(200).json({ studentId, courses });
    })
  );

  /**
   * DELETE /api/students/:id/grade-history
   * Archive records with date < before. Moves docs to slc_grade_history_archive.
   * Query params: ?before=<date> (required, ISO date string).
   */
  router.delete(
    '/:id/grade-history',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const studentId = req.params['id'] ?? '';
      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const before = req.query['before'] as string | undefined;
      if (!before || !/^\d{4}-\d{2}-\d{2}$/.test(before)) {
        throw new ValidationError('Query param before=<date> required (YYYY-MM-DD)');
      }
      if (student.studentId == null) {
        throw new ValidationError('Student has no external id; cannot archive grade history');
      }

      const historyColl = config.database.collection('slc_grade_history');
      const archiveColl = config.database.collection('slc_grade_history_archive');
      const filter = {
        userId,
        studentExternalId: student.studentId,
        date: { $lt: before },
      };
      const docs = await historyColl.find(filter).toArray();
      if (docs.length === 0) {
        res.status(200).json({ archived: 0 });
        return;
      }
      const archivedAt = new Date();
      const toInsert = docs.map((d) => ({
        ...d,
        _id: undefined,
        archivedAt,
      }));
      await archiveColl.insertMany(toInsert);
      const deleteResult = await historyColl.deleteMany(filter);
      const count = deleteResult.deletedCount ?? docs.length;
      res.status(200).json({ archived: count });
    })
  );

  /**
   * GET /api/students/:id/action-board
   * Get action board buckets for a student.
   */
  // eslint-disable-next-line complexity
  router.get(
    '/:id/action-board',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId } = req.params;
      if (!studentDbId) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const dataUserId = student.dataUserId();
      const baseUrl = resolveApiBaseUrl(config.baseUrl);

      const assignmentsColl = config.database.collection('slc_assignments');
      const coursesColl = config.database.collection('slc_courses');
      const gradeSnapshotsColl = config.database.collection('slc_grade_snapshots');
      const materialsColl = config.database.collection('slc_course_materials');
      const assetsColl = config.database.collection('slc_assets');
      const termsColl = config.database.collection('slc_academic_terms');

      const childFilter = await slcQueryForChild(config.database, student);
      const none = { userId: '__none__' };
      const assignmentFilter = childFilter ?? none;

      const [rawAssignmentDocs, gradeDocs, materialDocs, termDocs, latestRuns] = await Promise.all([
        assignmentsColl.find(assignmentFilter).toArray(),
        gradeSnapshotsColl.find(assignmentFilter).toArray(),
        materialsColl.find(assignmentFilter).toArray(),
        termsColl.find({ userId: dataUserId, deletedAt: null }).toArray(),
        // Each source's latest committed sync: what it changed carries the "changed" mark.
        latestCommittedRunIds(config.database, dataUserId),
      ]);
      // Skyward lists missing work twice and never clears its missing list: count it once.
      const assignmentDocs = collapseSkywardMissingRows(rawAssignmentDocs);
      const courseIds = [
        ...new Set(
          [...assignmentDocs, ...gradeDocs, ...materialDocs]
            .map((d) => d['courseExternalId'] as string | undefined)
            .filter((id): id is string => typeof id === 'string' && id !== '')
        ),
      ];
      const entityIds = [
        ...new Set(
          [
            ...assignmentDocs.map((d) => d['externalId'] as string | undefined),
            ...materialDocs.map((d) => d['externalId'] as string | undefined),
          ].filter((id): id is string => typeof id === 'string' && id !== '')
        ),
      ];
      const [courseDocs, assetDocs] = await Promise.all([
        courseIds.length === 0
          ? Promise.resolve([])
          : coursesColl
              .find({ userId: dataUserId, deletedAt: null, externalId: { $in: courseIds } })
              .toArray(),
        entityIds.length === 0
          ? Promise.resolve([])
          : assetsColl
              .find({
                userId: dataUserId,
                deletedAt: null,
                entityType: { $in: ['assignment', 'courseMaterial'] },
                entityExternalId: { $in: entityIds },
              })
              .toArray(),
      ]);

      const termEndDates = new Map<string, string>();
      for (const t of termDocs) {
        const extId = t['externalId'] as string | undefined;
        const endDate = (t['record'] as Record<string, unknown> | undefined)?.['endDate'] as
          string | undefined;
        if (extId && endDate) termEndDates.set(extId, endDate);
      }

      const courseMap = new Map<string, { name: string }>();
      for (const c of courseDocs) {
        const extId = c['externalId'] as string;
        const name = (c['record']?.name as string) ?? extId;
        if (extId) courseMap.set(extId, { name });
      }

      const latestGradeByCourse = new Map<
        string,
        { percent: number; asOf: string; doc: (typeof gradeDocs)[0] }
      >();
      for (const g of gradeDocs) {
        const courseExtId = (g['courseExternalId'] ?? g['record']?.courseExternalId) as
          string | undefined;
        if (!courseExtId) continue;
        const asOf = (g['record']?.asOfDate as string) ?? '';
        const raw = g['record']?.percentGrade ?? g['record']?.grade;
        const percent = typeof raw === 'number' ? raw : NaN;
        if (isNaN(percent)) continue;
        const prev = latestGradeByCourse.get(courseExtId);
        if (!prev || asOf >= prev.asOf) {
          latestGradeByCourse.set(courseExtId, { percent, asOf, doc: g });
        }
      }
      // A course grade the latest sync changed: new, or moved up / down.
      const gradeChangeByCourse = new Map<string, ICourseGradeChangeMark>();
      for (const [courseExtId, info] of latestGradeByCourse) {
        const mark = syncChangeMarkOf(info.doc, latestRuns);
        if (mark.changedSinceLastSync) gradeChangeByCourse.set(courseExtId, mark);
      }

      const assetByEntity = new Map<string, (typeof assetDocs)[0][]>();
      for (const a of assetDocs) {
        const key = `${a['entityType'] as string}:${a['entityExternalId'] as string}`;
        if (!assetByEntity.has(key)) assetByEntity.set(key, []);
        assetByEntity.get(key)!.push(a);
      }
      const materialsByCourse = new Map<string, (typeof materialDocs)[0][]>();
      for (const m of materialDocs) {
        const cid = (m['courseExternalId'] ?? m['record']?.courseExternalId) as string | undefined;
        if (!cid) continue;
        if (!materialsByCourse.has(cid)) materialsByCourse.set(cid, []);
        materialsByCourse.get(cid)!.push(m);
      }

      const now = clock();
      const nowMs = now.getTime();
      // The child's zone, the same answer the student's own Today and Week pages use.
      const timeZone = await resolveStudentTimeZone(config.database, student);
      const seventyTwoHoursMs = 72 * 60 * 60 * 1000;
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      const semesterStartYmd = await getCurrentSemesterStart(config.database, dataUserId, now);

      type BucketId =
        'needs_attention' | 'due_soon' | 'in_progress' | 'recently_graded' | 'caught_up';
      const bucketLabels: Record<BucketId, string> = {
        needs_attention: 'Needs Attention',
        due_soon: 'Due Soon',
        in_progress: 'In Progress',
        recently_graded: 'Recently Graded',
        caught_up: 'Caught Up',
      };

      const items: IActionItem[] = [];
      const effectiveDueMs = new Map<IActionItem, number | null>();
      for (const doc of assignmentDocs) {
        const record = (doc['record'] ?? {}) as Record<string, unknown>;
        const externalId = (doc['externalId'] as string) ?? '';
        const courseExternalId = (doc['courseExternalId'] as string) ?? '';
        const title = (record['title'] as string) ?? 'Assignment';
        const dueAt = record['dueAt'] as string | undefined;
        const status = (record['status'] as string) ?? 'unknown';
        const termExternalId = record['termExternalId'] as string | undefined;
        const pointsPossible =
          typeof record['pointsPossible'] === 'number' ? record['pointsPossible'] : undefined;
        const pointsEarned =
          typeof record['pointsEarned'] === 'number' ? record['pointsEarned'] : undefined;
        const dueMs = effectiveDueAt(dueAt, timeZone, doc['provider'])?.getTime() ?? null;
        const isOverdue = dueMs !== null && dueMs < nowMs;

        const courseInfo = courseMap.get(courseExternalId);
        const courseName = courseInfo?.name ?? courseExternalId;
        const gradeInfo = latestGradeByCourse.get(courseExternalId);
        const currentGrade = gradeInfo?.percent;
        const letterGrade =
          gradeInfo &&
          (gradeDocs.find(
            (gd) =>
              (gd['courseExternalId'] ?? gd['record']?.courseExternalId) === courseExternalId &&
              (gd['record']?.asOfDate as string) === gradeInfo.asOf
          )?.['record']?.letterGrade as string | undefined);
        const riskLevel =
          currentGrade != null && currentGrade < 70
            ? 'high'
            : currentGrade != null && currentGrade < 80
              ? 'medium'
              : 'none';
        const gradeChange = gradeChangeByCourse.get(courseExternalId);
        const changeMark = syncChangeMarkOf(doc, latestRuns);

        const assignmentAssets = (assetByEntity.get(`assignment:${externalId}`) ?? []).map((a) =>
          buildActionAsset(a as ActionBoardAssetDoc, baseUrl, config.jwtSecret)
        );
        const courseMats = materialsByCourse.get(courseExternalId) ?? [];
        const courseMaterials: IActionAsset[] = [];
        for (const m of courseMats) {
          const mid = m['externalId'] as string;
          const matAssets = assetByEntity.get(`courseMaterial:${mid}`) ?? [];
          courseMaterials.push(
            ...matAssets.map((a) =>
              buildActionAsset(a as ActionBoardAssetDoc, baseUrl, config.jwtSecret)
            )
          );
        }

        const studentStatus = (doc['studentStatus'] as string) ?? undefined;
        const lastNudgedAt = toIsoDate(doc['lastNudgedAt']);
        const asking = studentStatus === 'need_help';
        const askedForHelpAt = asking ? toIsoDate(doc['studentHelpRequestedAt']) : undefined;
        const noteRaw = doc['studentNote'];
        const studentNote =
          asking && typeof noteRaw === 'string' && noteRaw !== '' ? noteRaw : undefined;

        const item: IActionItem = {
          assignmentExternalId: externalId,
          title,
          dueAt,
          status,
          termExternalId,
          pointsPossible,
          pointsEarned,
          isOverdue,
          course: {
            externalId: courseExternalId,
            name: courseName,
            currentGrade,
            letterGrade,
            riskLevel,
            ...(gradeChange !== undefined ? { gradeChange } : {}),
          },
          assets: assignmentAssets,
          materials: courseMaterials,
          changedSinceLastSync: changeMark.changedSinceLastSync,
          ...(changeMark.changeKind !== undefined ? { changeKind: changeMark.changeKind } : {}),
          ...(studentStatus !== undefined ? { studentStatus } : {}),
          ...(lastNudgedAt !== undefined ? { lastNudgedAt } : {}),
          ...(askedForHelpAt !== undefined ? { askedForHelpAt } : {}),
          ...(studentNote !== undefined ? { studentNote } : {}),
        };
        items.push(item);
        effectiveDueMs.set(item, dueMs);
      }

      const bucketOrder: BucketId[] = [
        'needs_attention',
        'due_soon',
        'in_progress',
        'recently_graded',
        'caught_up',
      ];
      const byBucket = new Map<BucketId, IActionItem[]>();
      for (const id of bucketOrder) byBucket.set(id, []);
      for (const item of items) {
        const bucket = determineActionBucket(
          item,
          effectiveDueMs.get(item) ?? null,
          assignmentDocs as ActionBoardAssignmentDoc[],
          nowMs,
          seventyTwoHoursMs,
          sevenDaysMs,
          termEndDates,
          semesterStartYmd
        );
        byBucket.get(bucket)!.push(item);
      }

      const buckets: IActionBucket[] = bucketOrder.map((id) => {
        const list = byBucket.get(id) ?? [];
        return { id, label: bucketLabels[id], count: list.length, items: list };
      });

      // The mark is secondary: buckets keep their importance order; this is just the count.
      const changesSinceLastSync =
        items.filter((item) => item.changedSinceLastSync === true).length +
        gradeChangeByCourse.size;
      res.status(200).json({
        studentId: studentDbId,
        studentName: student.name,
        buckets,
        changesSinceLastSync,
      } satisfies IActionBoardResponse);
    })
  );

  /**
   * GET /api/students/:id/activity
   * Unified activity timeline: grade changes, materials, alerts, comments, grade snapshots.
   * Query: course, assignment, types (comma), from, to, limit.
   */
  router.get(
    '/:id/activity',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId } = req.params;
      if (!studentDbId) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const dataUserId = student.dataUserId();
      const studentExternalId = student.studentId ?? '';
      const assignmentFilter = (await slcQueryForChild(config.database, student)) ?? {
        userId: '__none__',
      };
      const courseParam = (req.query['course'] as string)?.trim() || null;
      const assignmentParam = (req.query['assignment'] as string)?.trim() || null;
      const typesParam = (req.query['types'] as string)?.trim();
      const typeSet =
        typesParam?.length > 0
          ? new Set(typesParam.split(',').map((t) => t.trim().toLowerCase()))
          : null;
      const fromParam = (req.query['from'] as string)?.trim();
      const toParam = (req.query['to'] as string)?.trim();
      const fromDate = fromParam ? new Date(fromParam) : null;
      const toDate = toParam ? new Date(toParam) : null;
      const limit = Math.min(
        Math.max(1, parseInt(String(req.query['limit'] ?? 100), 10) || 100),
        500
      );

      const db = config.database;
      const assignmentsColl = db.collection('slc_assignments');
      const coursesColl = db.collection('slc_courses');
      const activityLogColl = db.collection('slc_activity_log');
      const alertsColl = db.collection('alerts');
      const commentsColl = db.collection('slc_assignment_comments');
      const gradeHistoryColl = db.collection('slc_grade_history');

      const assignFilter = { ...assignmentFilter } as Record<string, unknown>;
      if (courseParam) assignFilter['courseExternalId'] = courseParam;
      if (assignmentParam) assignFilter['externalId'] = assignmentParam;

      const assignmentDocs = await assignmentsColl.find(assignFilter).toArray();
      const assignmentExtIds = assignmentDocs
        .map((d) => d['externalId'] as string | undefined)
        .filter((id): id is string => typeof id === 'string' && id !== '');
      const courseIds = [
        ...new Set(
          assignmentDocs
            .map((d) => d['courseExternalId'] as string | undefined)
            .filter((id): id is string => typeof id === 'string' && id !== '')
        ),
      ];
      const commentAssignmentIds = assignmentParam ? [assignmentParam] : assignmentExtIds;
      const [courseDocs, activityDocs, alertDocs, commentDocs, gradeHistoryDocs] =
        await Promise.all([
          courseIds.length === 0
            ? Promise.resolve([])
            : coursesColl
                .find({ userId: dataUserId, deletedAt: null, externalId: { $in: courseIds } })
                .toArray(),
          activityLogColl
            .find({
              userId: dataUserId,
              ...(studentExternalId ? { studentExternalId } : {}),
              ...(courseParam ? { courseExternalId: courseParam } : {}),
              ...(assignmentParam ? { assignmentExternalId: assignmentParam } : {}),
              ...(fromDate ? { occurredAt: { $gte: fromDate } } : {}),
              ...(toDate ? { occurredAt: { $lte: toDate } } : {}),
            })
            .toArray(),
          alertsColl
            .find({
              userId,
              studentId: studentDbId,
              ...(fromDate ? { createdAt: { $gte: fromDate } } : {}),
              ...(toDate ? { createdAt: { $lte: toDate } } : {}),
            })
            .toArray(),
          commentAssignmentIds.length === 0
            ? Promise.resolve([])
            : commentsColl
                .find({
                  userId: dataUserId,
                  deletedAt: { $in: [null, undefined] },
                  assignmentExternalId: { $in: commentAssignmentIds },
                  ...(fromDate ? { createdAt: { $gte: fromDate } } : {}),
                  ...(toDate ? { createdAt: { $lte: toDate } } : {}),
                })
                .toArray(),
          gradeHistoryColl
            .find({
              userId: dataUserId,
              studentExternalId: studentExternalId || null,
              ...(courseParam ? { courseExternalId: courseParam } : {}),
              ...(fromParam ? { date: { $gte: fromParam } } : {}),
              ...(toParam ? { date: { $lte: toParam } } : {}),
            })
            .toArray(),
        ]);

      const courseMap = new Map<string, string>();
      for (const c of courseDocs) {
        const extId = c['externalId'] as string;
        const rec = c['record'] as Record<string, unknown> | undefined;
        courseMap.set(extId, (rec?.['name'] as string) ?? extId);
      }

      const events: IActivityEvent[] = [];
      const pushIfAllowed = (e: IActivityEvent): void => {
        if (typeSet && !typeSet.has(e.eventType)) return;
        if (courseParam && e.courseExternalId !== courseParam) return;
        if (assignmentParam && e.assignmentExternalId !== assignmentParam) return;
        events.push(e);
      };

      for (const doc of assignmentDocs) {
        const hist =
          (doc['_history'] as Array<{
            observedAt: string;
            status?: string;
            pointsEarned?: number;
            pointsPossible?: number;
            percentScore?: number;
            letterGrade?: string;
            teacherFeedback?: string;
          }>) ?? [];
        const record = (doc['record'] ?? {}) as Record<string, unknown>;
        const title = (record['title'] as string) ?? '';
        const courseExtId = (doc['courseExternalId'] as string) ?? '';
        const courseName = courseMap.get(courseExtId) ?? courseExtId;
        const extId = (doc['externalId'] as string) ?? '';
        if (courseParam && courseExtId !== courseParam) continue;
        if (assignmentParam && extId !== assignmentParam) continue;
        for (let i = 0; i < hist.length; i++) {
          const h = hist[i]!;
          const at =
            typeof h.observedAt === 'string' ? h.observedAt : new Date(h.observedAt).toISOString();
          if (fromDate && new Date(at) < fromDate) continue;
          if (toDate && new Date(at) > toDate) continue;
          const prev = hist[i - 1];
          const prevPct = prev?.percentScore;
          const currPct = h.percentScore;
          const severity: 'positive' | 'negative' | 'neutral' =
            currPct != null && prevPct != null
              ? currPct > prevPct
                ? 'positive'
                : currPct < prevPct
                  ? 'negative'
                  : 'neutral'
              : 'neutral';
          pushIfAllowed({
            id: `grade-${extId}-${at}-${i}`,
            eventType: 'grade_change',
            occurredAt: at,
            courseExternalId: courseExtId || undefined,
            courseName: courseName || undefined,
            assignmentExternalId: extId || undefined,
            assignmentTitle: title || undefined,
            title: `Grade update: ${title || 'Assignment'}`,
            description:
              currPct != null
                ? `${currPct}%`
                : h.pointsEarned != null && h.pointsPossible != null
                  ? `${h.pointsEarned}/${h.pointsPossible}`
                  : (h.status as string)?.replace('_', ' '),
            severity,
            metadata: {
              status: h.status,
              percentScore: h.percentScore,
              pointsEarned: h.pointsEarned,
              pointsPossible: h.pointsPossible,
            },
          });
        }
      }

      for (const d of activityDocs) {
        const at = (d['occurredAt'] as Date).toISOString();
        const et = (d['eventType'] as string) ?? 'material_updated';
        pushIfAllowed({
          id: `activity-${(d['_id'] as ObjectId)?.toString() ?? at}`,
          eventType: et as ActivityEventType,
          occurredAt: at,
          courseExternalId: d['courseExternalId'] as string | undefined,
          courseName: courseMap.get((d['courseExternalId'] as string) ?? '') ?? undefined,
          assignmentExternalId: d['assignmentExternalId'] as string | undefined,
          title: (d['title'] as string) ?? 'Course material',
          description:
            et === 'material_added' ? 'Added' : et === 'material_removed' ? 'Removed' : 'Updated',
          severity: 'neutral',
          metadata: d['metadata'] as Record<string, unknown> | undefined,
        });
      }

      for (const a of alertDocs) {
        const at = (a['createdAt'] as Date).toISOString();
        const rel = (a['relatedData'] as Record<string, unknown>) ?? {};
        const courseExtId = rel['courseExternalId'] as string | undefined;
        if (courseParam && courseExtId !== courseParam) continue;
        const severityMap: Record<string, 'positive' | 'negative' | 'neutral' | 'info'> = {
          critical: 'negative',
          warning: 'negative',
          info: 'info',
          positive: 'positive',
        };
        const sev = severityMap[(a['severity'] as string) ?? 'info'] ?? 'neutral';
        pushIfAllowed({
          id: `alert-${(a['_id'] as ObjectId)?.toString() ?? at}`,
          eventType: 'alert_created',
          occurredAt: at,
          courseExternalId: courseExtId,
          courseName: courseExtId ? courseMap.get(courseExtId) : undefined,
          assignmentExternalId: rel['externalId'] as string | undefined,
          assignmentTitle: rel['title'] as string | undefined,
          title: (a['message'] as string) ?? 'Alert',
          description: (a['type'] as string)?.replace('_', ' '),
          severity: sev,
          metadata: { type: a['type'], relatedData: rel },
        });
      }

      for (const c of commentDocs) {
        const at = (c['createdAt'] as Date).toISOString();
        const courseExtId = c['courseExternalId'] as string;
        const assignExtId = c['assignmentExternalId'] as string;
        if (courseParam && courseExtId !== courseParam) continue;
        if (assignmentParam && assignExtId !== assignmentParam) continue;
        pushIfAllowed({
          id: `comment-${(c['_id'] as ObjectId)?.toString() ?? at}`,
          eventType: 'comment_added',
          occurredAt: at,
          courseExternalId: courseExtId || undefined,
          courseName: courseMap.get(courseExtId ?? '') ?? undefined,
          assignmentExternalId: assignExtId || undefined,
          title: `${(c['authorName'] as string) ?? 'Someone'} commented`,
          description: (c['body'] as string)?.slice(0, 80) ?? '',
          severity: 'neutral',
          metadata: { authorRole: c['authorRole'] },
        });
      }

      for (let gi = 0; gi < gradeHistoryDocs.length; gi++) {
        const g = gradeHistoryDocs[gi]!;
        const dateStr = g['date'] as string;
        const at = `${dateStr}T12:00:00.000Z`;
        if (fromDate && new Date(at) < fromDate) continue;
        if (toDate && new Date(at) > toDate) continue;
        const courseExtId = (g['courseExternalId'] as string) ?? '';
        if (courseParam && courseExtId !== courseParam) continue;
        const gid =
          (g['_id'] as ObjectId)?.toString() ?? `snapshot-${courseExtId}-${dateStr}-${gi}`;
        pushIfAllowed({
          id: gid,
          eventType: 'grade_snapshot',
          occurredAt: at,
          courseExternalId: courseExtId || undefined,
          courseName: (courseMap.get(courseExtId) ?? courseExtId) || undefined,
          title: `Course grade: ${courseMap.get(courseExtId) ?? courseExtId} — ${(g['percentGrade'] as number) ?? '—'}%`,
          description: (g['letterGrade'] as string) ?? undefined,
          severity: 'neutral',
          metadata: { percentGrade: g['percentGrade'], date: dateStr },
        });
      }

      events.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
      const hasMore = events.length > limit;
      const sliced = events.slice(0, limit);

      res.status(200).json({
        studentId: studentDbId,
        events: sliced,
        hasMore,
      } as IActivityTimelineResponse);
    })
  );

  /**
   * GET /api/students/:id/assignment-workflow
   * Flat list of all assignments across courses with optional query filters.
   */
  router.get(
    '/:id/assignment-workflow',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId } = req.params;
      if (!studentDbId) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const dataUserId = student.dataUserId();
      const assignmentFilter = (await slcQueryForChild(config.database, student)) ?? {
        userId: '__none__',
      };

      const assignmentsColl = config.database.collection('slc_assignments');
      const coursesColl = config.database.collection('slc_courses');
      const gradeSnapshotsColl = config.database.collection('slc_grade_snapshots');

      const [rawAssignmentDocs, gradeDocs] = await Promise.all([
        assignmentsColl.find(assignmentFilter).toArray(),
        gradeSnapshotsColl.find(assignmentFilter).toArray(),
      ]);
      // Skyward lists missing work twice and never clears its missing list: count it once.
      const assignmentDocs = collapseSkywardMissingRows(rawAssignmentDocs);
      const workflowCourseIds = [
        ...new Set(
          [...assignmentDocs, ...gradeDocs]
            .map((d) => d['courseExternalId'] as string | undefined)
            .filter((id): id is string => typeof id === 'string' && id !== '')
        ),
      ];
      const courseDocs =
        workflowCourseIds.length === 0
          ? []
          : await coursesColl
              .find({ userId: dataUserId, deletedAt: null, externalId: { $in: workflowCourseIds } })
              .toArray();

      const courseMap = new Map<string, string>();
      for (const c of courseDocs) {
        const extId = c['externalId'] as string;
        const rec = c['record'] as Record<string, unknown> | undefined;
        const name = (rec?.['name'] as string) ?? extId;
        if (extId) courseMap.set(extId, name);
      }

      const latestGradeByCourse = new Map<
        string,
        { percent: number; asOf: string; letterGrade?: string }
      >();
      for (const g of gradeDocs) {
        const gRec = g['record'] as Record<string, unknown> | undefined;
        const courseExtId = (g['courseExternalId'] ?? gRec?.['courseExternalId']) as
          string | undefined;
        if (!courseExtId) continue;
        const asOf = (gRec?.['asOfDate'] as string) ?? '';
        const raw = (gRec?.['percentGrade'] ?? gRec?.['grade']) as number | undefined;
        const percent = typeof raw === 'number' ? raw : NaN;
        if (isNaN(percent)) continue;
        const prev = latestGradeByCourse.get(courseExtId);
        if (!prev || asOf >= prev.asOf) {
          latestGradeByCourse.set(courseExtId, {
            percent,
            asOf,
            letterGrade: gRec?.['letterGrade'] as string | undefined,
          });
        }
      }

      const now = new Date();
      const nowMs = now.getTime();

      const statusParam = (req.query['status'] as string)?.trim();
      const statusSet =
        statusParam?.length > 0
          ? new Set(statusParam.split(',').map((s) => s.trim().toLowerCase()))
          : null;
      const courseParam = (req.query['course'] as string)?.trim() || null;
      const categoryParam = (req.query['category'] as string)?.trim();
      const categorySet =
        categoryParam?.length > 0 ? new Set(categoryParam.split(',').map((c) => c.trim())) : null;
      const fromParam = (req.query['from'] as string)?.trim();
      const toParam = (req.query['to'] as string)?.trim();
      const fromDate = fromParam ? new Date(fromParam) : null;
      const toDate = toParam ? new Date(toParam) : null;
      const upcomingOnly = req.query['upcoming'] === 'true' || req.query['upcoming'] === '1';

      const assignments: IWorkflowAssignment[] = [];
      for (const doc of assignmentDocs) {
        const record = (doc['record'] ?? {}) as Record<string, unknown>;
        const externalId = (doc['externalId'] as string) ?? '';
        const courseExternalId = (doc['courseExternalId'] as string) ?? '';
        const title = (record['title'] as string) ?? 'Assignment';
        const dueAt = record['dueAt'] as string | undefined;
        const assignedAt = record['assignedAt'] as string | undefined;
        const rawStatus = (record['status'] as string) ?? 'unknown';
        const status = rawStatus as WorkflowAssignmentStatus;
        const category = record['category'] as string | undefined;
        const pointsPossible =
          typeof record['pointsPossible'] === 'number' ? record['pointsPossible'] : undefined;
        const pointsEarned =
          typeof record['pointsEarned'] === 'number' ? record['pointsEarned'] : undefined;
        const percentScore =
          typeof record['percentScore'] === 'number' ? record['percentScore'] : undefined;
        const letterGrade = record['letterGrade'] as string | undefined;
        const teacherFeedback = record['teacherFeedback'] as string | undefined;
        const submittedAt = record['submittedAt'] as string | undefined;
        const gradedAt = record['gradedAt'] as string | undefined;
        const isLate = Boolean(record['isLate']);
        const isMissing = Boolean(record['isMissing']);
        const dueMs = dueAt ? new Date(dueAt).getTime() : null;
        const isOverdue = dueMs != null && dueMs < nowMs;
        const isUpcoming = dueMs != null && dueMs >= nowMs;

        if (statusSet != null && !statusSet.has(rawStatus.toLowerCase())) continue;
        if (courseParam != null && courseExternalId !== courseParam) continue;
        if (categorySet != null && category != null && !categorySet.has(category)) continue;
        if (fromDate != null && dueAt != null && new Date(dueAt) < fromDate) continue;
        if (toDate != null && dueAt != null && new Date(dueAt) > toDate) continue;
        if (upcomingOnly && !isUpcoming) continue;

        const courseName = courseMap.get(courseExternalId) ?? courseExternalId;
        const gradeInfo = latestGradeByCourse.get(courseExternalId);

        const studentNote = (doc['studentNote'] as string) ?? undefined;
        const studentStatus = (doc['studentStatus'] as string) ?? undefined;

        assignments.push({
          externalId,
          title,
          dueAt,
          assignedAt,
          status,
          category,
          pointsPossible,
          pointsEarned,
          percentScore,
          letterGrade,
          isLate,
          isMissing,
          isOverdue,
          isUpcoming,
          courseExternalId,
          courseName,
          courseGrade: gradeInfo?.percent,
          courseLetterGrade: gradeInfo?.letterGrade,
          teacherFeedback,
          submittedAt,
          gradedAt,
          studentNote,
          studentStatus,
        });
      }

      let missing = 0;
      let late = 0;
      let graded = 0;
      let upcoming = 0;
      for (const a of assignments) {
        if (a.isMissing || a.status === 'missing') missing++;
        if (a.isLate || a.status === 'late') late++;
        if (a.status === 'graded') graded++;
        if (a.isUpcoming) upcoming++;
      }

      res.status(200).json({
        studentId: studentDbId,
        studentName: student.name,
        assignments,
        summary: {
          total: assignments.length,
          missing,
          late,
          graded,
          upcoming,
        },
      } as IAssignmentWorkflowResponse);
    })
  );

  /**
   * GET /api/students/:id/assignments/:externalId/history
   * Grade/status change history for a single assignment (from _history array on doc).
   */
  router.get(
    '/:id/assignments/:externalId/history',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId, externalId: assignmentExternalId } = req.params;
      if (!studentDbId || !assignmentExternalId) {
        throw new ValidationError('Missing student ID or assignment external ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const dataUserId = student.dataUserId();
      const studentExternalId = student.studentId ?? '';
      const assignmentsColl = config.database.collection('slc_assignments');
      const coursesColl = config.database.collection('slc_courses');

      const doc = await assignmentsColl.findOne({
        userId: dataUserId,
        externalId: assignmentExternalId,
        deletedAt: null,
        $or: [{ studentId: studentDbId }, ...(studentExternalId ? [{ studentExternalId }] : [])],
      });

      if (!doc) {
        throw new NotFoundError('Assignment not found');
      }

      const record = (doc['record'] ?? {}) as Record<string, unknown>;
      const title = (record['title'] as string) ?? 'Assignment';
      const courseExternalId = (doc['courseExternalId'] as string) ?? '';
      let courseName = courseExternalId;
      if (courseExternalId) {
        const courseDoc = await coursesColl.findOne({
          userId: dataUserId,
          externalId: courseExternalId,
          deletedAt: null,
        });
        if (courseDoc) {
          const rec = courseDoc['record'] as Record<string, unknown> | undefined;
          courseName = (rec?.['name'] as string) ?? courseExternalId;
        }
      }

      const rawHistory = (doc['_history'] as IAssignmentHistoryEntry[] | undefined) ?? [];
      const history = rawHistory.slice().sort((a, b) => {
        const tA = new Date(a.observedAt).getTime();
        const tB = new Date(b.observedAt).getTime();
        return tA - tB;
      });

      res.status(200).json({
        externalId: assignmentExternalId,
        title,
        courseName,
        history,
      } as IAssignmentHistoryResponse);
    })
  );

  /**
   * PUT /api/students/:id/assignments/:externalId/note
   * Set student note (e.g. "What have you done?") on an assignment.
   */
  router.put(
    '/:id/assignments/:externalId/note',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId, externalId: assignmentExternalId } = req.params;
      if (!studentDbId || !assignmentExternalId) {
        throw new ValidationError('Missing student ID or assignment external ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const dataUserId = student.dataUserId();
      const body = req.body as { note?: string };
      const note = typeof body.note === 'string' ? body.note.trim() : '';

      const studentExternalId = student.studentId ?? '';
      const assignmentsColl = config.database.collection('slc_assignments');

      const result = await assignmentsColl.updateOne(
        {
          userId: dataUserId,
          externalId: assignmentExternalId,
          deletedAt: null,
          $or: [{ studentId: studentDbId }, ...(studentExternalId ? [{ studentExternalId }] : [])],
        },
        { $set: { studentNote: note, updatedAt: new Date() } }
      );

      if (result.matchedCount === 0) {
        throw new NotFoundError('Assignment not found');
      }

      res.status(200).json({ success: true, note });
    })
  );

  const VALID_STUDENT_STATUSES = new Set(['not_started', 'working_on_it', 'need_help', 'done']);

  /**
   * PUT /api/students/:id/assignments/:externalId/status
   * Set student progress status on an assignment.
   */
  router.put(
    '/:id/assignments/:externalId/status',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId, externalId: assignmentExternalId } = req.params;
      if (!studentDbId || !assignmentExternalId) {
        throw new ValidationError('Missing student ID or assignment external ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const dataUserId = student.dataUserId();
      const body = req.body as { status?: string | null };
      const status = body.status === null || body.status === '' ? null : body.status;
      if (status !== null && (typeof status !== 'string' || !VALID_STUDENT_STATUSES.has(status))) {
        throw new ValidationError(
          `Invalid status. Must be one of: ${[...VALID_STUDENT_STATUSES].join(', ')}`
        );
      }
      // "Need help" is the student's own ask (it alerts the adults and stamps the ask time);
      // a parent setting it would show "Asked for help" that nobody asked for.
      if (status === 'need_help') {
        throw new ValidationError(
          'Only the student can ask for help. need_help is set from the student studio.'
        );
      }

      const studentExternalId = student.studentId ?? '';
      const assignmentsColl = config.database.collection('slc_assignments');

      const result = await assignmentsColl.updateOne(
        {
          userId: dataUserId,
          externalId: assignmentExternalId,
          deletedAt: null,
          $or: [{ studentId: studentDbId }, ...(studentExternalId ? [{ studentExternalId }] : [])],
        },
        {
          $set: { studentStatus: status, updatedAt: new Date() },
          // Any status a parent sets ends the ask: drop the student's note and ask time.
          $unset: HELP_FIELDS_UNSET,
        }
      );

      if (result.matchedCount === 0) {
        throw new NotFoundError('Assignment not found');
      }

      res.status(200).json({ success: true, studentStatus: status });
    })
  );

  const COMMENTS_COLLECTION = 'slc_assignment_comments';

  /**
   * GET /api/students/:id/assignments/:externalId/comments
   * List comments on an assignment (chronological).
   */
  router.get(
    '/:id/assignments/:externalId/comments',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId, externalId: assignmentExternalId } = req.params;
      if (!studentDbId || !assignmentExternalId) {
        throw new ValidationError('Missing student ID or assignment external ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const dataUserId = student.dataUserId();
      const assignmentsColl = config.database.collection('slc_assignments');
      const assignmentDoc = await assignmentsColl.findOne({
        userId: dataUserId,
        externalId: assignmentExternalId,
        deletedAt: null,
        $or: [
          { studentId: studentDbId },
          ...(student.studentId ? [{ studentExternalId: student.studentId }] : []),
        ],
      });
      if (!assignmentDoc) {
        throw new NotFoundError('Assignment not found');
      }
      const courseExternalId =
        (assignmentDoc['courseExternalId'] as string) ||
        ((assignmentDoc['record'] as Record<string, unknown>)?.['courseExternalId'] as string) ||
        '';
      const commentsColl = config.database.collection(COMMENTS_COLLECTION);
      const cursor = commentsColl.find(
        {
          userId: dataUserId,
          assignmentExternalId,
          courseExternalId,
          deletedAt: { $in: [null, undefined] },
        },
        { sort: { createdAt: 1 } }
      );
      const docs = await cursor.toArray();
      const list = docs.map((d) => ({
        id: (d['_id'] as ObjectId).toString(),
        authorEmail: d['authorEmail'] as string,
        authorName: d['authorName'] as string,
        authorRole: d['authorRole'] as 'parent' | 'student' | 'owner',
        body: d['body'] as string,
        createdAt: (d['createdAt'] as Date).toISOString(),
      }));
      res.status(200).json(list);
    })
  );

  /**
   * POST /api/students/:id/assignments/:externalId/comments
   * Add a comment. Body: { body: string, authorName?: string }.
   */
  router.post(
    '/:id/assignments/:externalId/comments',
    asyncHandler(async (req: Request, res: Response) => {
      const authReq = req as IAuthenticatedRequest;
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const userEmail = authReq.userEmail ?? '';
      const { id: studentDbId, externalId: assignmentExternalId } = req.params;
      if (!studentDbId || !assignmentExternalId) {
        throw new ValidationError('Missing student ID or assignment external ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const dataUserId = student.dataUserId();
      const assignmentsColl = config.database.collection('slc_assignments');
      const assignmentDoc = await assignmentsColl.findOne({
        userId: dataUserId,
        externalId: assignmentExternalId,
        deletedAt: null,
        $or: [
          { studentId: studentDbId },
          ...(student.studentId ? [{ studentExternalId: student.studentId }] : []),
        ],
      });
      if (!assignmentDoc) {
        throw new NotFoundError('Assignment not found');
      }
      const courseExternalId =
        (assignmentDoc['courseExternalId'] as string) ||
        ((assignmentDoc['record'] as Record<string, unknown>)?.['courseExternalId'] as string) ||
        '';
      const bodyPayload = req.body as { body?: string; authorName?: string };
      const body = typeof bodyPayload.body === 'string' ? bodyPayload.body.trim() : '';
      if (!body) {
        throw new ValidationError('Missing or empty body');
      }
      const authorName =
        typeof bodyPayload.authorName === 'string' && bodyPayload.authorName.trim()
          ? bodyPayload.authorName.trim()
          : userEmail || 'User';
      const isOwner = student.userId.toString() === userId;
      const sharedContact = student.sharedWith?.find((s) => s.userId === userId);
      const authorRole: 'parent' | 'student' | 'owner' = isOwner
        ? 'owner'
        : sharedContact
          ? 'parent'
          : 'owner';
      const commentsColl = config.database.collection(COMMENTS_COLLECTION);
      const now = new Date();
      const insertResult = await commentsColl.insertOne({
        userId: dataUserId, // tenant = owner (household comment thread)
        authorUserId: userId, // actor who wrote it
        assignmentExternalId,
        courseExternalId,
        studentExternalId: student.studentId ?? undefined,
        authorEmail: userEmail,
        authorName,
        authorRole,
        body,
        createdAt: now,
        updatedAt: now,
      });
      const id = (insertResult.insertedId as ObjectId).toString();
      res.status(201).json({
        id,
        authorEmail: userEmail,
        authorName,
        authorRole,
        body,
        createdAt: now.toISOString(),
      });
    })
  );

  /**
   * DELETE /api/students/:id/assignments/:externalId/comments/:commentId
   * Soft-delete a comment. Author or account owner only.
   */
  router.delete(
    '/:id/assignments/:externalId/comments/:commentId',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentDbId, externalId: assignmentExternalId, commentId } = req.params;
      if (!studentDbId || !assignmentExternalId || !commentId) {
        throw new ValidationError('Missing student ID, assignment external ID, or comment ID');
      }
      const student = await studentRepository.findById(studentDbId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const dataUserId = student.dataUserId();
      let commentObjectId: ObjectId;
      try {
        commentObjectId = new ObjectId(commentId);
      } catch {
        throw new ValidationError('Invalid comment ID');
      }
      const commentsColl = config.database.collection(COMMENTS_COLLECTION);
      const doc = await commentsColl.findOne({
        _id: commentObjectId,
        userId: dataUserId,
        assignmentExternalId,
        deletedAt: { $in: [null, undefined] },
      });
      if (!doc) {
        throw new NotFoundError('Comment not found');
      }
      const isAuthor =
        (doc['authorUserId'] as string | undefined) === userId ||
        (doc['userId'] as string) === userId;
      const isOwner = student.userId.toString() === userId;
      if (!isAuthor && !isOwner) {
        throw new ForbiddenError('Not allowed to delete this comment');
      }
      const now = new Date();
      await commentsColl.updateOne(
        { _id: commentObjectId },
        { $set: { deletedAt: now, updatedAt: now } }
      );
      res.status(200).json({ success: true });
    })
  );

  /**
   * POST /api/students
   * Create a new student.
   */
  router.post(
    '/',
    asyncHandler(async (req: Request, res: Response) => {
      const authReq = req as IAuthenticatedRequest;
      const userId = authReq.userId;

      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      const { name, grade, studentId } = req.body as {
        name?: string;
        grade?: number;
        studentId?: string;
      };

      if (!name) {
        throw new ValidationError('Missing required field: name');
      }

      const planLimitRefusal = await studentPlanLimitRefusal(config.database, userId);
      if (planLimitRefusal) {
        res.status(403).json(planLimitRefusal);
        return;
      }

      const student = await studentRepository.create({
        userId: new ObjectId(userId),
        name,
        grade,
        studentId,
      });

      // A student created without an external id (the phone app does this) is keyed
      // by its own id, which is what the phone sends as studentExternalId on sync.
      let resolvedStudentId = student.studentId;
      if (!resolvedStudentId && student._id) {
        resolvedStudentId = student._id.toString();
        await studentRepository.update(student._id, { studentId: resolvedStudentId });
      }

      res.status(201).json({
        ...toStudentListItem(student, userId),
        studentId: resolvedStudentId,
        stats: student.stats,
      });
    })
  );

  /**
   * PUT /api/students/:id
   * Update student.
   */
  router.put(
    '/:id',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id } = req.params;
      if (!id) {
        throw new ValidationError('Missing student ID');
      }
      const existing = await studentRepository.findById(id);
      if (!existing || !existing.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      if (!existing.canAdmin(userId)) {
        throw new ForbiddenError('Only the owner or an admin can edit this student');
      }

      const updates = req.body as Partial<IStudentData>;

      const student = await studentRepository.update(id, updates);
      if (!student) {
        throw new NotFoundError('Student not found');
      }

      res.status(200).json({
        ...toStudentListItem(student, userId),
        stats: student.stats,
        dataSources: student.dataSources,
        alertPreferences: student.alertPreferences,
        alertEmail: student.alertEmail,
      });
    })
  );

  /**
   * DELETE /api/students/:id
   * Delete student.
   */
  router.delete(
    '/:id',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id } = req.params;
      if (!id) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(id);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      if (!student.isOwner(userId)) {
        throw new ForbiddenError('Only the owner can remove a student');
      }
      const deleted = await studentRepository.delete(id);
      if (!deleted) {
        throw new NotFoundError('Student not found');
      }
      res.status(200).json({ success: true });
    })
  );

  // --- Student data sources (must be before /:id to avoid matching "sources" as id) ---

  /**
   * GET /api/students/:id/sources
   * List data sources for a student.
   */
  router.get(
    '/:id/sources',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId } = req.params;
      if (!studentId) {
        throw new ValidationError('Missing student ID');
      }
      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const sources: ISourceListItem[] = [];
      const bindings = await bindingRepository.findByStudentId(student.dataUserId(), studentId);

      for (const binding of bindings) {
        const ingestSource = await ingestSourceRepository.findByUserIdAndSourceId(
          student.dataUserId(),
          binding.sourceId
        );
        if (!ingestSource) continue;
        const ds = student.dataSources.find((row) => row.id === binding.sourceId);
        sources.push({
          id: binding.sourceId,
          pluginId: ingestSource.adapterId,
          provider: ingestSource.provider,
          displayName: ingestSource.displayName,
          portalBaseUrl: ingestSource.portalBaseUrl,
          enabled: ds?.enabled ?? true,
          schedule: ds?.schedule ?? 'manual',
          dataTypes: ds?.dataTypes ? [...ds.dataTypes] : [],
          status: ds?.status ?? 'active',
          hasCredentials: Boolean(ds?.credentials?.encrypted),
          lastScraped: ds?.lastScraped?.toISOString(),
          lastSuccess: ds?.lastSuccess?.toISOString(),
          lastSuccessAt: ds?.lastSuccessAt?.toISOString(),
          lastRunId: ds?.lastRunId,
          lastCounts: ds?.lastCounts,
          lastError: ds?.lastError ?? null,
          portalAccountId: binding.portalAccountId,
        });
      }

      res.status(200).json(sources);
    })
  );

  /**
   * POST /api/students/:id/sources
   * Add a data source to a student.
   */
  router.post(
    '/:id/sources',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId } = req.params;
      if (!studentId) {
        throw new ValidationError('Missing student ID');
      }
      const parsed = addSourceSchema.safeParse(req.body);
      if (!parsed.success) {
        throw ValidationError.fromZod(parsed.error);
      }
      const body = parsed.data;

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      if (!student.canAdmin(userId)) {
        throw new ForbiddenError('Only the owner or an admin can manage portal sources');
      }

      const sourceId = randomUUID();
      await ingestSourceRepository.upsert({
        userId: student.dataUserId(),
        sourceId,
        provider: body.provider,
        adapterId: body.adapterId,
        displayName: body.displayName,
        portalBaseUrl: body.portalBaseUrl || undefined,
      });

      const portalUrl = body.portalBaseUrl?.trim() ?? `https://manual.${body.provider}.local`;
      const institutionExternalId =
        portalUrl.replace(/^https?:\/\//, '').replace(/\/.*$/, '') || 'manual';
      const portalAccount = await portalAccountRepository.upsertByHost({
        userId: student.dataUserId(),
        provider: body.provider,
        adapterId: body.adapterId,
        portalBaseUrl: portalUrl,
        institutionExternalId,
        displayName: body.displayName,
      });
      const studentExternalId =
        student.studentId?.split(':', 2).pop() ?? student.studentId ?? studentId;
      await bindingRepository.upsert({
        userId: student.dataUserId(),
        portalAccountId: portalAccount.portalAccountId,
        studentId,
        sourceId,
        studentExternalId,
      });

      const newDataSource: IDataSource = {
        id: sourceId,
        pluginId: body.adapterId,
        enabled: true,
        schedule: body.schedule,
        dataTypes: [...body.dataTypes],
        status: 'active',
        ...(body.portalBaseUrl
          ? {
              baseUrl: body.portalBaseUrl,
              config: { institutionUrl: body.portalBaseUrl },
            }
          : {}),
      };
      const updatedDataSources = [...student.dataSources, newDataSource];
      const updated = await studentRepository.update(studentId, {
        dataSources: updatedDataSources,
      });
      if (!updated) {
        res.status(500).json({ success: false, error: 'Failed to update student' });
        return;
      }

      const ingestSource = await ingestSourceRepository.findByUserIdAndSourceId(
        student.dataUserId(),
        sourceId
      );
      res.status(201).json({
        id: sourceId,
        pluginId: body.adapterId,
        provider: body.provider,
        displayName: body.displayName,
        portalBaseUrl: ingestSource?.portalBaseUrl,
        enabled: true,
        schedule: body.schedule,
        dataTypes: body.dataTypes,
        status: 'active',
      });
    })
  );

  /**
   * PUT /api/students/:id/sources/:sourceId
   * Update a data source config for a student.
   */
  router.put(
    '/:id/sources/:sourceId',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId, sourceId } = req.params;
      if (!studentId || !sourceId) {
        throw new ValidationError('Missing student ID or source ID');
      }
      const parsed = updateSourceSchema.safeParse(req.body);
      if (!parsed.success) {
        throw ValidationError.fromZod(parsed.error);
      }
      const updates = parsed.data;

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      const idx = student.dataSources.findIndex((ds) => ds.id === sourceId);
      if (idx === -1) {
        throw new NotFoundError('Source not found');
      }

      const ds = student.dataSources[idx]!;
      const existingIngest = await ingestSourceRepository.findByUserIdAndSourceId(
        student.dataUserId(),
        sourceId
      );

      if (updates.displayName !== undefined || updates.portalBaseUrl !== undefined) {
        await ingestSourceRepository.upsert({
          userId: student.dataUserId(),
          sourceId,
          provider: existingIngest?.provider ?? '',
          adapterId: ds.pluginId,
          displayName: updates.displayName ?? existingIngest?.displayName ?? '',
          portalBaseUrl: updates.portalBaseUrl ?? existingIngest?.portalBaseUrl,
        });
      }

      const dataSourcesUpdated = student.dataSources.map((d) =>
        d.id === sourceId
          ? {
              ...d,
              schedule: updates.schedule ?? d.schedule,
              dataTypes: updates.dataTypes ?? d.dataTypes,
              enabled: updates.enabled ?? d.enabled,
            }
          : d
      );
      await studentRepository.update(studentId, { dataSources: dataSourcesUpdated });

      const ingestSource = await ingestSourceRepository.findByUserIdAndSourceId(
        student.dataUserId(),
        sourceId
      );
      const updatedDs = dataSourcesUpdated[idx]!;
      res.status(200).json({
        id: sourceId,
        pluginId: ds.pluginId,
        provider: ingestSource?.provider ?? '',
        displayName: ingestSource?.displayName ?? '',
        portalBaseUrl: ingestSource?.portalBaseUrl,
        enabled: updatedDs.enabled ?? ds.enabled,
        schedule: updatedDs.schedule ?? ds.schedule,
        dataTypes: updatedDs.dataTypes ?? ds.dataTypes ?? [],
        status: ds.status ?? 'active',
      });
    })
  );

  /**
   * PUT /api/students/:id/sources/:sourceId/credentials
   * Set or update API-token credentials for a source. Portal username/password (authType:'login')
   * is never accepted — school credentials are stored on the client device only.
   */
  router.put(
    '/:id/sources/:sourceId/credentials',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId, sourceId } = req.params;
      if (!studentId || !sourceId) {
        throw new ValidationError('Missing student ID or source ID');
      }

      if ((req.body as { authType?: string })?.authType === 'login') {
        throw new ValidationError(
          'Portal login credentials are stored on the client device (app, extension, or local CLI) and must not be sent to the server.'
        );
      }

      const parsed = credentialsSchema.safeParse(req.body);
      if (!parsed.success) {
        throw ValidationError.fromZod(parsed.error);
      }
      const credentials = parsed.data;

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      if (!student.canAdmin(userId)) {
        throw new ForbiddenError('Only the owner or an admin can manage portal sources');
      }

      const idx = student.dataSources.findIndex((ds) => ds.id === sourceId);
      if (idx === -1) {
        throw new NotFoundError('Source not found');
      }

      const plain = JSON.stringify(credentials);
      const encrypted = encryptCredentials(plain);
      if (!encrypted) {
        res.status(503).json({
          success: false,
          error: 'Credential encryption is not configured. Set CREDENTIALS_ENCRYPTION_KEY.',
        });
        return;
      }

      const updatedCredentials: IDataSourceCredentials = {
        encrypted: encrypted.encrypted,
        iv: encrypted.iv,
      };
      const dataSourcesUpdated = student.dataSources.map((d, i) =>
        i === idx ? { ...d, credentials: updatedCredentials } : d
      );
      await studentRepository.update(studentId, { dataSources: dataSourcesUpdated });

      res.status(200).json({ success: true, hasCredentials: true });
    })
  );

  /**
   * DELETE /api/students/:id/sources/:sourceId
   * Remove a data source from a student.
   */
  router.delete(
    '/:id/sources/:sourceId',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId, sourceId } = req.params;
      if (!studentId || !sourceId) {
        throw new ValidationError('Missing student ID or source ID');
      }

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      if (!student.canAdmin(userId)) {
        throw new ForbiddenError('Only the owner or an admin can manage portal sources');
      }

      const newDataSources = student.dataSources.filter((ds) => ds.id !== sourceId);
      if (newDataSources.length === student.dataSources.length) {
        throw new NotFoundError('Source not found');
      }

      await studentRepository.update(studentId, { dataSources: [...newDataSources] });
      await ingestSourceRepository.deleteByUserIdAndSourceId(student.dataUserId(), sourceId);

      res.status(200).json({ success: true });
    })
  );

  /**
   * GET /api/students/:id/sources/:sourceId/runs/:runId
   * One ingest run with coverage and warnings (parent JWT).
   */
  router.get(
    '/:id/sources/:sourceId/runs/:runId',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId, sourceId, runId } = req.params;
      if (!studentId || !sourceId || !runId) {
        throw new ValidationError('Missing student ID, source ID, or run ID');
      }

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const hasSource = await studentHasSource(student, studentId, sourceId);
      if (!hasSource) {
        throw new NotFoundError('Source not found');
      }

      const run = await ingestRunRepository.findByUserIdSourceIdAndRunId(
        student.dataUserId(),
        sourceId,
        runId
      );
      if (!run) {
        throw new NotFoundError('Run not found');
      }

      res.status(200).json(serializeIngestRunListItem(run));
    })
  );

  /**
   * GET /api/students/:id/sources/:sourceId/runs
   * List ingest runs for a source.
   */
  router.get(
    '/:id/sources/:sourceId/runs',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId, sourceId } = req.params;
      if (!studentId || !sourceId) {
        throw new ValidationError('Missing student ID or source ID');
      }

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const hasSource = await studentHasSource(student, studentId, sourceId);
      if (!hasSource) {
        throw new NotFoundError('Source not found');
      }

      const limitParam = req.query['limit'];
      const limit = typeof limitParam === 'string' ? parseInt(limitParam, 10) : 50;
      const runs = await ingestRunRepository.listByUserIdAndSourceId(
        student.dataUserId(),
        sourceId,
        limit
      );

      res.status(200).json(runs.map((r) => serializeIngestRunListItem(r)));
    })
  );

  /**
   * GET /api/students/:id/alerts
   * List alerts for a student.
   */
  router.get(
    '/:id/alerts',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId } = req.params;
      if (!studentId) {
        throw new ValidationError('Missing student ID');
      }

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      // Owner and accepted adults see the same rows; acknowledgement is the caller's (spec §4.5).
      res.status(200).json(await listStudentAlerts(student, userId, { alertRepository }));
    })
  );

  /**
   * POST /api/students/:id/sources/:sourceId/runs/trigger
   * Request client-led sync — parent opens mobile app to complete ingest.
   */
  router.post(
    '/:id/sources/:sourceId/runs/trigger',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const { id: studentId, sourceId } = req.params;
      if (!studentId || !sourceId) {
        throw new ValidationError('Missing student ID or source ID');
      }

      const student = await studentRepository.findById(studentId);
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }
      const hasSource = await studentHasSource(student, studentId, sourceId);
      if (!hasSource) {
        throw new NotFoundError('Source not found');
      }

      const syncRequestId = randomUUID();
      const createdAt = new Date();
      await config.database.collection('sync_requests').insertOne({
        syncRequestId,
        studentId,
        sourceId,
        dataUserId: student.dataUserId(),
        requestedByUserId: userId,
        reason: 'parent_web_trigger',
        createdAt,
        fulfilledAt: null,
      });

      const body: ITriggerSyncResponse = {
        message: 'Open Scholarmancy on your phone to sync',
        syncRequestId,
        studentId,
        sourceId,
        createdAt: createdAt.toISOString(),
      };
      res.status(202).json(body);
    })
  );

  // =========================================================================
  // DEPRECATED: /:id/parents/* are thin aliases of /:id/contacts/* (sharing-spec §4.3, D9).
  // Kept for one release while the web moves to /contacts (S2); then remove. Same handlers,
  // same rules: invites create a single-student invite group with a working email link,
  // accept/decline use the JWT email, removal is owner/admin only (self-removal = /api/sharing/leave).
  // =========================================================================
  router.get('/:id/parents', listContacts);
  router.post('/:id/parents/invite', addContact);
  router.post('/:id/parents/accept', acceptContact);
  router.post('/:id/parents/decline', declineContact);
  router.put('/:id/parents/:email/admin', setContactAdmin);
  router.delete('/:id/parents/:email', removeContact);

  /**
   * POST /api/students/:id/send-digest
   * Manually trigger a digest email for a student.
   * Body: { recipients?: 'all' | string[] }
   */
  router.post(
    '/:id/send-digest',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = getUserId(req);
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      const student = await studentRepository.findById(req.params['id'] ?? '');
      if (!student || !student.hasAccess(userId)) {
        throw new NotFoundError('Student not found');
      }

      // Only owner or admin can send digests
      if (!student.canAdmin(userId)) {
        throw new ForbiddenError('Only account owner or admin can send digests');
      }

      const { recipients, send: shouldSend = true } = req.body as {
        recipients?: 'all' | string[];
        send?: boolean;
      };
      const isPreview = shouldSend === false;

      // Get all potential recipients
      const owner = await config.database
        .collection('users')
        .findOne({ _id: new ObjectId(student.userId) });
      const allRecipients: Array<{ email: string; name?: string; role: string }> = [];

      // Add owner if opted in
      if (owner && student.ownerAlertPrefs?.receiveAlerts !== false) {
        allRecipients.push({
          email: owner['email'] as string,
          name: owner['name'] as string,
          role: 'owner',
        });
      }

      // Add shared parents if opted in
      for (const parent of student.sharedWith) {
        if (parent.status === 'accepted' && parent.receiveAlerts !== false) {
          allRecipients.push({
            email: parent.email,
            name: parent.name,
            role: parent.role,
          });
        }
      }

      // Filter recipients if specific emails requested
      let targetRecipients = allRecipients;
      if (recipients && recipients !== 'all') {
        const requestedEmails = Array.isArray(recipients) ? recipients : [recipients];
        targetRecipients = allRecipients.filter((r) =>
          requestedEmails.some((e) => e.toLowerCase() === r.email.toLowerCase())
        );
      }

      if (targetRecipients.length === 0) {
        throw new ValidationError('No recipients found or all opted out');
      }

      // Build full digest items from this child's rows only
      const digestFilter = (await slcQueryForChild(config.database, student)) ?? {
        userId: '__none__',
      };
      const gradeSnapshots = await config.database
        .collection('slc_grade_snapshots')
        .find(digestFilter)
        .toArray();
      // Skyward lists missing work twice and never clears its missing list: count it once.
      const assignmentDocs = collapseSkywardMissingRows(
        await config.database.collection('slc_assignments').find(digestFilter).toArray()
      );
      const digestCourseIds = [
        ...new Set(
          [...gradeSnapshots, ...assignmentDocs]
            .map((d) => d['courseExternalId'] as string | undefined)
            .filter((id): id is string => typeof id === 'string' && id !== '')
        ),
      ];
      const courseDocs =
        digestCourseIds.length === 0
          ? []
          : await config.database
              .collection('slc_courses')
              .find({
                userId: student.dataUserId(),
                deletedAt: null,
                externalId: { $in: digestCourseIds },
              })
              .toArray();

      // Build course name lookup
      const courseNameByExtId = new Map<string, string>();
      for (const c of courseDocs) {
        const extId = (c['externalId'] ?? c['courseExternalId']) as string | undefined;
        const title = (c['record'] as Record<string, unknown> | undefined)?.['title'] as
          string | undefined;
        if (extId && title) courseNameByExtId.set(extId, title);
      }

      // Build SIS grade map (prefer SIS providers)
      const SIS_PROVIDERS = new Set(['skyward', 'aeries']);
      const gradeByCourse = new Map<
        string,
        { percent: number; courseName: string; isSis: boolean; termStart?: string }
      >();
      for (const snap of gradeSnapshots) {
        const courseExtId = (snap['courseExternalId'] ??
          (snap['record'] as Record<string, unknown> | undefined)?.['courseExternalId']) as
          string | undefined;
        const percent = (snap['record'] as Record<string, unknown> | undefined)?.[
          'percentGrade'
        ] as number | undefined;
        if (!courseExtId || percent == null) continue;
        const provider = (snap['provider'] as string) ?? '';
        const isSis = SIS_PROVIDERS.has(provider);
        const existing = gradeByCourse.get(courseExtId);
        if (!existing || (isSis && !existing.isSis)) {
          const termStartRaw = (snap['record'] as Record<string, unknown> | undefined)?.[
            'termStart'
          ];
          gradeByCourse.set(courseExtId, {
            percent,
            courseName: courseNameByExtId.get(courseExtId) ?? courseExtId,
            isSis,
            ...(typeof termStartRaw === 'string' ? { termStart: termStartRaw } : {}),
          });
        }
      }

      // Count missing assignments per course
      const missingByCourse = new Map<string, number>();
      for (const a of assignmentDocs) {
        const rec = a['record'] as Record<string, unknown> | undefined;
        const status = rec?.['status'] as string | undefined;
        const courseExtId = (a['courseExternalId'] as string) ?? '';
        if (status === 'missing' && courseExtId) {
          missingByCourse.set(courseExtId, (missingByCourse.get(courseExtId) ?? 0) + 1);
        }
      }

      // Due dates of graded work per course, for telling a thin grade from a settled one.
      const gradedDueByCourse = new Map<string, Array<string | undefined>>();
      for (const a of assignmentDocs) {
        const rec = a['record'] as Record<string, unknown> | undefined;
        const courseExtId = (a['courseExternalId'] as string) ?? '';
        if (rec?.['status'] !== 'graded' || !courseExtId) continue;
        const list = gradedDueByCourse.get(courseExtId) ?? [];
        list.push(typeof rec['dueAt'] === 'string' ? rec['dueAt'] : undefined);
        gradedDueByCourse.set(courseExtId, list);
      }

      // Generate digest items from live data
      const digestItems: Array<Record<string, unknown>> = [];
      const now = new Date();
      const studentIdStr = student._id!.toString();
      const userIdStr = student.userId.toString();

      for (const [courseExtId, grade] of gradeByCourse) {
        const missing = missingByCourse.get(courseExtId) ?? 0;
        const name = grade.courseName;

        // A low grade built on the first scores of a new grading period is not a warning yet.
        const isThin = isThinGrade(grade.termStart, gradedDueByCourse.get(courseExtId) ?? []);
        // Failing grade alert (< 70%)
        if (grade.percent < 70 && !isThin) {
          for (const recipient of targetRecipients) {
            digestItems.push({
              userId: userIdStr,
              studentId: studentIdStr,
              studentName: student.name,
              recipientEmail: recipient.email,
              recipientType: recipient.role === 'owner' ? 'parent' : recipient.role,
              alertType: 'failing_grade',
              severity: 'critical',
              subject: `Failing Grade: ${name}`,
              body: `${student.name} has a ${grade.percent}% in ${name}${missing > 0 ? ` with ${missing} missing assignment${missing === 1 ? '' : 's'}` : ''}. This requires immediate attention.`,
              courseName: name,
              courseExternalId: courseExtId,
              createdAt: now,
            });
          }
        }
        // Below passing alert (70-74%)
        else if (grade.percent < 75 && !isThin) {
          for (const recipient of targetRecipients) {
            digestItems.push({
              userId: userIdStr,
              studentId: studentIdStr,
              studentName: student.name,
              recipientEmail: recipient.email,
              recipientType: recipient.role === 'owner' ? 'parent' : recipient.role,
              alertType: 'grade_drop',
              severity: 'warning',
              subject: `Below Passing: ${name}`,
              body: `${student.name}'s grade in ${name} is ${grade.percent}%, below the 75% passing threshold${missing > 0 ? `. ${missing} missing assignment${missing === 1 ? '' : 's'}.` : '.'}`,
              courseName: name,
              courseExternalId: courseExtId,
              createdAt: now,
            });
          }
        }
        // Missing assignments alert (passing but has missing work)
        else if (missing > 2) {
          for (const recipient of targetRecipients) {
            digestItems.push({
              userId: userIdStr,
              studentId: studentIdStr,
              studentName: student.name,
              recipientEmail: recipient.email,
              recipientType: recipient.role === 'owner' ? 'parent' : recipient.role,
              alertType: 'missing_assignment',
              severity: 'warning',
              subject: `Missing Assignments: ${name}`,
              body: `${student.name} has ${missing} missing assignment${missing === 1 ? '' : 's'} in ${name} (current grade: ${grade.percent}%).`,
              courseName: name,
              courseExternalId: courseExtId,
              createdAt: now,
            });
          }
        }
        // Strong performance (>= 90%)
        else if (grade.percent >= 90) {
          for (const recipient of targetRecipients) {
            digestItems.push({
              userId: userIdStr,
              studentId: studentIdStr,
              studentName: student.name,
              recipientEmail: recipient.email,
              recipientType: recipient.role === 'owner' ? 'parent' : recipient.role,
              alertType: 'grade_improvement',
              severity: 'positive',
              subject: `Strong Performance: ${name}`,
              body: `${student.name} is excelling in ${name} with a ${grade.percent}%. Keep up the great work!`,
              courseName: name,
              courseExternalId: courseExtId,
              createdAt: now,
            });
          }
        }
      }

      if (digestItems.length === 0) {
        // At minimum, send a status update
        for (const recipient of targetRecipients) {
          digestItems.push({
            userId: userIdStr,
            studentId: studentIdStr,
            studentName: student.name,
            recipientEmail: recipient.email,
            recipientType: recipient.role === 'owner' ? 'parent' : recipient.role,
            alertType: 'status_update',
            severity: 'info',
            subject: 'Academic Status Update',
            body: `${student.name}'s grades are all within normal range. No action items at this time.`,
            createdAt: now,
          });
        }
      }

      // Tag items with preview flag if send is disabled
      const finalItems = isPreview
        ? digestItems.map((item) => ({ ...item, preview: true }))
        : digestItems;
      await config.database.collection('email_digest_pending').insertMany(finalItems);

      // Optionally trigger immediate delivery (create a flush job)
      const flushJob = {
        type: 'flush_email_digests',
        status: 'pending',
        createdAt: new Date(),
        scheduledFor: new Date(),
        attempts: 0,
        maxAttempts: 3,
        name: `Manual digest - ${student.name}`,
        data: {
          userId: student.userId.toString(),
          immediate: true,
        },
      };

      const jobResult = await config.database.collection('jobs').insertOne(flushJob);

      res.status(200).json({
        success: true,
        message: isPreview
          ? `Preview digest generated for ${targetRecipients.length} recipient(s) — not sent`
          : `Digest queued for ${targetRecipients.length} recipient(s)`,
        preview: isPreview,
        recipients: targetRecipients.map((r) => ({
          email: r.email,
          name: r.name,
          role: r.role,
        })),
        jobId: jobResult.insertedId?.toString(),
      });
    })
  );

  return router;
}
