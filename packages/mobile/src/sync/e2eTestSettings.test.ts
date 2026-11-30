import { readFileSync } from 'fs';
import { join } from 'path';
import { isE2eAllowInsecurePortalEnabled, isE2eAutoUnlockEnabled } from './e2eTestSettings';

describe('e2eTestSettings', () => {
  const savedAuto = process.env['EXPO_PUBLIC_E2E_AUTO_UNLOCK'];
  const savedInsecure = process.env['EXPO_PUBLIC_E2E_ALLOW_INSECURE_PORTAL'];

  afterEach(() => {
    if (savedAuto === undefined) delete process.env['EXPO_PUBLIC_E2E_AUTO_UNLOCK'];
    else process.env['EXPO_PUBLIC_E2E_AUTO_UNLOCK'] = savedAuto;
    if (savedInsecure === undefined) delete process.env['EXPO_PUBLIC_E2E_ALLOW_INSECURE_PORTAL'];
    else process.env['EXPO_PUBLIC_E2E_ALLOW_INSECURE_PORTAL'] = savedInsecure;
  });

  it('defaults both switches off', () => {
    delete process.env['EXPO_PUBLIC_E2E_AUTO_UNLOCK'];
    delete process.env['EXPO_PUBLIC_E2E_ALLOW_INSECURE_PORTAL'];
    expect(isE2eAutoUnlockEnabled()).toBe(false);
    expect(isE2eAllowInsecurePortalEnabled()).toBe(false);
  });

  it('production EAS profile does not ship the E2E switches', () => {
    const eas = JSON.parse(readFileSync(join(__dirname, '../../eas.json'), 'utf8')) as {
      build: { production: { env?: Record<string, string> } };
    };
    const env = eas.build.production.env ?? {};
    expect(env['EXPO_PUBLIC_E2E_AUTO_UNLOCK']).toBeUndefined();
    expect(env['EXPO_PUBLIC_E2E_ALLOW_INSECURE_PORTAL']).toBeUndefined();
  });
});
