/**
 * ISP-sliced API interfaces for the mobile companion.
 * One concrete client may implement all; consumers depend on the slice they need.
 */

import type {
  ISanitizedPageSkeletonCapture,
  ISlcIngestEnvelopeV1,
  ISlcRunCoverage,
  IStudentListItem,
  IStudentCreateRequest,
  IStudentGradesResponse,
  IStudentMaterialsResponse,
  IAuthLoginResponse,
  IAuthUser,
  ITodayView,
  IWeekView,
  IWorkPackView,
  IStudentStatusUpdateResponse,
  StudentStatus,
  ISourceInviteIssueRequest,
  ISourceInviteIssueResponse,
  ISourceInvitePayload,
} from '@scholaracle/contracts';

export interface IAuthSession {
  login(email: string, password: string): Promise<IAuthLoginResponse>;
  register(email: string, password: string, name: string): Promise<IAuthLoginResponse>;
  logout(): Promise<void>;
  isLoggedIn(): Promise<boolean>;
  getSessionUser(): Promise<IAuthUser | null>;
}

/** Student studio slice. Parent screens must not depend on this. */
export interface IStudioApi {
  getStudioToday(): Promise<ITodayView>;
  getStudioWeek(): Promise<IWeekView>;
  getStudioWorkPack(assignmentExternalId: string): Promise<IWorkPackView>;
  patchStudioAssignmentStatus(
    assignmentExternalId: string,
    status: StudentStatus | null,
    note?: string
  ): Promise<IStudentStatusUpdateResponse>;
}

export interface IConnectorTokenProvider {
  getOrMintConnectorToken(options?: { forceRefresh?: boolean }): Promise<string>;
}

export interface IStudentReadApi {
  getStudents(): Promise<IStudentListItem[]>;
  createStudent(request: IStudentCreateRequest): Promise<IStudentListItem>;
  getStudentAssignments(studentId: string): Promise<readonly unknown[]>;
  getStudentGrades(studentId: string): Promise<IStudentGradesResponse>;
  getStudentMaterials(studentId: string): Promise<IStudentMaterialsResponse>;
  getStudentRuns(studentId: string): Promise<readonly unknown[]>;
}

export interface IEnvelopeUploader {
  uploadEnvelope(envelope: ISlcIngestEnvelopeV1, connectorToken: string): Promise<void>;
  reportRunFailure(params: {
    readonly runId: string;
    readonly sourceId: string;
    readonly connectorToken: string;
    readonly error: string;
    readonly clientMeta?: Readonly<Record<string, string>>;
    /** Where the run stopped and what was in hand: short plain text, no page content. */
    readonly context?: Readonly<Record<string, string>>;
  }): Promise<void>;
  uploadRunSkeleton(params: {
    readonly runId: string;
    readonly sourceId: string;
    readonly connectorToken: string;
    readonly payload: ISanitizedPageSkeletonCapture;
  }): Promise<void>;
}

export interface IPushRegistrar {
  registerPushToken(expoPushToken: string): Promise<void>;
  getPushToken(): Promise<string | null>;
}

export interface IRunRecorder {
  startRun(params: {
    runId: string;
    provider: string;
    studentExternalId: string;
    adapterVersion?: string;
    coreVersion?: string;
  }): Promise<void>;
  addPhase(
    runId: string,
    phase: { phase: string; message: string; timestamp: string; durationMs?: number }
  ): Promise<void>;
  completeRun(
    runId: string,
    result: {
      status: 'success' | 'failed' | 'in_progress';
      opCount?: number;
      errorMessage?: string;
      coverage?: ISlcRunCoverage;
      warnings?: readonly string[];
    }
  ): Promise<void>;
}

export interface ISourceInviteApi {
  redeemSourceInvite(token: string): Promise<ISourceInvitePayload>;
  issueSourceInvite(request: ISourceInviteIssueRequest): Promise<ISourceInviteIssueResponse>;
}
