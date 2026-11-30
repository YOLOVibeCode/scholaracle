import {
  SecurityLevel,
  type LocalAuthenticationOptions,
  type LocalAuthenticationResult,
} from 'expo-local-authentication';
import {
  createDeviceUnlock,
  deviceUnlock,
  type IDeviceUnlock,
  type ILocalAuthenticationDeps,
} from './deviceUnlock';
import { isE2eAutoUnlockEnabled } from '../sync/e2eTestSettings';

const e2eDeps: ILocalAuthenticationDeps = {
  getEnrolledLevelAsync: async () => SecurityLevel.BIOMETRIC_STRONG,
  authenticateAsync: async (
    _options: LocalAuthenticationOptions
  ): Promise<LocalAuthenticationResult> => ({
    success: true,
  }),
};

/** Device unlock gate; E2E builds auto-approve without a biometric prompt. */
export function appDeviceUnlock(): IDeviceUnlock {
  if (isE2eAutoUnlockEnabled()) {
    return createDeviceUnlock(e2eDeps);
  }
  return deviceUnlock;
}
