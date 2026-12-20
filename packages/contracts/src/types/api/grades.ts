/**
 * Wire contract for GET /api/students/:id/grades.
 *
 * Server is source of truth: packages/api/src/routes/students/students.ts
 * (grades handler). Web keeps a hand-mirror at packages/web/lib/api/students.ts
 * — update it manually if this changes.
 */

import type { ICourseGradeChangeMark, ISyncChangeMark } from './syncChange';

export type GradeSource = 'sis' | 'lms' | 'computed' | 'none';
export type GradeTrend = 'improving' | 'stable' | 'declining';
export type CourseRiskLevel = 'none' | 'low' | 'medium' | 'high' | 'critical';
export type CourseAssignmentStatus = 'missing' | 'submitted' | 'graded' | 'late' | 'unknown';

export interface ICourseGradeRubricScore {
  readonly criterion: string;
  readonly score?: number;
  readonly possiblePoints?: number;
  readonly rating?: string;
  readonly comments?: string;
}

export interface ICourseGradeAttachment {
  readonly name: string;
  readonly url?: string;
  readonly type?: string;
  /**
   * Signed URL for attachments hosted on our own asset server (24h TTL, no
   * auth header needed). Absent for raw school-portal URLs. Never cache.
   */
  readonly downloadUrl?: string;
}

export interface ICourseGradeAssignment extends ISyncChangeMark {
  /** Due before the grading period now running began: listed, but not counted in its totals. */
  readonly fromEarlierTerm?: boolean;
  readonly externalId: string;
  readonly title: string;
  readonly dueAt?: string;
  readonly status: CourseAssignmentStatus;
  readonly pointsPossible?: number;
  readonly pointsEarned?: number;
  readonly isOverdue: boolean;
  readonly weight?: number;
  readonly category?: string;
  readonly categoryWeight?: number;
  readonly rubricScores?: readonly ICourseGradeRubricScore[];
  readonly attachments?: readonly ICourseGradeAttachment[];
  /**
   * Assignment instructions / description HTML as scraped from the LMS.
   * Strip tags client-side for display; keep raw for link extraction.
   */
  readonly description?: string;
  /** Direct link to the assignment on the school portal (LMS URL). */
  readonly lmsUrl?: string;
  /** Portal that produced this row (`aeries`, `skyward`, `canvas`, …). */
  readonly provider?: string;
  /** When the portal last showed this row (ISO). */
  readonly observedAt?: string;
}

/** A class's grade for one grading period the school named, as last seen in that period. */
export interface ICourseTermGrade {
  /** The school's own label for the period (e.g. `2ND`). */
  readonly termName: string;
  readonly termStart?: string;
  readonly termEnd?: string;
  readonly percentGrade: number;
  /** The day that grade was seen (YYYY-MM-DD). */
  readonly asOfDate: string;
}

/** A semester, exam or final mark the school posted (label as the school words it, e.g. `SM1`). */
export interface ICoursePeriodGrade {
  readonly label: string;
  readonly value: string;
}

export interface ICourseGrade extends ICourseGradeChangeMark {
  readonly courseExternalId: string;
  readonly courseName: string;
  readonly officialGrade: number | null;
  readonly letterGrade: string | null;
  readonly gradeSource: GradeSource;
  readonly gradeBreakdown?: {
    readonly sisGrade?: number;
    readonly lmsGrade?: number;
    readonly computedGrade?: number;
  };
  /** One grade per grading period the school named, newest first (Skyward). */
  readonly termGrades?: readonly ICourseTermGrade[];
  /** Semester, exam and final marks, when the school has posted any. */
  readonly periodGrades?: readonly ICoursePeriodGrade[];
  readonly totalAssignments: number;
  readonly gradedAssignments: number;
  readonly missingAssignments: number;
  readonly lateAssignments: number;
  readonly totalPointsPossible: number;
  readonly totalPointsEarned: number;
  readonly recentTrend: GradeTrend;
  readonly riskLevel: CourseRiskLevel;
  readonly riskExplanation?: string;
  readonly materialCount: number;
  readonly assignments: readonly ICourseGradeAssignment[];
  /** Human-readable class meeting time from SIS scrape (not tutorial). */
  readonly classMeetingSummary?: string;
  /** Effective tutorial window (parent manual override or scrape). */
  readonly tutorialWindow?: string;
  readonly isTutorialManual?: boolean;
  readonly canResetTutorial?: boolean;
  /** Display names of the portals this class was joined from (Aeries + Canvas). */
  readonly sources?: readonly string[];
}

export interface IStudentGradesResponse {
  /** Echo of the :id path param (the Mongo ObjectId string). */
  readonly studentId: string;
  readonly studentName: string;
  /**
   * student.stats.currentGPA when present; otherwise the mean of non-null
   * officialGrade values (a 0-100 percentage, NOT a 4.0 GPA), rounded to 1dp.
   */
  readonly overallGPA: number;
  readonly courseGrades: readonly ICourseGrade[];
  readonly atRiskCourses: number;
  readonly aiOverview?: string;
  /** Course grades and assignments the latest sync of their source changed (each once). */
  readonly changesSinceLastSync?: number;
}
