/**
 * deviceUnlock — Face ID / device passcode gate before using saved portal sign-ins.
 * PR 4 wires this into sync fill; this module only exposes the unlock API.
 */

import * as LocalAuthentication from 'expo-local-authentication';
import type {
  LocalAuthenticationOptions,
  LocalAuthenticationResult,
} from 'expo-local-authentication';

export type DeviceUnlockResult = 'ok' | 'declined' | 'unavailable';

export interface IDeviceUnlock {
  /** True when the phone has a lock (passcode / biometrics) tests can rely on. */
  canUnlock(): Promise<boolean>;
  /** Prompt Face ID / passcode. Reason is shown by the OS. */
  unlock(reason: string): Promise<DeviceUnlockResult>;
}

export interface ILocalAuthenticationDeps {
  hasHardwareAsync(): Promise<boolean>;
  isEnrolledAsync(): Promise<boolean>;
  authenticateAsync(options: LocalAuthenticationOptions): Promise<LocalAuthenticationResult>;
}

const USER_DECLINED_ERRORS: ReadonlySet<LocalAuthentication.LocalAuthenticationError> = new Set([
  'user_cancel',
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
      const [hasHardware, isEnrolled] = await Promise.all([
        deps.hasHardwareAsync(),
        deps.isEnrolledAsync(),
      ]);
      return hasHardware && isEnrolled;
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
  hasHardwareAsync: () => LocalAuthentication.hasHardwareAsync(),
  isEnrolledAsync: () => LocalAuthentication.isEnrolledAsync(),
  authenticateAsync: (options) => LocalAuthentication.authenticateAsync(options),
};

export const deviceUnlock: IDeviceUnlock = createDeviceUnlock(defaultLocalAuthenticationDeps);

export default deviceUnlock;
