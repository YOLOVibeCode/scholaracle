import {
  createDeviceUnlock,
  type ILocalAuthenticationDeps,
  type DeviceUnlockResult,
} from './deviceUnlock';
import type {
  LocalAuthenticationOptions,
  LocalAuthenticationResult,
} from 'expo-local-authentication';

function makeDeps(overrides: Partial<ILocalAuthenticationDeps> = {}): ILocalAuthenticationDeps & {
  calls: { authenticate: LocalAuthenticationOptions[] };
} {
  const calls = { authenticate: [] as LocalAuthenticationOptions[] };
  return {
    hasHardwareAsync: jest.fn(async () => true),
    isEnrolledAsync: jest.fn(async () => true),
    authenticateAsync: jest.fn(async (options: LocalAuthenticationOptions) => {
      calls.authenticate.push(options);
      return { success: true as const };
    }),
    calls,
    ...overrides,
  };
}

describe('deviceUnlock', () => {
  describe('canUnlock', () => {
    it('returns true when hardware is present and biometrics are enrolled', async () => {
      const deps = makeDeps();
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.canUnlock()).resolves.toBe(true);
      expect(deps.hasHardwareAsync).toHaveBeenCalled();
      expect(deps.isEnrolledAsync).toHaveBeenCalled();
    });

    it('returns false when the device has no biometric hardware', async () => {
      const deps = makeDeps({
        hasHardwareAsync: jest.fn(async () => false),
        isEnrolledAsync: jest.fn(async () => true),
      });
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.canUnlock()).resolves.toBe(false);
    });

    it('returns false when nothing is enrolled (no device lock)', async () => {
      const deps = makeDeps({
        hasHardwareAsync: jest.fn(async () => true),
        isEnrolledAsync: jest.fn(async () => false),
      });
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.canUnlock()).resolves.toBe(false);
    });
  });

  describe('unlock', () => {
    it('returns ok when authentication succeeds', async () => {
      const deps = makeDeps();
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.unlock('Unlock saved sign-in')).resolves.toBe<DeviceUnlockResult>('ok');
      expect(deps.calls.authenticate).toEqual([
        { promptMessage: 'Unlock saved sign-in', fallbackLabel: 'Use Passcode' },
      ]);
    });

    it('returns declined when the user cancels', async () => {
      const deps = makeDeps({
        authenticateAsync: jest.fn(async () => ({
          success: false,
          error: 'user_cancel' as const,
        })),
      });
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.unlock('Reason')).resolves.toBe('declined');
    });

    it.each([
      'not_available',
      'not_enrolled',
      'lockout',
      'authentication_failed',
      'unknown',
    ] as const)('returns unavailable for error %s', async (error) => {
      const deps = makeDeps({
        authenticateAsync: jest.fn(async (): Promise<LocalAuthenticationResult> => ({
          success: false,
          error,
        })),
      });
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.unlock('Reason')).resolves.toBe('unavailable');
    });
  });
});
