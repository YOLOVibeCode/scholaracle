/**
 * Jest setup for mobile companion — Node/ts-jest harness.
 * Mocks Expo modules; no React Native Jest preset (RN 0.86 ESM breaks jest-expo).
 */
/// <reference types="jest" />
/// <reference types="node" />

(global as { __DEV__?: boolean }).__DEV__ = true;

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
  WHEN_UNLOCKED: 'whenUnlocked',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly',
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k: string) => store.get(k) ?? null),
      setItem: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
      }),
      removeItem: jest.fn(async (k: string) => {
        store.delete(k);
      }),
      clear: jest.fn(async () => {
        store.clear();
      }),
      getAllKeys: jest.fn(async () => [...store.keys()]),
      multiGet: jest.fn(async (keys: string[]) => keys.map((k) => [k, store.get(k) ?? null])),
      multiSet: jest.fn(async (pairs: Array<[string, string]>) => {
        for (const [k, v] of pairs) store.set(k, v);
      }),
    },
  };
});

jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => '00000000-0000-4000-8000-000000000001'),
  digestStringAsync: jest.fn(async (_algo: string, data: string) => {
    let h = 0;
    for (let i = 0; i < data.length; i += 1) h = (h * 31 + data.charCodeAt(i)) >>> 0;
    return h.toString(16).padStart(64, '0');
  }),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
}));

// react-native ships Flow-typed sources jest can't parse; mock the pieces used.
jest.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (spec: { ios?: unknown }) => spec.ios },
  Linking: { openURL: jest.fn(async () => true), canOpenURL: jest.fn(async () => true) },
  AppState: {
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    currentState: 'active',
  },
}));

jest.mock('expo-linking', () => ({
  useLinkingURL: jest.fn(() => null),
  openURL: jest.fn(async () => true),
}));

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn().mockResolvedValue(0),
  authenticateAsync: jest.fn().mockResolvedValue({ success: false, error: 'not_available' }),
}));

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(),
  useKeepAwake: jest.fn(),
}));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getExpoPushTokenAsync: jest.fn().mockResolvedValue({ data: 'ExponentPushToken[test]' }),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(null),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
}));
