/**
 * ParentSquare extract → ingest ops. Every row is keyed by the district student
 * ID (the same SIS id Aeries stores), so sharing and per-child filters apply
 * unchanged.
 *
 * Placement (highest rule wins):
 *   delivered to the child, class section, group/grade, school, district, school feed.
 * Class posts attach through period + teacher (the #236 join).
 */

import { PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID, type ISlcDeltaOp } from '@scholaracle/contracts';
import type {
  IParentSquareAttachment,
  IParentSquareFullExtract,
  IParentSquareNotice,
  IParentSquarePost,
  IParentSquareSection,
  IParentSquareStudentExtract,
  IParentSquareThread,
} from '../../extractors/parent-square/parent-square-extractors';

export interface ITransformContext {
  provider: string;
  adapterId: string;
  studentExternalId: string;
  institutionExternalId: string;
}

export { PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID };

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

function slcAttachments(
  atts: readonly IParentSquareAttachment[]
): Array<{ name: string; url?: string; type: string }> {
  const out: Array<{ name: string; url?: string; type: string }> = [];
  for (const a of atts) {
    if (!a.id && !a.name) continue;
    out.push({
      name: a.name || a.id,
      url: a.id ? `/attachment/${a.id}` : undefined,
      type: 'file',
    });
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tie a parent staff thread to one child, or to the household when it is not
 * uniquely about one child (so a co-parent who only sees some children never
 * sees the adult's private staff chats).
 */
export function placeParentSquareThread(
  thread: IParentSquareThread,
  students: readonly IParentSquareStudentExtract[]
): { readonly studentPsId: string } | { readonly household: true } {
  const scores = new Map<string, number>();
  const add = (psId: string, rank: number): void => {
    const prev = scores.get(psId);
    if (prev === undefined || rank < prev) scores.set(psId, rank);
  };
  const known = new Set(students.map((s) => s.studentPsId));
  for (const linked of thread.linkedStudentPsIds) {
    if (known.has(linked)) add(linked, 0);
  }
  for (const student of students) {
    const teacherIds = new Set(student.sections.flatMap((s) => s.teachers.map((t) => t.userId)));
    if (thread.staffUserIds.some((id) => teacherIds.has(id))) add(student.studentPsId, 0);
  }
  const attNames = thread.messages.flatMap((m) => m.attachments.map((a) => a.name)).join(' ');
  for (const student of students) {
    if (student.districtStudentId && attNames.includes(student.districtStudentId)) {
      add(student.studentPsId, 0);
    }
  }
  const bodies = thread.messages.map((m) => m.body).join(' ');
  for (const student of students) {
    const first = student.name.split(' ')[0] ?? '';
    if (first.length > 1 && new RegExp(`\\b${escapeRe(first)}\\b`, 'i').test(bodies)) {
      add(student.studentPsId, 1);
    }
  }
  const ranked = [...scores.entries()].sort((a, b) => a[1] - b[1]);
  if (ranked.length === 0) return { household: true };
  const top = ranked[0]![1];
  const tied = ranked.filter((e) => e[1] === top);
  if (tied.length === 1) return { studentPsId: tied[0]![0] };
  return { household: true };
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
        attachments: slcAttachments(post.attachments),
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

  const emitThread = (thread: IParentSquareThread, studentExternalId: string): void => {
    const last = thread.messages[thread.messages.length - 1];
    const body =
      thread.messages
        .map((m) => `${m.sentAt} ${m.authorName}: ${m.body}`.trim())
        .filter((line) => line.length > 0)
        .join('\n\n') || ' ';
    const atts = thread.messages.flatMap((m) => slcAttachments(m.attachments));
    const staff = thread.staffRoleLabels[0] || 'Staff';
    const senderRole = last?.authorIsStudent
      ? ('student' as const)
      : thread.view === 'parent'
        ? ('teacher' as const)
        : ('teacher' as const);
    ops.push({
      op: 'upsert',
      entity: 'message',
      key: {
        provider: ctx.provider,
        adapterId: ctx.adapterId,
        studentExternalId,
        institutionExternalId: ctx.institutionExternalId,
        externalId: `ps-thread-${thread.id}`,
      },
      observedAt: now,
      record: {
        subject: thread.title || `Message from ${staff}`,
        body,
        senderName: last?.authorName || staff,
        senderRole,
        sentAt: last?.sentAt || now,
        category: 'other' as const,
        recipients: thread.staffRoleLabels.join(', ') || thread.view,
        attachments: atts,
      },
    });
  };

  for (const thread of student.threads ?? []) {
    emitThread(thread, studentExt);
  }
  for (const thread of extract.householdThreads ?? []) {
    emitThread(thread, PARENTSQUARE_HOUSEHOLD_EXTERNAL_ID);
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
