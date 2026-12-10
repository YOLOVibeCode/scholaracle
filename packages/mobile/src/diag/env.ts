/** Runtime identity — OTA channel, API URL, app version, device. */

export interface DiagEnv {
  apiUrl: string;
  appVersion: string | null;
  nativeBuild: string | null;
  runtimeVersion: unknown;
  updateId: string | null;
  channel: string | null;
  updateCreatedAt: string | null;
  isEmbeddedLaunch: boolean | null;
  emergencyLaunchReason: string | null;
  model: string | null;
  os: string | null;
  locale: string | null;
  timezone: string | null;
}

function updatesSlice(): Pick<
  DiagEnv,
  'updateId' | 'channel' | 'updateCreatedAt' | 'isEmbeddedLaunch' | 'emergencyLaunchReason'
> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
    const Updates = require('expo-updates') as {
      updateId: string | null;
      channel: string | null;
      createdAt: Date | string | null;
      isEmbeddedLaunch: boolean;
      emergencyLaunchReason: string | null;
    };
    const created = Updates.createdAt;
    return {
      updateId: Updates.updateId ?? null,
      channel: Updates.channel ?? null,
      updateCreatedAt: created ? String(created) : null,
      isEmbeddedLaunch: Updates.isEmbeddedLaunch ?? null,
      emergencyLaunchReason: Updates.emergencyLaunchReason ?? null,
    };
  } catch {
    return {
      updateId: null,
      channel: null,
      updateCreatedAt: null,
      isEmbeddedLaunch: null,
      emergencyLaunchReason: null,
    };
  }
}

function deviceSlice(): Pick<DiagEnv, 'model' | 'os'> {
  try {
    // expo-device is not a declared dependency — optional require so the
    // native fingerprint does not change (OTA-safe).
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
    const Device = require('expo-device') as {
      modelName: string | null;
      osName: string | null;
      osVersion: string | null;
    };
    const os = [Device.osName, Device.osVersion].filter(Boolean).join(' ');
    return { model: Device.modelName ?? null, os: os || null };
  } catch {
    return { model: null, os: null };
  }
}

/** The parts of expo-constants' Constants object this file reads. */
interface IConstantsShape {
  readonly expoConfig?: {
    readonly version?: string;
    readonly runtimeVersion?: unknown;
    readonly ios?: { readonly buildNumber?: string };
  } | null;
  readonly nativeBuildVersion?: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * The installed binary's own version and build number (iOS build number, Android
 * version code), from the ExpoApplication native module. expo-notifications brings
 * that module into every build; the expo-application package itself is not a
 * dependency, so the module is asked for by name. Null in tests and wherever the
 * module is absent.
 */
function nativeApplication(): unknown {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
    const expo = require('expo') as {
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    return expo.requireOptionalNativeModule?.('ExpoApplication') ?? null;
  } catch {
    return null;
  }
}

/**
 * The app's own version, build number and runtime version.
 *
 * `constantsModule` is what `require('expo-constants')` returns. The Constants
 * object is that module's default export. Reading `expoConfig` off the module
 * itself finds nothing, which is what real builds did: the app did not know its
 * own version, so the version stamp showed "?" and the server's minimum-version
 * gate could never apply.
 *
 * The binary's own numbers come first when the native module gives them: an
 * over-the-air update carries the config of the commit it was published from,
 * which can be newer than the binary running it.
 */
export function versionSlice(
  constantsModule: unknown,
  application: unknown = null
): Pick<DiagEnv, 'appVersion' | 'nativeBuild' | 'runtimeVersion'> {
  const fromDefault = isRecord(constantsModule) ? constantsModule['default'] : undefined;
  const constants: IConstantsShape = isRecord(fromDefault)
    ? fromDefault
    : isRecord(constantsModule)
      ? constantsModule
      : {};
  const cfg = constants.expoConfig;
  const native = isRecord(application) ? application : {};
  return {
    appVersion: textOrNull(native['nativeApplicationVersion']) ?? cfg?.version ?? null,
    nativeBuild:
      textOrNull(native['nativeBuildVersion']) ??
      constants.nativeBuildVersion ??
      cfg?.ios?.buildNumber ??
      null,
    runtimeVersion: cfg?.runtimeVersion ?? null,
  };
}

export function snapshotEnv(): DiagEnv {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
  const constantsModule: unknown = require('expo-constants');
  return {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'https://api.scholarmancy.com',
    ...versionSlice(constantsModule, nativeApplication()),
    ...updatesSlice(),
    ...deviceSlice(),
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}
