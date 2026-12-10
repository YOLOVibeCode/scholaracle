import { isUpdateRequired } from '../version/minVersion';
import { snapshotEnv, versionSlice } from './env';

const constants = {
  expoConfig: { version: '1.0.0', runtimeVersion: '1' },
  nativeBuildVersion: '14',
};

describe('versionSlice', () => {
  it('reads the Constants object from the module default export, as a real build has it', () => {
    const realModule = { __esModule: true, default: constants, AppOwnership: {} };

    expect(versionSlice(realModule)).toEqual({
      appVersion: '1.0.0',
      nativeBuild: '14',
      runtimeVersion: '1',
    });
  });

  it('still reads a module that is the Constants object itself', () => {
    expect(versionSlice(constants)).toEqual({
      appVersion: '1.0.0',
      nativeBuild: '14',
      runtimeVersion: '1',
    });
  });

  it('falls back to the configured iOS build number when the native one is missing', () => {
    const module = {
      default: { expoConfig: { version: '1.0.0', ios: { buildNumber: '53' } } },
    };

    expect(versionSlice(module).nativeBuild).toBe('53');
  });

  it("prefers the binary's own version and build number when the native module gives them", () => {
    // An update published from a newer commit runs on an older binary: the config says
    // 1.1.0, the binary is 1.0.0 build 14, and the gate must judge the binary.
    const newerConfig = { default: { expoConfig: { version: '1.1.0', runtimeVersion: '1' } } };
    const application = { nativeApplicationVersion: '1.0.0', nativeBuildVersion: '14' };

    expect(versionSlice(newerConfig, application)).toEqual({
      appVersion: '1.0.0',
      nativeBuild: '14',
      runtimeVersion: '1',
    });
  });

  it.each([
    ['is absent', null],
    ['has empty values', { nativeApplicationVersion: '', nativeBuildVersion: '' }],
    ['has values that are not text', { nativeApplicationVersion: 100, nativeBuildVersion: 14 }],
  ])('falls back to the config when the native module %s', (_label, application) => {
    expect(versionSlice({ default: constants }, application)).toEqual({
      appVersion: '1.0.0',
      nativeBuild: '14',
      runtimeVersion: '1',
    });
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a module with no config', { default: {} }],
    ['a module whose config is null', { default: { expoConfig: null } }],
    ['text', 'expo-constants'],
  ])('knows no version from %s, and does not throw', (_label, module) => {
    expect(versionSlice(module)).toEqual({
      appVersion: null,
      nativeBuild: null,
      runtimeVersion: null,
    });
  });
});

describe('snapshotEnv', () => {
  afterEach(() => {
    jest.resetModules();
    jest.dontMock('expo-constants');
    jest.dontMock('expo');
  });

  it('asks the ExpoApplication native module for the build number', () => {
    const requireOptionalNativeModule = jest.fn((name: string) =>
      name === 'ExpoApplication'
        ? { nativeApplicationVersion: '1.0.0', nativeBuildVersion: '14' }
        : null
    );
    jest.doMock('expo-constants', () => ({
      __esModule: true,
      default: { expoConfig: { version: '1.0.0', runtimeVersion: '1' } },
    }));
    jest.doMock('expo', () => ({ requireOptionalNativeModule }), { virtual: true });

    const env = snapshotEnv();

    expect(requireOptionalNativeModule).toHaveBeenCalledWith('ExpoApplication');
    expect(env.appVersion).toBe('1.0.0');
    expect(env.nativeBuild).toBe('14');
  });

  it('still answers when the expo package cannot be loaded', () => {
    jest.doMock('expo-constants', () => ({ __esModule: true, default: constants }));
    jest.doMock(
      'expo',
      () => {
        throw new Error('not available here');
      },
      { virtual: true }
    );

    expect(snapshotEnv().appVersion).toBe('1.0.0');
  });

  it('gives the launch gate a version it can compare, so a required update applies', () => {
    jest.doMock('expo-constants', () => ({ __esModule: true, default: constants }));

    const env = snapshotEnv();

    expect(env.appVersion).toBe('1.0.0');
    expect(env.nativeBuild).toBe('14');
    const policy = {
      minVersion: '1.0.1',
      minBuild: null,
      message: null,
      storeUrls: { ios: null, android: null },
    };
    expect(isUpdateRequired(env.appVersion, env.nativeBuild, policy)).toBe(true);
    // The gate lets everything through when the app does not know its version:
    // that is what every real build did before.
    expect(isUpdateRequired(null, null, policy)).toBe(false);
  });
});
