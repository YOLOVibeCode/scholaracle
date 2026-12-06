/**
 * Source-level guard for the "changed in the latest sync" marks on the phone (repo pattern:
 * dashboardHeaderWiring.test.ts; there is no RN render harness).
 *
 * The mark is secondary: each list row carries it under its title, and the lists keep the
 * order they had (missing first). Nothing sorts or filters on the mark.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

const SCREENS = __dirname;
const read = (name: string): string => fs.readFileSync(path.join(SCREENS, name), 'utf8');

const DASH = read('DashboardScreen.tsx');
const COURSE = read('CourseDetailScreen.tsx');

/** The JSX between `marker` and the next `renderItem` / list end, for one list. */
function slice(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error(`could not find ${from} … ${to}`);
  return source.slice(start, end);
}

describe('latest-sync marks on the phone', () => {
  it('marks a changed assignment under its title on the Assignments tab', () => {
    const list = slice(DASH, "activeTab === 'assignments'", "activeTab === 'grades'");
    const title = list.indexOf('{item.title}');
    const mark = list.indexOf(
      '<SyncChangeMark mark={item} testID="mark-assignment-sync-change" />'
    );
    expect(title).toBeGreaterThan(-1);
    expect(mark).toBeGreaterThan(title);
    // Still grouped Missing, Upcoming, Past exactly as before.
    expect(list).toContain('sections={groupAssignmentsByStatus(data?.assignments ?? [])}');
  });

  it('marks a changed course on the Grades tab, in the order the server sent', () => {
    const list = slice(DASH, "activeTab === 'grades'", "activeTab === 'documents'");
    expect(list).toContain('<SyncChangeMark mark={item} testID="mark-course-sync-change" />');
    expect(list).toContain("sections={[{ title: 'Grades', data: [...(data?.grades ?? [])] }]}");
  });

  it('shows the child summary line from the grades response', () => {
    expect(DASH).toContain('changesSinceLastSync: gradesRes.changesSinceLastSync');
    expect(DASH).toContain(
      '<SyncChangesSummary count={data?.changesSinceLastSync} testID="text-sync-changes" />'
    );
  });

  it('marks a changed assignment on a course page', () => {
    expect(COURSE).toContain('<SyncChangeMark mark={item} testID="mark-assignment-sync-change" />');
    expect(COURSE).toContain('sections={sections}');
  });

  it('never sorts or filters a list by the mark', () => {
    for (const source of [DASH, COURSE]) {
      expect(source).not.toMatch(/sort\([^)]*changedSinceLastSync/);
      expect(source).not.toMatch(/filter\([^)]*changedSinceLastSync/);
    }
  });
});
