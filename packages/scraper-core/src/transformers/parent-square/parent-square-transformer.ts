/**
 * ParentSquare extract → ingest ops. Every row is keyed by the district student
 * ID (the same SIS id Aeries stores), so sharing and per-child filters apply
 * unchanged.
 *
 * Placement (highest rule wins):
 *   delivered to the child, class section, group/grade, school, district, school feed.
 * Class posts attach through period + teacher (the #236 join).
 */

import type { ISlcDeltaOp } from '@scholaracle/contracts';
import type {
  IParentSquareFullExtract,
  IParentSquareNotice,
  IParentSquarePost,
  IParentSquareSection,
  IParentSquareStudentExtract,
} from '../../extractors/parent-square/parent-square-extractors';

export interface ITransformContext {
  provider: string;
  adapterId: string;
  studentExternalId: string;
  institutionExternalId: string;
}

const SECTION_RE = /^\((\d+)\)-(.+)$/;
const GRADE_RE = /\b(\d{1,2})(?:st|nd|rd|th)\s+grade\b/i;

function slugify(s: string): string {
  return (
    s
      .replace(/\s+/g, '-')
      .replace(/[^a-zA-Z0-9-]/g, '')
      .toLowerCase() || 'unknown'
  );
}

function icsToIso(raw: string): string {
  const compact = raw.replace(/[^0-9TZ]/g, '');
  const m = compact.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?(Z)?$/);
  if (!m) return raw;
  const time = m[4] ? `${m[4]}:${m[5]}:${m[6] ?? '00'}${m[7] ?? 'Z'}` : '00:00:00Z';
  return `${m[1]}-${m[2]}-${m[3]}T${time}`;
}

function courseExternalIdFor(section: IParentSquareSection): string {
  return `ps-p${section.period || 'x'}-${slugify(section.course || section.title)}`;
}

function matchSection(
  audience: string,
  sections: readonly IParentSquareSection[]
): IParentSquareSection | undefined {
  const exact = sections.find((s) => s.title === audience);
  if (exact) return exact;
  const m = SECTION_RE.exec(audience);
  if (!m) return undefined;
  const period = m[1]!;
  const rest = m[2]!.trim();
  return (
    sections.find((s) => s.period === period && s.title === audience) ??
    sections.find((s) => s.period === period && s.course === rest) ??
    sections.find((s) => s.period === period)
  );
}

function gradeNumber(grade: string): number | undefined {
  const m = grade.match(/(\d{1,2})/);
  return m ? parseInt(m[1]!, 10) : undefined;
}

function normalize(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function postPlacement(
  post: IParentSquarePost,
  student: IParentSquareStudentExtract,
  districtName: string
): { readonly rule: string; readonly section?: IParentSquareSection } | undefined {
  const grade = gradeNumber(student.grade);
  for (const aud of post.audiences) {
    const section = matchSection(aud, student.sections);
    if (section) return { rule: 'class section', section };
  }
  for (const aud of post.audiences) {
    const g = GRADE_RE.exec(aud);
    if (g && grade !== undefined && parseInt(g[1]!, 10) === grade) {
      return { rule: 'grade level' };
    }
    if (normalize(aud) === normalize(student.schoolName) && student.schoolName) {
      return { rule: 'school' };
    }
    if (districtName && normalize(aud) === normalize(districtName)) {
      return { rule: 'district' };
    }
  }
  if (student.schoolId) return { rule: 'school feed' };
  return undefined;
}

function noticeBelongsToStudent(
  notice: IParentSquareNotice,
  student: IParentSquareStudentExtract
): boolean {
  if (!notice.regarding.trim()) return true;
  const regarding = normalize(notice.regarding);
  const name = normalize(student.name);
  if (!name) return true;
  if (regarding === name) return true;
  const first = name.split(' ')[0] ?? '';
  return first.length > 1 && regarding.includes(first);
}

export function transformParentSquareExtract(
  extract: IParentSquareFullExtract,
  ctx: ITransformContext
): ISlcDeltaOp[] {
  const ops: ISlcDeltaOp[] = [];
  const now = extract.timestamp || new Date().toISOString();
  const student = extract.students[0];
  if (!student) return ops;

  const studentExt = student.districtStudentId || ctx.studentExternalId;
  const baseKey = {
    provider: ctx.provider,
    adapterId: ctx.adapterId,
    studentExternalId: studentExt,
    institutionExternalId: ctx.institutionExternalId,
  };

  if (student.name.trim()) {
    ops.push({
      op: 'upsert',
      entity: 'studentProfile',
      key: { ...baseKey, externalId: `ps-profile-${studentExt}` },
      observedAt: now,
      record: {
        name: student.name.trim(),
        studentId: student.districtStudentId || undefined,
        gradeLevel: student.grade || undefined,
        school: student.schoolName || undefined,
      },
    });
  }

  const seenCourses = new Set<string>();
  for (const section of student.sections) {
    const extId = courseExternalIdFor(section);
    if (seenCourses.has(extId)) continue;
    seenCourses.add(extId);
    const teacher = section.teachers[0];
    ops.push({
      op: 'upsert',
      entity: 'course',
      key: { ...baseKey, externalId: extId },
      observedAt: now,
      record: {
        title: section.course || section.title,
        period: section.period || undefined,
        teacherName: teacher?.name,
      },
    });
  }

  for (const post of student.posts) {
    const placed = postPlacement(post, student, extract.districtName);
    if (!placed) continue;
    const courseExternalId = placed.section ? courseExternalIdFor(placed.section) : undefined;
    const sentAt = post.publishedAtUtc || now;
    ops.push({
      op: 'upsert',
      entity: 'message',
      key: { ...baseKey, externalId: `ps-post-${post.id}`, courseExternalId },
      observedAt: now,
      record: {
        subject: post.subject || 'School post',
        body: post.bodyText || post.subject || ' ',
        senderName: post.authorName || 'ParentSquare',
        senderRole: 'admin' as const,
        sentAt,
        courseExternalId,
        category: post.eventLabel ? ('event' as const) : ('administrative' as const),
        recipients: post.audiences.join(', ') || placed.rule,
      },
    });
    if (post.eventLabel) {
      const startsAt = post.publishedAtUtc || now;
      ops.push({
        op: 'upsert',
        entity: 'eventSeries',
        key: { ...baseKey, externalId: `ps-post-event-${post.id}`, courseExternalId },
        observedAt: now,
        record: {
          title: post.subject || post.eventLabel,
          category: 'activity' as const,
          timezone: 'America/Chicago',
          startsAt,
          recurrence: { rrule: 'FREQ=DAILY;COUNT=1' },
          courseExternalId,
        },
      });
    }
  }

  for (const notice of student.notices) {
    if (!noticeBelongsToStudent(notice, student)) continue;
    ops.push({
      op: 'upsert',
      entity: 'message',
      key: { ...baseKey, externalId: `ps-notice-${notice.id}` },
      observedAt: now,
      record: {
        subject: notice.title || 'Grade notice',
        body: notice.body || notice.title || ' ',
        senderName: 'ParentSquare',
        senderRole: 'system' as const,
        sentAt: now,
        category: 'academic' as const,
        recipients: notice.regarding || student.name,
      },
    });
  }

  for (const event of student.events) {
    const startsAt = icsToIso(event.start);
    ops.push({
      op: 'upsert',
      entity: 'eventSeries',
      key: { ...baseKey, externalId: `ps-cal-${event.uid}` },
      observedAt: now,
      record: {
        title: event.title,
        category: 'activity' as const,
        timezone: 'America/Chicago',
        startsAt,
        endsAt: event.end ? icsToIso(event.end) : undefined,
        recurrence: { rrule: 'FREQ=DAILY;COUNT=1' },
      },
    });
  }

  return ops;
}
