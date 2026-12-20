'use client';

import Link from 'next/link';
import type { ICourseGrade } from '@/lib/api/students';
import { gradeColorClass } from '@/lib/grade-colors';
import {
  courseNumericGrade,
  formatCourseGradePrimary,
  formatCourseGradeSecondary,
} from '@/lib/grade-display';
import { SyncChangeMark } from '@/components/dashboard/SyncChangeMark';

export interface CourseGradeCardProps {
  studentId: string;
  course: ICourseGrade;
}

/** The school's code in words: SM1 → "Semester 1", EX2 → "Exam 2", FIN → "Final". */
function periodGradeLabel(code: string): string {
  const m = /^(SM|EX)(\d)$/i.exec(code);
  if (m) return `${m[1]!.toUpperCase() === 'SM' ? 'Semester' : 'Exam'} ${m[2]}`;
  return /^FIN/i.test(code) ? 'Final' : code;
}

export function CourseGradeCard({ studentId, course }: CourseGradeCardProps) {
  const isAtRisk = ['medium', 'high', 'critical'].includes(course.riskLevel);
  const numeric = courseNumericGrade(course);
  const colorClass = gradeColorClass(numeric, course.riskLevel);
  const href = `/dashboard/students/${studentId}/grades?course=${encodeURIComponent(course.courseExternalId)}`;
  const primary = formatCourseGradePrimary(course, 'letter');
  const secondary = formatCourseGradeSecondary(course, 'letter');

  return (
    <Link
      href={href}
      className="block rounded-lg border bg-card p-4 transition-colors hover:bg-muted/50"
      data-testid={`course-grade-card-${course.courseExternalId}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium">{course.courseName}</h3>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${colorClass}`}>{primary}</div>
          {secondary ? (
            <div className={`text-sm font-medium ${colorClass}`}>{secondary}</div>
          ) : null}
        </div>
        {isAtRisk || course.changedSinceLastSync ? (
          <div className="flex shrink-0 flex-col items-end gap-1">
            {isAtRisk && (
              <span className="shrink-0 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                At risk
              </span>
            )}
            <SyncChangeMark mark={course} data-testid="course-grade-card-sync-change" />
          </div>
        ) : null}
      </div>
      {(course.termGrades?.length ?? 0) > 1 && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="course-grade-earlier-terms">
          {`Earlier: ${(course.termGrades ?? [])
            .slice(1)
            .map((t) => `${t.termName} ${Math.round(t.percentGrade)}%`)
            .join(' · ')}`}
        </p>
      )}
      {(course.periodGrades?.length ?? 0) > 0 && (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="course-grade-period-grades">
          {(course.periodGrades ?? [])
            .map((m) => `${periodGradeLabel(m.label)} ${m.value}`)
            .join(' · ')}
        </p>
      )}
      {course.riskExplanation && (
        <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{course.riskExplanation}</p>
      )}
    </Link>
  );
}
