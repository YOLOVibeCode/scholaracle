/**
 * ParentSquare page functions. Each one is self-contained (no imports, no
 * module-level helpers) so the phone can inject its source into a signed-in
 * WebView. Listed in page-fns/registry.ts.
 *
 * Feed and post-detail parsing follows the Nov 2026 prototype (private captures).
 * HTML extractors are GET only. Direct messages use GraphQL queries (not the
 * MarkThreadAsRead mutation) so opening a thread does not mark it read.
 */

export interface IParentSquareTeacher {
  readonly name: string;
  readonly userId: string;
}

export interface IParentSquareSection {
  readonly title: string;
  readonly period: string;
  readonly course: string;
  readonly teachers: readonly IParentSquareTeacher[];
}

export interface IParentSquareAttachment {
  readonly id: string;
  readonly name: string;
}

export interface IParentSquarePost {
  readonly id: string;
  readonly subject: string;
  readonly authorName: string;
  readonly authorUserId: string;
  readonly publishedAtUtc: string;
  readonly audiences: readonly string[];
  readonly bodyText: string;
  readonly eventLabel: string;
  readonly eventTime: string;
  readonly attachments: readonly IParentSquareAttachment[];
}

export interface IParentSquareThreadMessage {
  readonly id: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly authorIsStudent: boolean;
  readonly isCurrentUser: boolean;
  readonly body: string;
  readonly sentAt: string;
  readonly attachments: readonly IParentSquareAttachment[];
}

export interface IParentSquareThread {
  readonly id: string;
  readonly schoolId: string;
  readonly title: string;
  readonly view: 'parent' | 'child';
  readonly isPrivate: boolean;
  readonly staffUserIds: readonly string[];
  readonly staffRoleLabels: readonly string[];
  readonly linkedStudentPsIds: readonly string[];
  readonly messages: readonly IParentSquareThreadMessage[];
}

export interface IParentSquareNotice {
  readonly id: string;
  readonly title: string;
  readonly whenText: string;
  readonly regarding: string;
  readonly kind: string;
  readonly body: string;
}

export interface IParentSquareCalendarEvent {
  readonly uid: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly origin: string;
}

export interface IParentSquareStudentExtract {
  readonly name: string;
  readonly districtStudentId: string;
  readonly studentPsId: string;
  readonly studentUserId: string;
  readonly schoolId: string;
  readonly schoolName: string;
  readonly grade: string;
  readonly sections: readonly IParentSquareSection[];
  readonly posts: readonly IParentSquarePost[];
  readonly notices: readonly IParentSquareNotice[];
  readonly events: readonly IParentSquareCalendarEvent[];
  readonly threads: readonly IParentSquareThread[];
}

export interface IParentSquareFullExtract {
  readonly students: readonly IParentSquareStudentExtract[];
  readonly districtName: string;
  readonly timestamp: string;
  readonly parentUserId: string;
  readonly householdThreads: readonly IParentSquareThread[];
}

export interface IParentSquareFeedPage {
  readonly schoolId: string;
  readonly page: number;
  readonly posts: readonly IParentSquarePost[];
  readonly pagerMax: number | null;
  readonly problems: readonly string[];
}

/** Sidebar / account switcher: every child dashboard this login can open. */
export function extractParentSquareStudentList(): ReadonlyArray<{ readonly studentPsId: string }> {
  const seen: Record<string, true> = {};
  const out: Array<{ studentPsId: string }> = [];
  const links = document.querySelectorAll('a[href*="/students/"]');
  for (let i = 0; i < links.length; i++) {
    const href = links[i]!.getAttribute('href') || '';
    const m = href.match(/\/students\/(\d+)/);
    if (!m || seen[m[1]!]) continue;
    seen[m[1]!] = true;
    out.push({ studentPsId: m[1]! });
  }
  return out;
}

/** Current student dashboard: district Student ID, school, classes. */
export function extractParentSquareStudentDashboard(): IParentSquareStudentExtract {
  const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();
  const dash = document.querySelector('#student-dashboard');
  const studentPsId = dash ? dash.getAttribute('data-student-id') || '' : '';
  const nameEl = document.querySelector('.student-info-name-container h1');
  const name = nameEl ? clean(nameEl.textContent || '') : '';
  const gradeEl = document.querySelector('.student-info-name-container h1 + div');
  const grade = gradeEl ? clean(gradeEl.textContent || '') : '';
  let districtStudentId = '';
  const sections = document.querySelectorAll('.block-section');
  for (let i = 0; i < sections.length; i++) {
    const label = clean(
      (sections[i]!.querySelector('.bold') || { textContent: '' }).textContent || ''
    );
    if (label === 'Student ID') {
      const clone = sections[i]!.cloneNode(true) as HTMLElement;
      const bold = clone.querySelector('.bold');
      if (bold) bold.remove();
      districtStudentId = clean(clone.textContent || '');
      break;
    }
  }
  const titleParts = (document.title || '').split('|').map((p) => p.trim());
  const schoolName = titleParts.length >= 2 ? titleParts[1]! : '';
  let schoolId = '';
  const schoolLinks = document.querySelectorAll('a[href*="/schools/"]');
  for (let i = 0; i < schoolLinks.length; i++) {
    const m = (schoolLinks[i]!.getAttribute('href') || '').match(/\/schools\/(\d+)/);
    if (m) {
      schoolId = m[1]!;
      break;
    }
  }
  const classRows = document.querySelectorAll('.sections-list-item');
  const classList: IParentSquareSection[] = [];
  for (let i = 0; i < classRows.length; i++) {
    const row = classRows[i]!;
    const title = clean(
      (row.querySelector('.sections-list-info .bold') || { textContent: '' }).textContent || ''
    );
    const periodM = title.match(/^\((\d+)\)-/);
    const courseM = title.match(/^\(\d+\)-(.+?)(?:\s+-\s+[^-]+)?$/);
    const teachers: IParentSquareTeacher[] = [];
    const tLinks = row.querySelectorAll('a[href*="/users/"]');
    for (let t = 0; t < tLinks.length; t++) {
      const href = tLinks[t]!.getAttribute('href') || '';
      const um = href.match(/\/users\/(\d+)/);
      const tName = clean(tLinks[t]!.textContent || '');
      if (um && tName) teachers.push({ name: tName, userId: um[1]! });
    }
    classList.push({
      title,
      period: periodM ? periodM[1]! : '',
      course: courseM ? courseM[1]!.trim() : title,
      teachers,
    });
  }
  return {
    name,
    districtStudentId,
    studentPsId,
    studentUserId: '',
    schoolId,
    schoolName,
    grade,
    sections: classList,
    posts: [],
    notices: [],
    events: [],
    threads: [],
  };
}

/** One page of a school feed: GET /schools/<id>/feeds?page=<n>. */
export async function extractParentSquareFeedPage(args: {
  readonly schoolId: string;
  readonly page?: number;
}): Promise<IParentSquareFeedPage> {
  const schoolId = String(args.schoolId);
  const page = args.page || 1;
  const clean = (s: string): string => (s || '').replace(/\s+/g, ' ').trim();
  const idOf = (h: string, re: RegExp): string => {
    const m = (h || '').match(re);
    return m ? m[1]! : '';
  };
  const res = await fetch(`/schools/${schoolId}/feeds?page=${page}`, {
    credentials: 'same-origin',
    headers: { Accept: 'text/html,application/xhtml+xml' },
  });
  const out: IParentSquareFeedPage = {
    schoolId,
    page,
    posts: [],
    pagerMax: null,
    problems: [],
  };
  const finalPath = res.url ? new URL(res.url).pathname : '';
  if (res.status !== 200 || finalPath !== `/schools/${schoolId}/feeds`) {
    return {
      ...out,
      problems: [`not the feed asked for: http ${res.status} at ${finalPath}`],
    };
  }
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items = Array.prototype.slice.call(doc.querySelectorAll('li.feeds-list-item')) as Element[];
  const pages = Array.prototype.slice
    .call(doc.querySelectorAll('a[href*="page="]'))
    .map((a) => parseInt(idOf((a as Element).getAttribute('href') || '', /[?&]page=(\d+)/), 10))
    .filter((n) => !isNaN(n));
  const pagerMax = pages.length ? Math.max.apply(null, pages) : null;
  const posts: IParentSquarePost[] = [];
  const problems: string[] = [...out.problems];
  items.forEach((li, i) => {
    const card = li.querySelector('div[id^="feed_"]');
    if (!card) {
      problems.push(`item ${i}: no post card`);
      return;
    }
    const q = (s: string): Element | null => card.querySelector(s);
    const id = idOf(card.id, /^feed_(\d+)$/);
    const stamp = q('[data-timestamp]');
    let subject = '';
    let authorName = '';
    let authorUserId = '';
    let audiences: string[] = [];
    let bodyText = '';
    let eventLabel = '';
    let eventTime = '';
    if (q('[data-slot=post-header-title-link]')) {
      const author = q('[data-slot=post-header-author]');
      const body = q('[data-slot=post-card-content]');
      const ev = q('[data-slot=event-date-button]');
      try {
        audiences = JSON.parse(card.getAttribute('data-feed-levels') || '[]') as string[];
      } catch {
        audiences = [];
      }
      subject = clean(q('[data-slot=post-header-title-link]')!.textContent || '');
      authorName = author ? clean(author.textContent || '') : '';
      authorUserId = author ? idOf(author.getAttribute('href') || '', /users\/(\d+)/) : '';
      bodyText = body ? clean(body.textContent || '') : '';
      eventLabel = ev
        ? clean(
            (q('[data-slot=event-date-button-date-label]') || { textContent: '' }).textContent || ''
          )
        : '';
      eventTime = ev
        ? clean((q('[data-slot=event-date-button-time]') || { textContent: '' }).textContent || '')
        : '';
    } else if (q('.feed-title')) {
      const who = q('.feed-metadata a.user-name') || q('.user-name');
      const audience = clean(
        (q('.feed-metadata .text-dark') || { textContent: '' }).textContent || ''
      );
      const desc = q('.description');
      subject = clean(
        (q('.feed-title .subject a') || q('.feed-title .subject') || { textContent: '' })
          .textContent || ''
      );
      authorName = who ? clean(who.textContent || '') : '';
      authorUserId = who ? idOf(who.getAttribute('href') || '', /users\/(\d+)/) : '';
      audiences = audience ? audience.split(/,\s+/) : [];
      bodyText = desc ? clean(desc.textContent || '') : '';
    }
    const publishedAtUtc = stamp ? stamp.getAttribute('data-timestamp') || '' : '';
    const attSeen: Record<string, true> = {};
    const attachments: IParentSquareAttachment[] = [];
    const attLinks = card.querySelectorAll('a[href*="/attachment/"]');
    for (let a = 0; a < attLinks.length; a++) {
      const attId = idOf(attLinks[a]!.getAttribute('href') || '', /attachment\/(\d+)/);
      const attName = clean(attLinks[a]!.textContent || '');
      if (!attId || attSeen[attId]) continue;
      attSeen[attId] = true;
      attachments.push({ id: attId, name: attName || `file-${attId}` });
    }
    if (!id) problems.push(`item ${i}: no id`);
    if (!subject) problems.push(`post ${id}: no subject`);
    posts.push({
      id,
      subject,
      authorName,
      authorUserId,
      publishedAtUtc,
      audiences,
      bodyText,
      eventLabel,
      eventTime,
      attachments,
    });
  });
  return { schoolId, page, posts, pagerMax, problems };
}

/** School notices: GET /schools/<id>/notices?html=true. */
export async function extractParentSquareNoticesPage(args: {
  readonly schoolId: string;
}): Promise<readonly IParentSquareNotice[]> {
  const schoolId = String(args.schoolId);
  const clean = (s: string): string => (s || '').replace(/\s+/g, ' ').trim();
  const res = await fetch(`/schools/${schoolId}/notices?html=true`, {
    credentials: 'same-origin',
    headers: { Accept: 'text/html,application/xhtml+xml' },
  });
  if (res.status !== 200) return [];
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  const cards = Array.prototype.slice.call(
    doc.querySelectorAll('[id^="notice-broadcast-"]')
  ) as Element[];
  return cards.map((card) => {
    const id = (card.id.match(/notice-broadcast-(\d+)/) || ['', ''])[1] || '';
    const title = clean(
      (card.querySelector('.notice-title') || { textContent: '' }).textContent || ''
    );
    const regarding = clean(
      (card.querySelector('.feed-metadata .text-dark') || { textContent: '' }).textContent || ''
    );
    const whenText = clean(
      (card.querySelector('.feed-metadata') || { textContent: '' }).textContent || ''
    );
    const body = clean(
      (card.querySelector('.broadcast-notice-message') || { textContent: '' }).textContent || ''
    );
    const cls = card.getAttribute('class') || '';
    const kindM = cls.match(/notice-type-([a-z]+)/);
    return { id, title, whenText, regarding, kind: kindM ? kindM[1]! : 'notice', body };
  });
}

/** School calendar: GET /schools/<id>/calendars.ics. */
export async function extractParentSquareCalendarIcs(args: {
  readonly schoolId: string;
}): Promise<readonly IParentSquareCalendarEvent[]> {
  const schoolId = String(args.schoolId);
  const res = await fetch(`/schools/${schoolId}/calendars.ics`, {
    credentials: 'same-origin',
    headers: { Accept: 'text/calendar, text/plain, */*' },
  });
  if (res.status !== 200) return [];
  const ics = await res.text();
  const events: IParentSquareCalendarEvent[] = [];
  const blocks = ics.split('BEGIN:VEVENT');
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i]!.split('END:VEVENT')[0] || '';
    const field = (name: string): string => {
      const m = block.match(new RegExp(`(?:^|\\n)${name}[^:]*:([^\\n]+)`));
      return m ? m[1]!.trim().replace(/\\,/g, ',').replace(/\\n/g, ' ') : '';
    };
    const uid = field('UID');
    const title = field('SUMMARY');
    const start = field('DTSTART');
    const end = field('DTEND');
    if (!uid || !title || !start) continue;
    events.push({ uid, title, start, end, origin: 'school' });
  }
  return events;
}

/** Signed-in parent user id from the account menu. */
export function extractParentSquareAccountUserId(): string {
  const manage = document.querySelector('#account-menu-manage-account-btn');
  const href = manage ? manage.getAttribute('href') || '' : '';
  const fromManage = href.match(/\/users\/(\d+)/);
  if (fromManage) return fromManage[1]!;
  const chats = document.querySelector('a[href*="/users/"][href$="/chats"]');
  const chatsHref = chats ? chats.getAttribute('href') || '' : '';
  const fromChats = chatsHref.match(/\/users\/(\d+)/);
  return fromChats ? fromChats[1]! : '';
}

/** Student user id from the communications island (needed for the child's own chats). */
export async function extractParentSquareStudentAppContext(args: {
  readonly studentPsId: string;
}): Promise<{ readonly studentUserId: string }> {
  const studentPsId = String(args.studentPsId);
  const res = await fetch(`/students/${studentPsId}/communications`, {
    credentials: 'same-origin',
    headers: { Accept: 'text/html,application/xhtml+xml' },
  });
  if (res.status !== 200) return { studentUserId: '' };
  const html = await res.text();
  const m = html.match(/data-app-context="([^"]+)"/);
  if (!m) return { studentUserId: '' };
  try {
    const raw = m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const ctx = JSON.parse(raw) as { studentUserId?: number | string };
    return { studentUserId: ctx.studentUserId ? String(ctx.studentUserId) : '' };
  } catch {
    return { studentUserId: '' };
  }
}

/**
 * Direct-message threads for one school and one viewed user.
 * Parent view: viewedUserId is the parent. Child view: viewedUserId is the student.
 * Other families' names and replies are dropped in the child view.
 */
// eslint-disable-next-line complexity
export async function extractParentSquareSchoolMessages(args: {
  readonly schoolId: string;
  readonly viewedUserId: string;
  readonly studentPsId?: string;
  readonly keepOnlyViewedStudentAuthors?: boolean;
}): Promise<readonly IParentSquareThread[]> {
  const schoolId = String(args.schoolId);
  const viewedUserId = String(args.viewedUserId || '');
  if (!schoolId || !viewedUserId) return [];
  const keepOnlyViewed = !!args.keepOnlyViewedStudentAuthors;
  const csrfEl = document.querySelector('meta[name="csrf-token"]');
  const csrf = csrfEl ? csrfEl.getAttribute('content') || '' : '';
  const gql = async (
    operationName: string,
    query: string,
    variables: Record<string, unknown>
  ): Promise<{ data?: Record<string, unknown> } | null> => {
    const res = await fetch('/graphql', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
      },
      body: JSON.stringify({ operationName, query, variables }),
    });
    if (res.status !== 200) return null;
    try {
      return (await res.json()) as { data?: Record<string, unknown> };
    } catch {
      return null;
    }
  };
  const institute = { id: parseInt(schoolId, 10), type: 'school' };
  const listQuery =
    'query DirectMessageThreadList($institute: InstituteInputType!, $page: Int!, $pageSize: Int!, $studentId: Int, $viewedUserId: Int) { directMessageThreadList(institute: $institute, page: $page, pageSize: $pageSize, studentId: $studentId, viewedUserId: $viewedUserId) { threads { id chatThreadId instituteId title isPrivate isGroupChat lastMessageAt messagesCount } hasNextPage } }';
  const listVars: Record<string, unknown> = {
    institute,
    page: 1,
    pageSize: 10,
    viewedUserId: parseInt(viewedUserId, 10),
  };
  if (args.studentPsId) listVars['studentId'] = parseInt(String(args.studentPsId), 10);
  const listed = await gql('DirectMessageThreadList', listQuery, listVars);
  const listData = listed && listed.data ? listed.data['directMessageThreadList'] : undefined;
  const rawThreads =
    listData && typeof listData === 'object'
      ? ((listData as { threads?: unknown }).threads as Array<Record<string, unknown>> | undefined)
      : undefined;
  if (!rawThreads || rawThreads.length === 0) return [];
  const detailsQuery =
    'query DirectMessageThreadDetails($institute: InstituteInputType!, $chatThreadId: Int!, $viewedUserId: Int) { directMessageThreadDetails(institute: $institute, chatThreadId: $chatThreadId, viewedUserId: $viewedUserId) { id chatThreadId title isPrivate isGroupChat participants { userId roleLabel isStudent children { studentId } } } }';
  const messagesQuery =
    'query DirectMessageThreadMessages($institute: InstituteInputType!, $chatThreadId: Int!, $messagesPerPage: Int!, $viewedUserId: Int) { directMessageThreadMessages(institute: $institute, chatThreadId: $chatThreadId, messagesPerPage: $messagesPerPage, viewedUserId: $viewedUserId) { messages { id authorId authorName authorIsStudent isCurrentUser body sentAt attachments { id fileName } } } }';
  const cap = rawThreads.length < 8 ? rawThreads.length : 8;
  const out: IParentSquareThread[] = [];
  for (let i = 0; i < cap; i++) {
    const summary = rawThreads[i]!;
    const chatThreadId = Number(summary['chatThreadId'] ?? summary['id']);
    if (!chatThreadId) continue;
    const detJson = await gql('DirectMessageThreadDetails', detailsQuery, {
      institute,
      chatThreadId,
      viewedUserId: parseInt(viewedUserId, 10),
    });
    const msgJson = await gql('DirectMessageThreadMessages', messagesQuery, {
      institute,
      chatThreadId,
      messagesPerPage: 20,
      viewedUserId: parseInt(viewedUserId, 10),
    });
    const det =
      detJson && detJson.data
        ? (detJson.data['directMessageThreadDetails'] as Record<string, unknown> | undefined)
        : undefined;
    const msgWrap =
      msgJson && msgJson.data
        ? (msgJson.data['directMessageThreadMessages'] as Record<string, unknown> | undefined)
        : undefined;
    const participants = (det && (det['participants'] as Array<Record<string, unknown>>)) || [];
    const staffUserIds: string[] = [];
    const staffRoleLabels: string[] = [];
    const linkedStudentPsIds: string[] = [];
    for (let p = 0; p < participants.length; p++) {
      const part = participants[p]!;
      const role = String(part['roleLabel'] || '');
      const isStudent = !!part['isStudent'];
      if (!isStudent && role !== 'Parent' && role !== 'Guardian') {
        staffUserIds.push(String(part['userId'] || ''));
        if (role) staffRoleLabels.push(role);
      }
      const kids = (part['children'] as Array<Record<string, unknown>>) || [];
      for (let c = 0; c < kids.length; c++) {
        const sid = kids[c]!['studentId'];
        if (sid) linkedStudentPsIds.push(String(sid));
      }
    }
    const rawMsgs = (msgWrap && (msgWrap['messages'] as Array<Record<string, unknown>>)) || [];
    const messages: IParentSquareThreadMessage[] = [];
    for (let m = 0; m < rawMsgs.length; m++) {
      const raw = rawMsgs[m]!;
      const authorIsStudent = !!raw['authorIsStudent'];
      const isCurrentUser = !!raw['isCurrentUser'];
      if (keepOnlyViewed && authorIsStudent && !isCurrentUser) continue;
      const atts = (raw['attachments'] as Array<Record<string, unknown>>) || [];
      const attachments: IParentSquareAttachment[] = [];
      for (let a = 0; a < atts.length; a++) {
        attachments.push({
          id: String(atts[a]!['id'] || ''),
          name: String(atts[a]!['fileName'] || atts[a]!['id'] || 'file'),
        });
      }
      messages.push({
        id: String(raw['id'] || ''),
        authorId: String(raw['authorId'] || ''),
        authorName: String(raw['authorName'] || ''),
        authorIsStudent,
        isCurrentUser,
        body: String(raw['body'] || ''),
        sentAt: String(raw['sentAt'] || ''),
        attachments,
      });
    }
    out.push({
      id: String(summary['id'] || chatThreadId),
      schoolId,
      title: String((det && det['title']) || summary['title'] || 'Message'),
      view: keepOnlyViewed ? 'child' : 'parent',
      isPrivate: !!(det && det['isPrivate']) || !!summary['isPrivate'],
      staffUserIds,
      staffRoleLabels,
      linkedStudentPsIds,
      messages,
    });
  }
  return out;
}
