/**
 * @jest-environment jsdom
 */
import {
  extractParentSquareAccountUserId,
  extractParentSquareCalendarIcs,
  extractParentSquareFeedPage,
  extractParentSquareNoticesPage,
  extractParentSquareSchoolMessages,
  extractParentSquareStudentAppContext,
  extractParentSquareStudentDashboard,
  extractParentSquareStudentList,
} from './parent-square-extractors';

describe('ParentSquare page functions', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    delete (globalThis as any).fetch;
  });

  it('lists every child dashboard this login can open', () => {
    document.body.innerHTML = `
      <a href="/students/111/dashboard">Kai</a>
      <a href="/students/222/dashboard">Jules</a>
      <a href="/students/111/stickers">dup</a>
    `;
    expect(extractParentSquareStudentList().map((s) => s.studentPsId)).toEqual(['111', '222']);
  });

  it('reads the district student id and classes from the dashboard', () => {
    document.title = 'Student Dashboard | North Example Middle School | ParentSquare';
    document.body.innerHTML = `
      <a href="/schools/10/feeds">School</a>
      <div class="student-info-name-container">
        <h1><a href="/students/111/dashboard">Kai Example</a></h1>
        <div>8th Grade</div>
      </div>
      <div id="student-dashboard" data-student-id="111">
        <div class="block-section"><div class="bold">Student ID</div>10001</div>
        <ul class="sections-list">
          <li class="sections-list-item">
            <div class="sections-list-info">
              <div class="bold">(2)-Band 8 - Reed</div>
              <a href="/schools/10/users/99">Ms. Reed</a>
            </div>
          </li>
        </ul>
      </div>
    `;
    const dash = extractParentSquareStudentDashboard();
    expect(dash.districtStudentId).toBe('10001');
    expect(dash.studentPsId).toBe('111');
    expect(dash.schoolId).toBe('10');
    expect(dash.schoolName).toBe('North Example Middle School');
    expect(dash.sections[0]?.period).toBe('2');
    expect(dash.sections[0]?.teachers[0]?.name).toBe('Ms. Reed');
  });

  it('parses one feed page from fetched HTML', async () => {
    const html = `
      <html><body>
        <ul>
          <li class="feeds-list-item">
            <div id="feed_55" data-feed-levels='["North Example Middle School"]'>
              <a data-slot="post-header-title-link">Picture day</a>
              <a data-slot="post-header-author" href="/users/9">Office</a>
              <div data-slot="post-card-content">Wear your shirt. <a href="/attachment/9">picture-day.pdf</a></div>
              <span data-timestamp="2026-11-20T15:00:00.000Z"></span>
            </div>
          </li>
        </ul>
      </body></html>
    `;
    globalThis.fetch = jest.fn().mockResolvedValue({
      status: 200,
      url: 'https://www.parentsquare.com/schools/10/feeds?page=1',
      text: async () => html,
    }) as unknown as typeof fetch;
    const feed = await extractParentSquareFeedPage({ schoolId: '10', page: 1 });
    expect(feed.posts).toHaveLength(1);
    expect(feed.posts[0]?.subject).toBe('Picture day');
    expect(feed.posts[0]?.audiences).toEqual(['North Example Middle School']);
    expect(feed.posts[0]?.attachments).toEqual([{ id: '9', name: 'picture-day.pdf' }]);
  });

  it('reads the parent user id from the account menu', () => {
    document.body.innerHTML =
      '<a id="account-menu-manage-account-btn" href="/schools/10/users/55">Manage account</a>';
    expect(extractParentSquareAccountUserId()).toBe('55');
  });

  it('reads the student user id from the communications island', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      status: 200,
      url: 'https://www.parentsquare.com/students/111/communications',
      text: async () =>
        '<div id="react-app-root" data-app-context="{&quot;studentUserId&quot;:99,&quot;studentId&quot;:111}"></div>',
    }) as unknown as typeof fetch;
    expect(await extractParentSquareStudentAppContext({ studentPsId: '111' })).toEqual({
      studentUserId: '99',
    });
  });

  it("drops other students' replies from the child message view", async () => {
    const csrf = document.createElement('meta');
    csrf.setAttribute('name', 'csrf-token');
    csrf.setAttribute('content', 't');
    document.head.appendChild(csrf);
    globalThis.fetch = jest.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { operationName?: string };
      if (body.operationName === 'DirectMessageThreadList') {
        return {
          status: 200,
          json: async () => ({
            data: {
              directMessageThreadList: {
                threads: [{ id: 1, chatThreadId: 10, title: 'Class chat', isPrivate: false }],
              },
            },
          }),
        };
      }
      if (body.operationName === 'DirectMessageThreadDetails') {
        return {
          status: 200,
          json: async () => ({
            data: {
              directMessageThreadDetails: {
                title: 'Class chat',
                isPrivate: false,
                participants: [
                  { userId: 2, roleLabel: 'Teacher', isStudent: false, children: [] },
                  { userId: 99, roleLabel: '', isStudent: true, children: [] },
                  { userId: 100, roleLabel: '', isStudent: true, children: [] },
                ],
              },
            },
          }),
        };
      }
      return {
        status: 200,
        json: async () => ({
          data: {
            directMessageThreadMessages: {
              messages: [
                {
                  id: 1,
                  authorId: 99,
                  authorName: 'Kai Example',
                  authorIsStudent: true,
                  isCurrentUser: true,
                  body: 'I will be there.',
                  sentAt: '2026-11-18T12:00:00.000Z',
                  attachments: [],
                },
                {
                  id: 2,
                  authorId: 100,
                  authorName: 'Other Student',
                  authorIsStudent: true,
                  isCurrentUser: false,
                  body: 'Me too.',
                  sentAt: '2026-11-18T12:01:00.000Z',
                  attachments: [],
                },
                {
                  id: 3,
                  authorId: 2,
                  authorName: 'Ms. Reed',
                  authorIsStudent: false,
                  isCurrentUser: false,
                  body: 'See you then.',
                  sentAt: '2026-11-18T12:02:00.000Z',
                  attachments: [{ id: 8, fileName: 'map.pdf' }],
                },
              ],
            },
          },
        }),
      };
    }) as unknown as typeof fetch;
    const threads = await extractParentSquareSchoolMessages({
      schoolId: '10',
      viewedUserId: '99',
      studentPsId: '111',
      keepOnlyViewedStudentAuthors: true,
    });
    expect(threads).toHaveLength(1);
    expect(threads[0]?.messages.map((m) => m.body)).toEqual(['I will be there.', 'See you then.']);
    expect(threads[0]?.messages.map((m) => m.authorName)).not.toContain('Other Student');
    expect(threads[0]?.messages[1]?.attachments).toEqual([{ id: '8', name: 'map.pdf' }]);
  });

  it('parses notices addressed to a child', async () => {
    const html = `
      <div id="notice-broadcast-9" class="notice-type-notice">
        <span class="notice-title">Grade notice</span>
        <div class="feed-metadata"><span class="text-dark">Kai Example</span></div>
        <div class="broadcast-notice-message">Assignment Quiz is currently receiving a mark of 70, in Period 2 - Band 8.</div>
      </div>
    `;
    globalThis.fetch = jest.fn().mockResolvedValue({
      status: 200,
      url: 'https://www.parentsquare.com/schools/10/notices?html=true',
      text: async () => html,
    }) as unknown as typeof fetch;
    const notices = await extractParentSquareNoticesPage({ schoolId: '10' });
    expect(notices[0]?.regarding).toBe('Kai Example');
    expect(notices[0]?.body).toMatch(/Band 8/);
  });

  it('parses school calendar events from ICS', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      status: 200,
      url: 'https://www.parentsquare.com/schools/10/calendars.ics',
      text: async () =>
        'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:cal-1\nSUMMARY:Early release\nDTSTART:20261125T140000Z\nDTEND:20261125T160000Z\nEND:VEVENT\nEND:VCALENDAR\n',
    }) as unknown as typeof fetch;
    const events = await extractParentSquareCalendarIcs({ schoolId: '10' });
    expect(events).toEqual([
      {
        uid: 'cal-1',
        title: 'Early release',
        start: '20261125T140000Z',
        end: '20261125T160000Z',
        origin: 'school',
      },
    ]);
  });
});
