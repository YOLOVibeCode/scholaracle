import * as fs from 'node:fs';
import * as path from 'node:path';

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'App.tsx'), 'utf8');

describe('fresh install check wiring in App.tsx', () => {
  it('runs ensureFreshInstallChecked once at startup and before portal migrations', () => {
    expect(APP).toMatch(/ensureFreshInstallChecked/);
    expect(APP).toMatch(/void ensureFreshInstallChecked\(\)/);
    expect(APP).toMatch(/await ensureFreshInstallChecked\(\)/);
    expect(APP).toMatch(
      /await ensureFreshInstallChecked\(\);\s*\n\s*await resavePortalCredentialsThisDeviceOnlyOnce/
    );
  });
});
