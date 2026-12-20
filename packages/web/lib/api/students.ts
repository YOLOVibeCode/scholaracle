import type {
  ICourseGradeChangeMark,
  ISyncChangeMark,
  StudentAccess,
} from '@scholaracle/contracts';
import { apiClient } from './client';

export interface ISchoolMessageAttachment {
  readonly name: string;
  readonly url?: string;
}

export interface ISchoolMessage {
  readonly id: string;
  readonly subject: string;
  readonly body: string;
  readonly senderName: string;
  readonly sentAt: string;
  readonly category?: string;
  readonly provider?: string;
  readonly observedAt?: string;
  readonly attachments?: readonly ISchoolMessageAttachment[];
}

export interface IStudentSchoolMessagesResponse {
  readonly studentId: string;
  readonly messages: readonly ISchoolMessage[];
}

export type TermSummaryTextStyle = 'movers' | 'all';

export interface ITermSummaryView {
  readonly enabled: boolean;
  readonly textStyle: TermSummaryTextStyle;
}

export interface ITermSummaryPreviewMessage {
  readonly kind: 'closed' | 'marks';
  readonly text: string;
  readonly emailSubject: string;
  readonly emailBody: string;
}

export interface IStudent {
  /** End-of-term summaries for this child (on unless turned off). */
  readonly termSummary?: ITermSummaryView;
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  /** What the signed-in parent may do with this student (mirrors IStudentListItem.access). */
  readonly access: StudentAccess;
  /** The owner plus every accepted shared adult (mirrors IStudentListItem.peopleCount). */
  readonly peopleCount: number;
  /** Who shared the student with the signed-in parent; absent for students they own. */
  readonly invitedBy?: {
    readonly userId: string;
    readonly name?: string;
  };
  readonly grade: string;
  readonly school?: string;
  readonly studentId?: string;
  readonly stats?: {
    readonly currentGPA?: number;
    readonly totalAssignments?: number;
    readonly missingAssignments?: number;
  };
  readonly dataSources?: readonly unknown[];
  readonly alertPreferences?: {
    readonly useCustomSettings?: boolean;
    readonly gradeDrop?: number;
    readonly lowGradeThreshold?: number;
    readonly frequency?: string;
  };
}

export interface IStudentAlert {
  readonly id: string;
  readonly studentId: string;
  readonly type: string;
  readonly severity: string;
  readonly message: string;
  readonly acknowledged: boolean;
  readonly acknowledgedAt?: string;
  readonly createdAt: string;
}

export type AssignmentStatus = 'missing' | 'submitted' | 'graded' | 'late' | 'unknown';

export interface IAttachment {
  readonly name: string;
  readonly url?: string;
  readonly type?: string;
  /**
   * Signed URL for Scholaracle-hosted attachments (24h TTL). Absent for raw
   * school-portal URLs. Never cache.
   */
  readonly downloadUrl?: string;
}

export interface IRubricScore {
  readonly criterion: string;
  readonly score?: number;
  readonly possiblePoints?: number;
  readonly rating?: string;
  readonly comments?: string;
}

/** `ISyncChangeMark`: the latest sync of this row's source changed it ("New", "Now missing"…). */
export interface ICourseAssignment extends ISyncChangeMark {
  /** Due before the grading period now running began: not counted in its totals. */
  readonly fromEarlierTerm?: boolean;
  readonly externalId: string;
  readonly title: string;
  readonly dueAt?: string;
  readonly status: AssignmentStatus;
  readonly pointsPossible?: number;
  readonly pointsEarned?: number;
  readonly isOverdue: boolean;
  readonly weight?: number;
  readonly category?: string;
  readonly categoryWeight?: number;
  readonly rubricScores?: readonly IRubricScore[];
  readonly attachments?: readonly IAttachment[];
  /**
   * Assignment instructions / description HTML. Strip tags for display;
   * extract <a href> links for the work pack. Never cache.
   */
  readonly description?: string;
  /** Direct link to the assignment on the school portal. */
  readonly lmsUrl?: string;
  /** Portal that produced this row. */
  readonly provider?: string;
  /** When the portal last showed this row (ISO). */
  readonly observedAt?: string;
}

export type RiskLevel = 'none' | 'low' | 'medium' | 'high' | 'critical';
export type GradeSource = 'sis' | 'lms' | 'computed' | 'none';

/**
 * `ICourseGradeChangeMark`: the latest sync added this course ('new') or moved its grade
 * ('grade', with `changeDirection` up/down).
 */
/** A class's grade for one grading period the school named (last grade seen in it). */
export interface ICourseTermGrade {
  readonly termName: string;
  readonly termStart?: string;
  readonly termEnd?: string;
  readonly percentGrade: number;
  readonly asOfDate: string;
}

export interface ICoursePeriodGrade {
  readonly label: string;
  readonly value: string;
}

export interface ICourseGrade extends ICourseGradeChangeMark {
  /** Semester, exam and final marks the school posted. */
  readonly periodGrades?: readonly ICoursePeriodGrade[];
  /** One grade per grading period, newest first; the first is the one now running. */
  readonly termGrades?: readonly ICourseTermGrade[];
  readonly courseExternalId: string;
  readonly courseName: string;
  /** Legacy alias; prefer officialGrade. Missing when the portal sent no percent. */
  readonly grade?: number | null;
  readonly letterGrade: string | null;
  readonly officialGrade?: number | null;
  readonly gradeSource?: GradeSource;
  readonly gradeBreakdown?: {
    readonly sisGrade?: number;
    readonly lmsGrade?: number;
    readonly computedGrade?: number;
  };
  readonly totalAssignments: number;
  readonly gradedAssignments: number;
  readonly missingAssignments: number;
  readonly lateAssignments: number;
  readonly totalPointsPossible: number;
  readonly totalPointsEarned: number;
  readonly recentTrend: 'improving' | 'stable' | 'declining';
  readonly riskLevel: RiskLevel;
  readonly riskExplanation?: string;
  readonly materialCount?: number;
  readonly assignments: readonly ICourseAssignment[];
  readonly classMeetingSummary?: string;
  readonly tutorialWindow?: string;
  readonly isTutorialManual?: boolean;
  readonly canResetTutorial?: boolean;
  /** Display names of the portals this class was joined from. */
  readonly sources?: readonly string[];
}

export interface IStudentGradesResponse {
  readonly studentId: string;
  readonly studentName: string;
  readonly overallGPA: number;
  readonly courseGrades: readonly ICourseGrade[];
  readonly atRiskCourses: number;
  readonly aiOverview?: string;
  /** Course grades and assignments the latest sync of their source changed (each once). */
  readonly changesSinceLastSync?: number;
}

export interface IActionAsset {
  readonly assetId: string;
  readonly fileName: string;
  readonly materialType: string;
  readonly mimeType: string;
  readonly fileSize: number;
  readonly downloadUrl: string;
  /** Hash of stored bytes. Cache key is assetId + contentHash. */
  readonly contentHash?: string;
}

/** `ISyncChangeMark`: the latest sync of this assignment's source changed it. */
export interface IActionItem extends ISyncChangeMark {
  readonly assignmentExternalId: string;
  readonly title: string;
  readonly dueAt?: string;
  readonly status: string;
  readonly pointsPossible?: number;
  readonly pointsEarned?: number;
  readonly isOverdue: boolean;
  readonly course: {
    readonly externalId: string;
    readonly name: string;
    readonly currentGrade?: number;
    readonly letterGrade?: string;
    readonly riskLevel: string;
    /** The course grade's own latest-sync mark (kind 'new' or 'grade', with a direction). */
    readonly gradeChange?: ICourseGradeChangeMark;
  };
  readonly assets: readonly IActionAsset[];
  readonly materials: readonly IActionAsset[];
  readonly studentStatus?: string;
  readonly lastNudgedAt?: string;
  /** While studentStatus is need_help: when the student asked (ISO). */
  readonly askedForHelpAt?: string;
  /** While studentStatus is need_help: the student's optional note (at most 140 chars). */
  readonly studentNote?: string;
}

export interface IActionBucket {
  readonly id: 'needs_attention' | 'due_soon' | 'in_progress' | 'recently_graded' | 'caught_up';
  readonly label: string;
  readonly count: number;
  readonly items: readonly IActionItem[];
}

export interface IActionBoardResponse {
  readonly studentId: string;
  readonly studentName: string;
  readonly buckets: readonly IActionBucket[];
  /** This child's assignments and course grades the latest sync changed (each once). */
  readonly changesSinceLastSync?: number;
}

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

export type StudentStatus = 'not_started' | 'working_on_it' | 'need_help' | 'done';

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

export interface IActivityTimelineFilters {
  readonly course?: string;
  readonly assignment?: string;
  readonly types?: readonly string[];
  readonly from?: string;
  readonly to?: string;
  readonly limit?: number;
}

export interface ICommentResponse {
  readonly id: string;
  readonly authorEmail: string;
  readonly authorName: string;
  readonly authorRole: 'parent' | 'student' | 'owner';
  readonly body: string;
  readonly createdAt: string;
}

export interface ICreateStudentRequest {
  readonly name: string;
  readonly grade?: string;
  readonly school?: string;
}

export interface IGradeHistorySnapshot {
  readonly date: string;
  readonly percentGrade: number;
  readonly provider: string;
  readonly sourceType?: string;
}

export interface ICourseGradeHistory {
  readonly courseExternalId: string;
  readonly courseName: string;
  readonly snapshots: readonly IGradeHistorySnapshot[];
}

export interface IGradeHistoryResponse {
  readonly studentId: string;
  readonly courses: readonly ICourseGradeHistory[];
}

export interface ICourseMaterial {
  readonly externalId: string;
  readonly title: string;
  readonly type: string;
  readonly url?: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly postedAt?: string;
  readonly description?: string;
  readonly fileSize?: number;
  readonly assetId?: string;
  /**
   * Hash of the stored bytes. Cache key is assetId + contentHash.
   * downloadUrl is a 24h ticket — never cache that URL.
   */
  readonly contentHash?: string;
  readonly downloadUrl?: string;
  /** When 'authenticated', link requires school login; show lock indicator. */
  readonly linkAccessibility?: 'public' | 'authenticated' | 'unknown';
  readonly extractedText?: string;
  /** Non-null when this material is linked to a specific assignment. */
  readonly assignmentExternalId?: string | null;
}

export interface ICourseMaterials {
  readonly courseExternalId: string;
  readonly courseName: string;
  readonly materials: readonly ICourseMaterial[];
}

export interface IStudentMaterialsResponse {
  readonly studentId: string;
  readonly studentName: string;
  readonly totalMaterials: number;
  readonly courses: readonly ICourseMaterials[];
}

/**
 * Students API methods.
 */
export const studentsApi = {
  /**
   * Get all students for the current user.
   */
  async getAll(): Promise<readonly IStudent[]> {
    return await apiClient.get<readonly IStudent[]>('/students');
  },

  /**
   * Get student by ID.
   */
  async setTermSummary(
    id: string,
    patch: { enabled?: boolean; textStyle?: TermSummaryTextStyle | null }
  ): Promise<ITermSummaryView> {
    const res = await apiClient.put<{ termSummary: ITermSummaryView }>(
      `/students/${id}/term-summary`,
      patch
    );
    return res.termSummary;
  },

  /** What the next end-of-term messages would say. Sends nothing. */
  async previewTermSummary(id: string): Promise<readonly ITermSummaryPreviewMessage[]> {
    const res = await apiClient.get<{ messages: readonly ITermSummaryPreviewMessage[] }>(
      `/students/${id}/term-summary/preview`
    );
    return res?.messages ?? [];
  },

  async getById(id: string): Promise<IStudent | null> {
    return await apiClient.get<IStudent>(`/students/${id}`);
  },

  /**
   * Create a new student.
   */
  async create(student: ICreateStudentRequest): Promise<IStudent | null> {
    return await apiClient.post<IStudent>('/students', student);
  },

  /**
   * Update a student.
   */
  async update(
    id: string,
    updates: Partial<ICreateStudentRequest> & {
      studentId?: string;
      alertPreferences?: IStudent['alertPreferences'];
    }
  ): Promise<IStudent | null> {
    return await apiClient.put<IStudent>(`/students/${id}`, updates);
  },

  /**
   * Get alerts for a student.
   */
  async getAlerts(studentId: string): Promise<readonly IStudentAlert[]> {
    return await apiClient.get<readonly IStudentAlert[]>(`/students/${studentId}/alerts`);
  },

  /**
   * Delete a student.
   */
  async delete(id: string): Promise<boolean> {
    const response = await apiClient.delete<{ readonly success: boolean }>(`/students/${id}`);
    return response.success ?? false;
  },

  /**
   * Get per-course grades and assignment breakdown for a student.
   */
  async getGrades(id: string): Promise<IStudentGradesResponse | null> {
    const res = await apiClient.get<IStudentGradesResponse>(`/students/${id}/grades`);
    if (!res) return null;
    return {
      ...res,
      courseGrades: res.courseGrades.map((course) => ({
        ...course,
        grade: course.officialGrade ?? course.grade ?? null,
      })),
    };
  },

  async getSchoolMessages(id: string): Promise<IStudentSchoolMessagesResponse | null> {
    return await apiClient.get<IStudentSchoolMessagesResponse>(`/students/${id}/messages`);
  },

  async updateCourseTutorial(
    studentId: string,
    mergedCourseId: string,
    tutorialWindow: string
  ): Promise<boolean> {
    const response = await apiClient.request<{ tutorialWindow: string }>(
      `/students/${studentId}/courses/${encodeURIComponent(mergedCourseId)}/tutorial`,
      { method: 'PATCH', body: JSON.stringify({ tutorialWindow }) }
    );
    return Boolean(response.tutorialWindow);
  },

  async resetCourseTutorial(studentId: string, mergedCourseId: string): Promise<void> {
    await apiClient.delete<{ success: boolean }>(
      `/students/${studentId}/courses/${encodeURIComponent(mergedCourseId)}/tutorial`,
      {}
    );
  },

  /**
   * Get action board (buckets: needs_attention, due_soon, in_progress, recently_graded, caught_up) for a student.
   */
  async getActionBoard(id: string): Promise<IActionBoardResponse | null> {
    return await apiClient.get<IActionBoardResponse>(`/students/${id}/action-board`);
  },

  /**
   * Parent → student nudge. Max once per assignment per calendar day.
   */
  async nudge(
    studentId: string,
    assignmentExternalId: string
  ): Promise<{ success: boolean; lastNudgedAt?: string }> {
    return await apiClient.post<{ success: boolean; lastNudgedAt?: string }>(
      `/students/${studentId}/assignments/${encodeURIComponent(assignmentExternalId)}/nudge`
    );
  },

  /**
   * Get flat assignment workflow list for a student with optional filters.
   */
  async getAssignmentWorkflow(
    id: string,
    filters?: {
      readonly status?: string;
      readonly course?: string;
      readonly category?: string;
      readonly from?: string;
      readonly to?: string;
      readonly upcoming?: boolean;
    }
  ): Promise<IAssignmentWorkflowResponse | null> {
    const params = new URLSearchParams();
    if (filters?.status) params.set('status', filters.status);
    if (filters?.course) params.set('course', filters.course);
    if (filters?.category) params.set('category', filters.category);
    if (filters?.from) params.set('from', filters.from);
    if (filters?.to) params.set('to', filters.to);
    if (filters?.upcoming === true) params.set('upcoming', 'true');
    const query = params.toString() ? `?${params.toString()}` : '';
    return await apiClient.get<IAssignmentWorkflowResponse>(
      `/students/${id}/assignment-workflow${query}`
    );
  },

  /**
   * Get grade/status history for a single assignment.
   */
  async getAssignmentHistory(
    studentId: string,
    assignmentExternalId: string
  ): Promise<IAssignmentHistoryResponse | null> {
    return await apiClient.get<IAssignmentHistoryResponse>(
      `/students/${studentId}/assignments/${encodeURIComponent(assignmentExternalId)}/history`
    );
  },

  /**
   * Save student note ("What have you done?") for an assignment.
   */
  async saveAssignmentNote(
    studentId: string,
    assignmentExternalId: string,
    note: string
  ): Promise<boolean> {
    const res = await apiClient.put<{ success?: boolean }>(
      `/students/${studentId}/assignments/${encodeURIComponent(assignmentExternalId)}/note`,
      { note }
    );
    return res?.success ?? false;
  },

  /**
   * Set student progress status on an assignment.
   */
  async updateAssignmentStatus(
    studentId: string,
    assignmentExternalId: string,
    status: StudentStatus | null
  ): Promise<boolean> {
    const res = await apiClient.put<{ success?: boolean }>(
      `/students/${studentId}/assignments/${encodeURIComponent(assignmentExternalId)}/status`,
      { status }
    );
    return res?.success ?? false;
  },

  /**
   * Get unified activity timeline (grade changes, materials, alerts, comments, snapshots).
   */
  async getActivityTimeline(
    studentId: string,
    filters?: IActivityTimelineFilters
  ): Promise<IActivityTimelineResponse | null> {
    const params = new URLSearchParams();
    if (filters?.course) params.set('course', filters.course);
    if (filters?.assignment) params.set('assignment', filters.assignment);
    if (filters?.types?.length) params.set('types', filters.types.join(','));
    if (filters?.from) params.set('from', filters.from);
    if (filters?.to) params.set('to', filters.to);
    if (filters?.limit != null) params.set('limit', String(filters.limit));
    const query = params.toString() ? `?${params.toString()}` : '';
    return await apiClient.get<IActivityTimelineResponse>(
      `/students/${studentId}/activity${query}`
    );
  },

  /**
   * Get comments for an assignment (chronological).
   */
  async getAssignmentComments(
    studentId: string,
    assignmentExternalId: string
  ): Promise<readonly ICommentResponse[]> {
    const list = await apiClient.get<readonly ICommentResponse[]>(
      `/students/${studentId}/assignments/${encodeURIComponent(assignmentExternalId)}/comments`
    );
    return list ?? [];
  },

  /**
   * Add a comment on an assignment. Body and optional authorName.
   */
  async addAssignmentComment(
    studentId: string,
    assignmentExternalId: string,
    body: string,
    authorName?: string
  ): Promise<ICommentResponse | null> {
    return await apiClient.post<ICommentResponse>(
      `/students/${studentId}/assignments/${encodeURIComponent(assignmentExternalId)}/comments`,
      { body, authorName }
    );
  },

  /**
   * Soft-delete a comment. Author or account owner only.
   */
  async deleteAssignmentComment(
    studentId: string,
    assignmentExternalId: string,
    commentId: string
  ): Promise<boolean> {
    const res = await apiClient.delete<{ success?: boolean }>(
      `/students/${studentId}/assignments/${encodeURIComponent(assignmentExternalId)}/comments/${encodeURIComponent(commentId)}`
    );
    return res?.success ?? false;
  },

  async getGradeHistory(
    id: string,
    courseExternalId?: string,
    opts?: { readonly from?: string; readonly to?: string; readonly term?: string }
  ): Promise<IGradeHistoryResponse | null> {
    const params = new URLSearchParams();
    if (courseExternalId) params.set('course', courseExternalId);
    if (opts?.from) params.set('from', opts.from);
    if (opts?.to) params.set('to', opts.to);
    if (opts?.term) params.set('term', opts.term);
    const query = params.toString() ? `?${params.toString()}` : '';
    return await apiClient.get<IGradeHistoryResponse>(`/students/${id}/grade-history${query}`);
  },

  async archiveGradeHistory(id: string, before: string): Promise<void> {
    await apiClient.delete<{ readonly archived: number }>(
      `/students/${id}/grade-history?before=${encodeURIComponent(before)}`
    );
  },

  async getMaterials(
    id: string,
    opts?: { courseExternalId?: string; assignmentExternalId?: string }
  ): Promise<IStudentMaterialsResponse | null> {
    const params = new URLSearchParams();
    if (opts?.courseExternalId) params.set('course', opts.courseExternalId);
    if (opts?.assignmentExternalId) params.set('assignment', opts.assignmentExternalId);
    const query = params.toString() ? `?${params.toString()}` : '';
    return await apiClient.get<IStudentMaterialsResponse>(`/students/${id}/materials${query}`);
  },

  // ---------------------------------------------------------------------------
  // Family & guardians: see lib/api/sharing.ts (/sharing/* and /students/:id/contacts*).
  // ---------------------------------------------------------------------------

  /** Send a one-time magic login link to a student via email or SMS (owner only). */
  async sendStudentMagicLink(
    studentId: string,
    channel: 'email' | 'sms',
    to: string
  ): Promise<{ success: boolean; expiresAt?: string; message?: string }> {
    try {
      const res = await apiClient.post<{ success: boolean; expiresAt?: string }>(
        `/students/${studentId}/login/magic-link/send`,
        { channel, to }
      );
      return res;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to send login link';
      return { success: false, message: msg };
    }
  },

  /** Send a one-time magic login link to a shared-parent contact (canAdmin). */
  async sendContactMagicLink(
    studentId: string,
    contactEmail: string,
    channel: 'email' | 'sms',
    to?: string
  ): Promise<{ success: boolean; expiresAt?: string; message?: string }> {
    try {
      const res = await apiClient.post<{ success: boolean; expiresAt?: string }>(
        `/students/${studentId}/contacts/${encodeURIComponent(contactEmail)}/magic-link/send`,
        { channel, ...(to ? { to } : {}) }
      );
      return res;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to send login link';
      return { success: false, message: msg };
    }
  },
};
