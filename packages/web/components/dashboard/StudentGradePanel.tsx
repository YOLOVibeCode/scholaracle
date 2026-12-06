'use client';

import Link from 'next/link';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import type { IStudent, IStudentGradesResponse, ICourseGrade } from '@/lib/api/students';
import { gradeBarColor, gradeTextColor } from '@/lib/grade-colors';
import {
  courseGradeBarWidth,
  courseNumericGrade,
  formatCourseGradeAria,
  formatCourseGradePrimary,
  formatCourseGradeSecondary,
} from '@/lib/grade-display';
import { SyncChangeMark, syncChangeAccessibleText } from '@/components/dashboard/SyncChangeMark';

/** Show letter grade prominently (default) or numeric score. Schools use different scales. */
export type GradeDisplayMode = 'letter' | 'score';

export interface StudentGradePanelProps {
  student: IStudent;
  grades: IStudentGradesResponse | null;
  loading?: boolean;
  /** 'letter' = letter grade prominent; 'score' = numeric % prominent. Default 'letter'. */
  displayMode?: GradeDisplayMode;
}

export interface GradeBarProps {
  course: ICourseGrade;
  studentId: string;
  displayMode?: GradeDisplayMode;
}

function GradeBar({ course, studentId, displayMode = 'letter' }: GradeBarProps) {
  const numeric = courseNumericGrade(course);
  const pct = courseGradeBarWidth(course);
  const gradesHref = `/dashboard/students/${studentId}/grades?course=${encodeURIComponent(course.courseExternalId)}`;
  const primary = formatCourseGradePrimary(course, displayMode);
  const secondary = formatCourseGradeSecondary(course, displayMode);

  return (
    <Link
      href={gradesHref}
      className="block space-y-1 rounded-md p-2 -m-2 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
      data-testid={`grade-bar-${course.courseExternalId}`}
      aria-label={`${course.courseName}: ${formatCourseGradeAria(course)}${
        course.changedSinceLastSync ? `. ${syncChangeAccessibleText(course)}` : ''
      }. View grade summary`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium truncate text-sm" title={course.courseName}>
          {course.courseName}
        </span>
        <div className="flex shrink-0 items-baseline gap-2">
          <span className={`text-xl font-bold tabular-nums ${gradeTextColor(numeric)}`}>
            {primary}
          </span>
          {secondary ? (
            <span className="text-xs tabular-nums text-muted-foreground">{secondary}</span>
          ) : null}
          <SyncChangeMark
            mark={course}
            variant="compact"
            data-testid={`grade-bar-sync-change-${course.courseExternalId}`}
          />
        </div>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full transition-[width] ${gradeBarColor(numeric)}`}
          style={{ width: `${pct}%` }}
          role="presentation"
          aria-hidden
        />
      </div>
    </Link>
  );
}

function PanelSkeleton() {
  return (
    <Card data-testid="student-grade-panel-skeleton">
      <CardHeader>
        <div className="h-6 w-32 animate-pulse rounded bg-muted" />
      </CardHeader>
      <CardContent className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="space-y-1">
            <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
            <div className="h-2 w-full animate-pulse rounded-full bg-muted" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function StudentGradePanel({
  student,
  grades,
  loading,
  displayMode = 'letter',
}: StudentGradePanelProps) {
  if (loading) {
    return <PanelSkeleton />;
  }

  const courseGrades = grades?.courseGrades ?? [];

  return (
    <Card data-testid={`student-grade-panel-${student.id}`}>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <Link
            href={`/dashboard/students/${student.id}/view`}
            className="text-lg font-semibold leading-tight hover:underline"
            data-testid={`student-grade-panel-name-${student.id}`}
          >
            {student.name}
          </Link>
          <Link
            href={`/dashboard/students/${student.id}/view`}
            className="text-xs font-medium text-primary hover:underline"
            data-testid={`student-grade-panel-view-link-${student.id}`}
          >
            View as student
          </Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {courseGrades.length > 0 ? (
          courseGrades.map((course) => (
            <GradeBar
              key={course.courseExternalId}
              course={course}
              studentId={student.id}
              displayMode={displayMode}
            />
          ))
        ) : (
          <div className="rounded-lg border border-dashed bg-muted/30 p-4 text-center">
            <p
              className="text-sm text-muted-foreground"
              data-testid={`student-grade-panel-empty-${student.id}`}
            >
              No grades yet
            </p>
            <Link
              href={`/dashboard/students/${student.id}/grades`}
              className="mt-2 inline-block text-sm font-medium text-primary hover:underline"
            >
              View grades
            </Link>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
