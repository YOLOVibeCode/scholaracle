/**
 * @jest-environment jsdom
 *
 * Skyward recipe against a simulated gradebook page. The driver runs each page
 * function directly against the jsdom document, the way a WebView runs it in
 * the portal page.
 */
import type { IPageDriver } from '../driver/IPageDriver';
import {
  runSkywardRecipe,
  parseSkywardGradeCells,
  pickSkywardCurrentGrade,
  skywardShowsSelectedStudent,
} from './skyward-recipe';
import { SyncError } from '../pipeline/types';
import {
  closeSkywardDialogs,
  extractSkywardCourseAssignments,
  isSkywardGradeInfoReady,
} from '../extractors/skyward/skyward-extractors';
import {
  FAKE_PORTAL_SKYWARD_ASSIGNMENTS,
  buildM402SkywardCourseTable,
  buildM402SkywardGradebookHtml,
  buildM402SkywardHomeHtml,
} from '../fixtures/fakePortalM402';
import { SKYWARD_SELECTORS_V1 } from '../selectors/skywardV1';

class DomPageDriver implements IPageDriver {
  readonly evaluated: string[] = [];
  async goto(): Promise<void> {}
  url(): string {
    return 'https://skyward.example.test/scripts/wsisa.dll/WService=x/sfgradebook001.w';
  }
  async evaluate<TArgs extends unknown[], TResult>(
    fn: (...args: TArgs) => TResult | Promise<TResult>,
    ...args: TArgs
  ): Promise<TResult> {
    this.evaluated.push(fn.name);
    return fn(...args);
  }
  async content(): Promise<string> {
    return document.documentElement.outerHTML;
  }
  async waitForLoad(): Promise<void> {}
  async waitForUrlIncludes(): Promise<void> {}
  async sleep(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  onNewPage(): void {}
}

/**
 * Starts on Skyward home (sfhome01); first Gradebook nav click loads gradebook markup.
 */
class HomeThenGradebookDriver implements IPageDriver {
  private _url = 'https://skyward.example.test/scripts/wsisa.dll/WService=x/sfhome01.w';

  readonly navigatedToGradebook: { value: boolean } = { value: false };

  async goto(url: string): Promise<void> {
    this._url = url;
  }

  url(): string {
    return this._url;
  }

  private _attachGradebookDialogHooks(): void {
    const wrap = document.querySelector('.sf_DialogWrap') as HTMLElement;
    wrap.querySelector('.sf_DialogClose')!.addEventListener('click', () => {
      wrap.style.display = 'none';
    });
    for (const cell of Array.from(document.querySelectorAll('a#showGradeInfo'))) {
      cell.addEventListener('click', () => {
        const cni = cell.getAttribute('data-cni')!;
        setTimeout(() => {
          document.querySelector('#gradeInfoDialog')!.innerHTML =
            '<table><tr><th>Due</th><th>Assignment</th><th>Grade</th><th>Score(%)</th>' +
            `<th>Points Score</th><th>Missing</th></tr>${FAKE_PORTAL_SKYWARD_ASSIGNMENTS[cni] ?? ''}</table>`;
          wrap.style.display = 'block';
        }, 0);
      });
    }
  }

  async evaluate<TArgs extends unknown[], TResult>(
    fn: (...args: TArgs) => TResult | Promise<TResult>,
    ...args: TArgs
  ): Promise<TResult> {
    const out = fn(...args);
    const result = out instanceof Promise ? await out : out;
    if (fn.name === 'clickSkywardNavLink' && /sfhome\d*\.w/i.test(this._url)) {
      this._url = 'https://skyward.example.test/scripts/wsisa.dll/WService=x/sfgradebook001.w';
      document.body.innerHTML = buildM402SkywardGradebookHtml();
      this._attachGradebookDialogHooks();
      this.navigatedToGradebook.value = true;
    }
    return result;
  }

  async content(): Promise<string> {
    return document.documentElement.outerHTML;
  }

  async waitForLoad(): Promise<void> {}

  async waitForUrlIncludes(): Promise<void> {}

  async sleep(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  onNewPage(): void {}
}

/**
 * Two courses; their grade cells sit in the opposite order to the course list.
 * Clicking a cell loads its course into ONE reused #gradeInfoDialog after a
 * tick, as Skyward's AJAX dialog does. `silentCni` never loads a dialog.
 */
function mountGradebook(opts: { silentCni?: string; extraCourse?: boolean } = {}): void {
  document.body.innerHTML = buildM402SkywardGradebookHtml({ extraCourse: opts.extraCourse });

  const wrap = document.querySelector('.sf_DialogWrap') as HTMLElement;
  wrap.querySelector('.sf_DialogClose')!.addEventListener('click', () => {
    wrap.style.display = 'none';
  });
  for (const cell of Array.from(document.querySelectorAll('a#showGradeInfo'))) {
    cell.addEventListener('click', () => {
      const cni = cell.getAttribute('data-cni')!;
      if (cni === opts.silentCni) return;
      setTimeout(() => {
        document.querySelector('#gradeInfoDialog')!.innerHTML =
          '<table><tr><th>Due</th><th>Assignment</th><th>Grade</th><th>Score(%)</th>' +
          `<th>Points Score</th><th>Missing</th></tr>${FAKE_PORTAL_SKYWARD_ASSIGNMENTS[cni] ?? ''}</table>`;
        wrap.style.display = 'block';
      }, 0);
    });
  }
}

describe('runSkywardRecipe (gradebook)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('matches grades to courses by section id, not row order', async () => {
    mountGradebook();
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test');
    const byName = Object.fromEntries(extract.courses.map((c) => [c.name, c]));
    expect(byName['Algebra I']!.grades).toEqual({ '1ST': '95' });
    expect(byName['Algebra I']!.currentGrade).toBe('95');
    expect(byName['Biology']!.grades).toEqual({ '1ST': '88', PR2: '91' });
    expect(byName['Biology']!.currentGrade).toBe('91');
  });

  it('clicks each course grade cell and files each dialog under its own course', async () => {
    mountGradebook();
    const driver = new DomPageDriver();
    const extract = await runSkywardRecipe(driver, 'https://skyward.example.test');
    expect(extract.assignments.map((a) => [a.course, a.title, a.category])).toEqual([
      ['Algebra I', 'Quiz 1', ''],
      ['Biology', 'Lab 1', 'Major'],
    ]);
    expect(extract.assignments[0]).toMatchObject({
      pointsEarned: '19',
      pointsPossible: '20',
      status: 'graded',
    });
    expect(driver.evaluated.filter((n) => n === 'openSkywardGradeInfo')).toHaveLength(2);
  });

  it('skips a course whose dialog never loads, without copying the previous course', async () => {
    mountGradebook({ silentCni: '333', extraCourse: true });
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test');
    expect(extract.assignments.map((a) => a.course)).toEqual(['Algebra I', 'Biology']);
    const art = extract.courses.find((c) => c.name === 'Art');
    expect(art?.grades).toEqual({ '1ST': '100' });
  });

  it('loads gradebook from home by clicking the Gradebook nav link (nested label)', async () => {
    document.body.innerHTML = buildM402SkywardHomeHtml();
    const driver = new HomeThenGradebookDriver();
    const extract = await runSkywardRecipe(driver, 'https://skyward.example.test');
    expect(driver.navigatedToGradebook.value).toBe(true);
    expect(driver.url()).toContain('sfgradebook');
    expect(extract.courses).toHaveLength(2);
    expect(extract.assignments.length).toBeGreaterThan(0);
  });
});

describe('grade dialog page functions', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('a closed dialog is marked read: not ready and not extracted again', () => {
    document.body.innerHTML =
      '<div class="sf_DialogWrap"><a title="Close" href="#">x</a><div id="gradeInfoDialog">' +
      `<table><tr><th>Due</th><th>Assignment</th></tr>${FAKE_PORTAL_SKYWARD_ASSIGNMENTS['111']}</table></div></div>`;
    expect(isSkywardGradeInfoReady({ selectors: SKYWARD_SELECTORS_V1 })).toBe('unverified');
    expect(
      extractSkywardCourseAssignments({
        selectors: SKYWARD_SELECTORS_V1,
        courseName: 'A',
        coursePeriod: '1',
      })
    ).toHaveLength(1);
    expect(closeSkywardDialogs(SKYWARD_SELECTORS_V1)).toBe(1);
    expect(isSkywardGradeInfoReady({ selectors: SKYWARD_SELECTORS_V1 })).toBe('');
    expect(
      extractSkywardCourseAssignments({
        selectors: SKYWARD_SELECTORS_V1,
        courseName: 'B',
        coursePeriod: '2',
      })
    ).toEqual([]);
  });
});

/** Four classes in period order, each with one piece of work only it has. */
const FAMILY_ACCESS_CLASSES = [
  { cni: '501', name: 'Geometry', period: '1', work: 'Triangle Quiz' },
  { cni: '502', name: 'Fitness', period: '2', work: 'Mile Run' },
  { cni: '503', name: 'Ceramics', period: '3', work: 'Slab Box' },
  { cni: '504', name: 'Chemistry', period: '4', work: 'Mole Lab' },
] as const;

/**
 * The dialog body Family Access returns for one class, in the real page's shape: an outer
 * grid whose id ends in the section id, a first row with the heading, a second row with
 * the assignment grid.
 */
function familyAccessDialogBody(
  c: (typeof FAMILY_ACCESS_CLASSES)[number],
  opts: { withSectionId: boolean; withHeading: boolean }
): string {
  const section = `900_${c.cni}_0_01`;
  const id = (name: string): string => (opts.withSectionId ? ` id="${name}"` : '');
  const heading = opts.withHeading
    ? `<h2 class="gb_heading"><span><a href="#">${c.name.toUpperCase()}</a>&nbsp;` +
      `<span>(Period&nbsp;<b>${c.period}</b>)</span>&nbsp;<a href="#">Teacher ${c.period}</a></span></h2>`
    : '';
  return (
    `<div${id(`grid_stuGradeInfoGrid_${section}_gridWrap`)}>` +
    '<table id="grid_stuTermSummaryGrid_900_1_0_01"><thead><tr>' +
    '<th colspan="2">2ND Grade<br><span>(10/13/2026 - 12/18/2026)</span></th><th>Score</th>' +
    '</tr><tr><th colspan="2">1ST Grade<br><span>(08/12/2026 - 10/09/2026)</span></th></tr></thead></table>' +
    `<table${id(`grid_stuGradeInfoGrid_${section}`)}><tbody>` +
    `<tr><td><div>${heading}</div><div><h2 class="gb_heading">Summary</h2></div></td></tr>` +
    `<tr><td><table${id(`grid_stuAssignmentSummaryGrid_${section}_4`)}>` +
    '<thead><tr><th>Due</th><th>Assignment</th><th>Grade</th><th>Score(%)</th><th>Points Score</th><th>Missing</th></tr></thead>' +
    `<tbody><tr><td>10/0${c.period}/2026</td><td>${c.work}</td><td>80</td><td>80.00</td><td>80 out of 100</td><td></td></tr></tbody>` +
    '</table></td></tr></tbody></table></div>'
  );
}

/**
 * Family Access as the real page behaves, which the simpler mountGradebook does not:
 *  - #gradeInfoDialog is itself the .sf_DialogWrap, and there is only one;
 *  - a click asks the server, and the answer comes back `answerAfterTicks` later;
 *  - until then the dialog keeps the PREVIOUS class's rows, while its other text
 *    changes (here the title), so "the content changed" does not mean "the new
 *    class arrived".
 * `silentCni` never answers.
 */
function mountFamilyAccess(
  opts: {
    answerAfterTicks?: number;
    silentCni?: string;
    withSectionId?: boolean;
    withHeading?: boolean;
  } = {}
): void {
  const answerAfterTicks = opts.answerAfterTicks ?? 3;
  const body = {
    withSectionId: opts.withSectionId ?? true,
    withHeading: opts.withHeading ?? true,
  };
  const classList = FAMILY_ACCESS_CLASSES.map((c) =>
    buildM402SkywardCourseTable(`900_${c.cni}_0_01`, c.name, c.period)
  ).join('');
  const gradeCells = FAMILY_ACCESS_CLASSES.map(
    (c) =>
      `<tr><td><a id="showGradeInfo" data-cni="${c.cni}" data-lit="2ND" href="#">8${c.period}</a></td></tr>`
  ).join('');
  document.body.innerHTML = [
    classList,
    `<table id="grid_stuGradesGrid">${gradeCells}</table>`,
    '<div id="gradeInfoDialog" class="sf_DialogWrap" style="display:none">',
    '<a class="sf_DialogClose" href="#">&nbsp;</a><div class="sf_DialogTitle"></div>',
    '<div class="sf_DialogHtml"></div></div>',
    '<div>Missing Assignments</div><div>Class Grades</div>',
  ].join('');

  const dialog = document.querySelector('#gradeInfoDialog') as HTMLElement;
  const title = dialog.querySelector('.sf_DialogTitle')!;
  dialog.querySelector('.sf_DialogClose')!.addEventListener('click', () => {
    dialog.style.display = 'none';
  });
  let clicks = 0;
  const later = (ticks: number, fn: () => void): void => {
    if (ticks <= 0) fn();
    else setTimeout(() => later(ticks - 1, fn), 0);
  };
  for (const cell of Array.from(document.querySelectorAll('a#showGradeInfo'))) {
    cell.addEventListener('click', () => {
      const c = FAMILY_ACCESS_CLASSES.find((x) => x.cni === cell.getAttribute('data-cni'))!;
      clicks++;
      title.textContent = `2ND Progress Report (request ${clicks})`;
      if (c.cni === opts.silentCni) return;
      later(answerAfterTicks, () => {
        dialog.querySelector('.sf_DialogHtml')!.innerHTML = familyAccessDialogBody(c, body);
        dialog.style.display = 'block';
      });
    });
  }
}

describe('runSkywardRecipe (the one reused grade dialog)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const filed = (extract: { assignments: { course: string; title: string }[] }): string[][] =>
    extract.assignments.map((a) => [a.course, a.title]);
  const OWN_WORK = FAMILY_ACCESS_CLASSES.map((c) => [c.name, c.work]);

  // 1 tick: each answer lands just after the next read, which used to file Geometry's list
  // twice, every later class one behind, and lose the last class's list. 3 ticks: answers
  // land later still, which used to file the first list under every class.
  it.each([1, 3])(
    'files each class its own work while the dialog still holds the class before (answer after %i ticks)',
    async (answerAfterTicks) => {
      mountFamilyAccess({ answerAfterTicks });
      const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test');
      expect(filed(extract)).toEqual(OWN_WORK);
      expect(extract.assignments.map((a) => a._cni)).toEqual(['501', '502', '503', '504']);
    }
  );

  it('reads the grading period the pop-up names (the newest one) onto each row', async () => {
    mountFamilyAccess({ answerAfterTicks: 1 });
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test');
    for (const a of extract.assignments) {
      expect([a.termLabel, a.termStart, a.termEnd]).toEqual(['2ND', '2026-10-13', '2026-12-18']);
    }
  });

  it('goes by the heading (period and name) when the dialog has no section id', async () => {
    mountFamilyAccess({ withSectionId: false });
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test');
    expect(filed(extract)).toEqual(OWN_WORK);
  });

  it('skips a class whose dialog never comes, and still reads the next class right', async () => {
    mountFamilyAccess({ silentCni: '502' });
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test');
    expect(filed(extract)).toEqual(OWN_WORK.filter(([name]) => name !== 'Fitness'));
  });

  it('stops filing when a dialog that names no class repeats the list before it', async () => {
    mountFamilyAccess({ withSectionId: false, withHeading: false });
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test');
    expect(filed(extract)).toEqual([OWN_WORK[0]]);
    expect(extract.courses.map((c) => c.currentGrade)).toEqual(['81', '82', '83', '84']);
  });
});

describe('isSkywardGradeInfoReady (whose dialog is it)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const geometry = FAMILY_ACCESS_CLASSES[0];
  const mount = (opts: { withSectionId: boolean; withHeading: boolean }): void => {
    document.body.innerHTML = `<div id="gradeInfoDialog" class="sf_DialogWrap">${familyAccessDialogBody(
      geometry,
      opts
    )}</div>`;
  };
  const ask = (course: { cni?: string; name: string; period: string }): string =>
    isSkywardGradeInfoReady({
      selectors: SKYWARD_SELECTORS_V1,
      cni: course.cni,
      courseName: course.name,
      coursePeriod: course.period,
    });

  it('is verified for the class the section id names, and not ready for any other', () => {
    mount({ withSectionId: true, withHeading: true });
    expect(ask({ cni: '501', name: 'Geometry', period: '1' })).toBe('verified');
    expect(ask({ cni: '502', name: 'Fitness', period: '2' })).toBe('');
    // The section id decides even when name and period would match.
    expect(ask({ cni: '50', name: 'Geometry', period: '1' })).toBe('');
  });

  it('without a section id, needs the heading to match on period and name', () => {
    mount({ withSectionId: false, withHeading: true });
    expect(ask({ cni: '501', name: 'Geometry', period: '1' })).toBe('verified');
    expect(ask({ cni: '502', name: 'Fitness', period: '2' })).toBe('');
    // Two classes can share a period (one each semester).
    expect(ask({ cni: '509', name: 'Health', period: '1' })).toBe('');
  });

  it('does not read a dialog that names another class', () => {
    mount({ withSectionId: true, withHeading: true });
    const read = (cni: string): number =>
      extractSkywardCourseAssignments({
        selectors: SKYWARD_SELECTORS_V1,
        courseName: 'x',
        coursePeriod: '9',
        cni,
      }).length;
    expect(read('502')).toBe(0);
    expect(read('501')).toBe(1);
  });

  it('a verified dialog stays readable after it was closed and marked', () => {
    mount({ withSectionId: true, withHeading: true });
    closeSkywardDialogs(SKYWARD_SELECTORS_V1);
    expect(ask({ cni: '501', name: 'Geometry', period: '1' })).toBe('verified');
  });
});

/** Family Access's header picker, as on every page of a signed-in family account. */
function mountStudentPicker(label: string): void {
  const area = document.createElement('div');
  area.id = 'sf_StudentListArea';
  area.innerHTML = '<div id="sf_StudentLabel"></div>';
  area.firstElementChild!.textContent = label;
  document.body.prepend(area);
}

async function wrongStudentStop(run: Promise<unknown>): Promise<SyncError> {
  const err = await run.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(SyncError);
  return err as SyncError;
}

describe('runSkywardRecipe (which student the portal shows)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('stops on "All Students" before opening the gradebook', async () => {
    mountGradebook();
    mountStudentPicker('All Students');
    const driver = new DomPageDriver();
    const err = await wrongStudentStop(
      runSkywardRecipe(driver, 'https://skyward.example.test', { studentNameHint: 'Ann Example' })
    );
    expect(err.phase).toBe('STUDENT_MISMATCH');
    expect(err.message).toMatch(/student menu/);
    expect(driver.evaluated).toEqual(['extractSkywardShownStudent']);
  });

  it('stops when a sibling is the one on screen', async () => {
    mountGradebook();
    mountStudentPicker('Ben Example');
    const err = await wrongStudentStop(
      runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test', {
        studentNameHint: 'Ann Example',
      })
    );
    expect(err.phase).toBe('STUDENT_MISMATCH');
  });

  it('reads the gradebook when the picker names the selected child', async () => {
    mountGradebook();
    mountStudentPicker('  EXAMPLE,  ANN M. ');
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test', {
      studentNameHint: 'Ann Example',
    });
    expect(extract.courses.map((c) => c.name)).toEqual(['Algebra I', 'Biology']);
  });

  it('reads the gradebook as before when the page has no picker', async () => {
    mountGradebook();
    const extract = await runSkywardRecipe(new DomPageDriver(), 'https://skyward.example.test', {
      studentNameHint: 'Ann Example',
    });
    expect(extract.courses).toHaveLength(2);
  });

  it('does not look at the picker when no child name is given', async () => {
    mountGradebook();
    mountStudentPicker('All Students');
    const driver = new DomPageDriver();
    await runSkywardRecipe(driver, 'https://skyward.example.test');
    expect(driver.evaluated).not.toContain('extractSkywardShownStudent');
  });
});

describe('skywardShowsSelectedStudent', () => {
  it.each([
    ['Ann Example', 'Ann Example', true],
    ['Ann Example', 'Ann', true],
    ['Ann', 'Ann Example', true],
    ['Example, Ann', 'ann example', true],
    ['Ben Example', 'Ann Example', false],
    ['All Students', 'Ann Example', false],
    ['All Students', 'Al', false],
    ['all students ▾', 'Ann Example', false],
    ['', 'Ann Example', true],
    ['Ann Example', '', true],
    ['Ann Example', '40021', true],
  ])('picker %j, child %j → %s', (shown, hint, expected) => {
    expect(skywardShowsSelectedStudent(shown, hint)).toBe(expected);
  });
});

describe('parseSkywardGradeCells', () => {
  it('keys grades by section id and the page’s own period literals', () => {
    const html =
      '<a id="showGradeInfo" data-cni="9" data-lit="T1">90</a>' +
      '<a data-lit="T2" class="x" id="showGradeInfo" data-cni="9">&nbsp;85&nbsp;</a>' +
      '<a id="showGradeInfo" data-cni="9" data-lit="T3">X</a>' +
      '<a id="showGradeInfo" data-cni="9" data-lit="T4"></a>' +
      '<a id="other" data-cni="9" data-lit="T5">70</a>';
    expect(parseSkywardGradeCells(html)).toEqual(new Map([['9', { T1: '90', T2: '85' }]]));
  });
});

describe('pickSkywardCurrentGrade', () => {
  it.each([
    [{ '1ST': '80', '2ND': '85', SM1: '83', '3RD': '90', '4TH': '99' }, '99'],
    [{ '1ST': '80', PR2: '82' }, '82'],
    [{ PR3: '77', '2ND': '85', SM1: '83' }, '77'],
    [{ T1: '90', T2: '85', SM1: '88', FIN: '87' }, '85'],
    [{ SM1: '88' }, '?'],
    [{}, '?'],
  ])('%j → %s', (grades, expected) => {
    expect(pickSkywardCurrentGrade(grades)).toBe(expected);
  });
});
