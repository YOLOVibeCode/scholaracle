'use client';

import type { ICourseGrade, RiskLevel } from '@/lib/api/students';
import { gradeColorClass as _gradeColorClass } from '@/lib/grade-colors';
import { SourceTag } from '@/components/dashboard/SourceTag';
import { SyncChangeMark } from '@/components/dashboard/SyncChangeMark';
import {
  courseNumericGrade,
  formatCourseGradePrimary,
  formatCourseGradeSecondary,
} from '@/lib/grade-display';

export interface GradeSidebarProps {
  courseGrades: readonly ICourseGrade[];
  selectedCourseId?: string | null;
  onSelectCourse?: (courseExternalId: string) => void;
  /** When true, render as compact strip for use on student detail; when false, for drill-down page. */
  compact?: boolean;
}

/** @deprecated Import from \`@/lib/grade-colors\` directly. Kept for back-compat. */
export function gradeColorClass(grade: number | null | undefined, riskLevel: RiskLevel): string {
  return _gradeColorClass(grade, riskLevel);
}

export function borderRiskClass(riskLevel: RiskLevel): string {
  if (riskLevel === 'critical' || riskLevel === 'high')
    return 'border-l-4 border-l-amber-500 dark:border-l-amber-400';
  if (riskLevel === 'medium') return 'border-l-4 border-l-amber-400/70 dark:border-l-amber-500/70';
  return 'border-l-4 border-l-transparent';
}

export function riskBadgeClass(riskLevel: RiskLevel): string {
  if (riskLevel === 'critical') return 'bg-red-600 text-white dark:bg-red-500';
  if (riskLevel === 'high') return 'bg-amber-600 text-white dark:bg-amber-500';
  if (riskLevel === 'medium') return 'bg-amber-500/80 text-white dark:bg-amber-400/80';
  if (riskLevel === 'low') return 'bg-muted text-muted-foreground';
  return 'bg-muted/60 text-muted-foreground';
}

export function GradeSidebar({
  courseGrades,
  selectedCourseId,
  onSelectCourse,
  compact = false, // eslint-disable-line @typescript-eslint/no-unused-vars -- reserved for compact layout
}: GradeSidebarProps) {
  if (courseGrades.length === 0) {
    return (
      <div
        className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground"
        data-testid="grade-sidebar-empty"
      >
        No course grades yet.
      </div>
    );
  }

  // On a phone and an upright tablet the courses are a strip above the grades that scrolls
  // sideways; from lg up they are the column beside them. Each course keeps a readable width in
  // the strip.
  const itemWidth = 'w-28 shrink-0 lg:w-full lg:shrink';

  return (
    <nav
      className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/20 p-2 lg:flex-col lg:overflow-y-auto"
      aria-label="Course grades"
      data-testid="grade-sidebar"
    >
      {courseGrades.map((course) => {
        const isSelected = selectedCourseId != null && selectedCourseId === course.courseExternalId;
        const isAtRisk = ['medium', 'high', 'critical'].includes(course.riskLevel);
        const numeric = courseNumericGrade(course);
        const colorClass = gradeColorClass(numeric, course.riskLevel);
        const riskBorder = borderRiskClass(course.riskLevel);
        const primary = formatCourseGradePrimary(course, 'letter');
        const secondary = formatCourseGradeSecondary(course, 'letter');

        const content = (
          <>
            <div
              className="truncate text-xs font-medium text-muted-foreground"
              title={course.courseName}
            >
              {course.courseName}
            </div>
            <div className="flex items-center gap-1">
              <div className={`text-xl font-bold tabular-nums ${colorClass}`}>{primary}</div>
              <SyncChangeMark
                mark={course}
                variant="compact"
                data-testid={`grade-sidebar-sync-change-${course.courseExternalId}`}
              />
            </div>
            {secondary ? (
              <div className={`text-xs font-medium ${colorClass}`}>{secondary}</div>
            ) : null}
            <SourceTag sources={course.sources} />
            {course.materialCount != null && course.materialCount > 0 && (
              <div className="mt-0.5 text-[10px] text-muted-foreground">
                {course.materialCount} material{course.materialCount !== 1 ? 's' : ''}
              </div>
            )}
            {isAtRisk && (
              <span
                className="mt-0.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                aria-label="At risk"
              />
            )}
          </>
        );

        if (onSelectCourse) {
          return (
            <button
              type="button"
              key={course.courseExternalId}
              onClick={() => onSelectCourse(course.courseExternalId)}
              className={`flex ${itemWidth} flex-col rounded-md px-2 py-2 text-left transition-colors hover:bg-muted/50 ${riskBorder} ${
                isSelected ? 'bg-muted/60 ring-1 ring-primary' : ''
              }`}
              data-testid={`grade-sidebar-course-${course.courseExternalId}`}
              data-selected={isSelected || undefined}
            >
              {content}
            </button>
          );
        }

        return (
          <div
            key={course.courseExternalId}
            className={`flex ${itemWidth} flex-col rounded-md px-2 py-2 ${riskBorder}`}
            data-testid={`grade-sidebar-course-${course.courseExternalId}`}
          >
            {content}
          </div>
        );
      })}
    </nav>
  );
}
