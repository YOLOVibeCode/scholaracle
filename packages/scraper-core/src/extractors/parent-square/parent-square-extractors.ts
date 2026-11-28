/**
 * ParentSquare page functions. Each one is self-contained (no imports, no
 * module-level helpers) so the phone can inject its source into a signed-in
 * WebView. Listed in page-fns/registry.ts.
 *
 * Feed and post-detail parsing follows the Nov 2026 prototype (private captures).
 * GET only — the site's cards contain vote/comment forms; this code never posts.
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
  readonly schoolId: string;
  readonly schoolName: string;
  readonly grade: string;
  readonly sections: readonly IParentSquareSection[];
  readonly posts: readonly IParentSquarePost[];
  readonly notices: readonly IParentSquareNotice[];
  readonly events: readonly IParentSquareCalendarEvent[];
}

export interface IParentSquareFullExtract {
  readonly students: readonly IParentSquareStudentExtract[];
  readonly districtName: string;
  readonly timestamp: string;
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
    schoolId,
    schoolName,
    grade,
    sections: classList,
    posts: [],
    notices: [],
    events: [],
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
