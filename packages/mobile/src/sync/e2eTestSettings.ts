/**
 * Build-time switches used only for Maestro E2E on simulators. Shipped store builds
 * must never enable these (see e2eTestSettings.test.ts).
 */

export function isE2eAutoUnlockEnabled(): boolean {
  return process.env['EXPO_PUBLIC_E2E_AUTO_UNLOCK'] === '1';
}

export function isE2eAllowInsecurePortalEnabled(): boolean {
  return process.env['EXPO_PUBLIC_E2E_ALLOW_INSECURE_PORTAL'] === '1';
}
