/**
 * Source-level wiring for "one tap syncs every source" (repo pattern:
 * sharing/sharingWiring.test.ts). There is no RN render harness.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

const MOBILE = path.join(__dirname, '..', '..');
const read = (...p: string[]): string => fs.readFileSync(path.join(MOBILE, ...p), 'utf8');

const APP = read('App.tsx');
const DASH = read('src', 'screens', 'DashboardScreen.tsx');
const SETTINGS = read('src', 'screens', 'SettingsScreen.tsx');
const SYNC = read('src', 'screens', 'SyncScreen.tsx');
const SYNC_ALL = read('src', 'screens', 'SyncAllScreen.tsx');
const KEEP = read('src', 'sync', 'useSyncKeepAwake.ts');

describe('sync now covers every source on a child', () => {
  it('App lists every connected source for the child, then queues them', () => {
    expect(APP).toMatch(/listForStudentRecord\(student\)/);
    expect(APP).toMatch(/sources\.length === 1/);
    expect(APP).toMatch(/syncAllSources: sources/);
    expect(APP).not.toMatch(/getForStudentRecord\(student\)/);
  });

  it('Sync everyone on Settings passes every saved source, not one login', () => {
    expect(SETTINGS).toMatch(/testID="button-sync-everyone"/);
    expect(SETTINGS).toMatch(/onPress=\{\(\) => onSyncAll\(sources\)\}/);
    expect(APP).toMatch(/syncAllReturn: 'settings'/);
    expect(APP).toMatch(/students=\{home\.students\}/);
  });

  it('labels children with names, not portal ids', () => {
    expect(SETTINGS).toMatch(/displayNameForSource\(source, students\)/);
    expect(APP).toMatch(/displayNameForSource\(source, home\.students\)/);
  });

  it('SyncAllScreen keys the WebView per login and pauses when the login changes', () => {
    expect(SYNC_ALL).not.toMatch(/readonly credentialKey/);
    expect(SYNC_ALL).toMatch(/activeItem\?\.connectedSource\.credentialKey/);
    expect(SYNC_ALL).toMatch(/key=\{credentialKey\}/);
    expect(SYNC_ALL).toMatch(
      /next\.connectedSource\.credentialKey === item\.connectedSource\.credentialKey/
    );
    expect(SYNC_ALL).toMatch(/I'm signed in, continue sync|I’m signed in, continue sync/);
  });

  it('keeps the screen awake on both sync screens', () => {
    expect(KEEP).toMatch(/activateKeepAwakeAsync\(TAG\)/);
    expect(KEEP).toMatch(/deactivateKeepAwake\(TAG\)/);
    expect(SYNC).toMatch(/useSyncKeepAwake\(\)/);
    expect(SYNC_ALL).toMatch(/useSyncKeepAwake\(\)/);
  });

  it('the child view lists each source and sends changes to the website', () => {
    expect(DASH).toMatch(/testID="child-sources"/);
    expect(DASH).toMatch(/listForStudentRecord/);
    expect(DASH).toMatch(/Manage on website/);
    // The sources page of the website this build belongs with (a test build opens the test site).
    expect(DASH).toMatch(/openURL\(websiteUrl\(SOURCES_PATH\)\)/);
    expect(APP).toMatch(/studentExternalId=\{nav\.student\.studentId\}/);
  });
});
