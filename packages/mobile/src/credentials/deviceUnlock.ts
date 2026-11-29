/**
 * deviceUnlock — Face ID / device passcode gate before using saved portal sign-ins.
 * PR 4 wires this into sync fill; this module only exposes the unlock API.
 */

import * as LocalAuthentication from 'expo-local-authentication';
import {
  SecurityLevel,
  type LocalAuthenticationOptions,
  type LocalAuthenticationResult,
} from 'expo-local-authentication';

export type DeviceUnlockResult = 'ok' | 'declined' | 'unavailable';

export interface IDeviceUnlock {
  /** True when the phone has a lock (passcode / biometrics) tests can rely on. */
  canUnlock(): Promise<boolean>;
  /** Prompt Face ID / passcode. Reason is shown by the OS. */
  unlock(reason: string): Promise<DeviceUnlockResult>;
}

export interface ILocalAuthenticationDeps {
  getEnrolledLevelAsync(): Promise<SecurityLevel>;
  authenticateAsync(options: LocalAuthenticationOptions): Promise<LocalAuthenticationResult>;
}

const USER_DECLINED_ERRORS: ReadonlySet<LocalAuthentication.LocalAuthenticationError> = new Set([
  'user_cancel',
  'user_fallback',
]);

function mapAuthResult(result: LocalAuthenticationResult): DeviceUnlockResult {
  if (result.success) {
    return 'ok';
  }
  if (USER_DECLINED_ERRORS.has(result.error)) {
    return 'declined';
  }
  return 'unavailable';
}

export function createDeviceUnlock(deps: ILocalAuthenticationDeps): IDeviceUnlock {
  return {
    async canUnlock(): Promise<boolean> {
      const level = await deps.getEnrolledLevelAsync();
      return level !== SecurityLevel.NONE;
    },
    async unlock(reason: string): Promise<DeviceUnlockResult> {
      const result = await deps.authenticateAsync({
        promptMessage: reason,
        fallbackLabel: 'Use Passcode',
      });
      return mapAuthResult(result);
    },
  };
}

const defaultLocalAuthenticationDeps: ILocalAuthenticationDeps = {
  getEnrolledLevelAsync: () => LocalAuthentication.getEnrolledLevelAsync(),
  authenticateAsync: (options) => LocalAuthentication.authenticateAsync(options),
};

export const deviceUnlock: IDeviceUnlock = createDeviceUnlock(defaultLocalAuthenticationDeps);

export default deviceUnlock;
