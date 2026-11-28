/**
 * Wire contract for GET /api/students.
 *
 * Server is source of truth: packages/api/src/routes/students/students.ts
 * (list handler projection). Web keeps a hand-mirror at
 * packages/web/lib/api/students.ts — update it manually if this changes.
 */

import type { StudentAccess } from './sharing';

/** Student stats as serialized over JSON (dates become ISO strings). */
export interface IStudentStatsWire {
  readonly currentGPA?: number;
  readonly totalAssignments?: number;
  readonly missingAssignments?: number;
  readonly onTimeRate?: number;
  readonly lastUpdated?: string;
}

/** One entry of the GET /api/students response array. */
export interface IStudentListItem {
  /** Mongo ObjectId string — THE identifier for all /api/students/:id/* calls. */
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly grade?: number;
  /** External (SIS/portal) student id — used only for ingest-op matching, never as a URL param. */
  readonly studentId?: string;
  readonly stats?: IStudentStatsWire;
  /** What the caller may do with this student (owner / admin / member). */
  readonly access: StudentAccess;
  /** Adults who can see this student: the owner plus every accepted shared adult. */
  readonly peopleCount: number;
  /** Who shared the student with the caller; absent for students the caller owns. */
  readonly invitedBy?: {
    readonly userId: string;
    readonly name?: string;
  };
}

/** Request body of POST /api/students. */
export interface IStudentCreateRequest {
  readonly name: string;
  readonly grade?: number;
  readonly studentId?: string;
}

/** Request body of PUT /api/students/:id (fields the web edit form sends). */
export interface IStudentUpdateRequest {
  readonly name?: string;
  readonly grade?: number;
  readonly studentId?: string;
}

/**
 * Staff threads that cannot be tied to one child. GET /messages includes these
 * only for adults who can see every child of the owner.
 */
export const PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID = 'household';

export interface ISchoolMessageAttachment {
  readonly name: string;
  readonly url?: string;
}

/** One school post, notice, or message thread on GET /api/students/:id/messages. */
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
