import {
  createDeviceUnlock,
  type ILocalAuthenticationDeps,
  type DeviceUnlockResult,
} from './deviceUnlock';
import {
  SecurityLevel,
  type LocalAuthenticationOptions,
  type LocalAuthenticationResult,
} from 'expo-local-authentication';

function makeDeps(overrides: Partial<ILocalAuthenticationDeps> = {}): ILocalAuthenticationDeps & {
  calls: { authenticate: LocalAuthenticationOptions[] };
} {
  const calls = { authenticate: [] as LocalAuthenticationOptions[] };
  return {
    getEnrolledLevelAsync: jest.fn(async () => SecurityLevel.BIOMETRIC_STRONG),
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
    it('returns false when no lock is enrolled (SecurityLevel.NONE)', async () => {
      const deps = makeDeps({
        getEnrolledLevelAsync: jest.fn(async () => SecurityLevel.NONE),
      });
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.canUnlock()).resolves.toBe(false);
      expect(deps.getEnrolledLevelAsync).toHaveBeenCalled();
    });

    it('returns true for passcode-only devices (SecurityLevel.SECRET)', async () => {
      const deps = makeDeps({
        getEnrolledLevelAsync: jest.fn(async () => SecurityLevel.SECRET),
      });
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.canUnlock()).resolves.toBe(true);
    });

    it('returns true when biometrics are enrolled', async () => {
      const deps = makeDeps({
        getEnrolledLevelAsync: jest.fn(async () => SecurityLevel.BIOMETRIC_STRONG),
      });
      const unlock = createDeviceUnlock(deps);

      await expect(unlock.canUnlock()).resolves.toBe(true);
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

    it('does not disable device fallback (passcode remains available)', async () => {
      const deps = makeDeps();
      const unlock = createDeviceUnlock(deps);

      await unlock.unlock('Reason');

      expect(deps.calls.authenticate[0]).not.toHaveProperty('disableDeviceFallback', true);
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

    it('returns declined when the user chooses passcode fallback', async () => {
      const deps = makeDeps({
        authenticateAsync: jest.fn(async () => ({
          success: false,
          error: 'user_fallback' as const,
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
