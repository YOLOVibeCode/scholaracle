/**
 * freshInstallCleanup — detects a fresh install (app deleted and installed again)
 * by comparing two copies of the same random install id: one in AsyncStorage
 * (slc_install_id), which is removed with the app, and one in the Keychain with
 * the same key, which survives on iPhone.
 *
 * When AsyncStorage has no id but the Keychain still does, leftover Keychain data
 * from the previous install is cleared (portal sign-ins, the saved Scholarmancy
 * login, and the dev-seed flag) only after a new AsyncStorage id is written
 * successfully — so a failed write never triggers a second cleanup that would
 * delete sign-ins saved since.
 *
 * When neither store has an id (first launch after an update from a build without
 * this code), the outcome is first-run and nothing is deleted — an update never
 * removes a saved sign-in.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { clearSavedLogin } from './savedLoginStore';
import { deviceKeychain, portalLoginStore } from './portalLoginStore';

const APP_INSTALL_ID_KEY = 'slc_install_id';
const DEV_SEED_FLAG_KEY = 'slc_dev_creds_seeded_v1';

export type FreshInstallOutcome =
  'existing-install' | 'first-run' | 'cleared-leftovers' | 'skipped';

export interface IFreshInstallDeps {
  getAppInstallId(): Promise<string | null>;
  setAppInstallId(id: string): Promise<void>;
  getKeychainInstallId(): Promise<string | null>;
  setKeychainInstallId(id: string): Promise<void>;
  removeAllPortalLogins(): Promise<number>;
  clearSavedLogin(): Promise<void>;
  clearDevSeedFlag(): Promise<void>;
  newInstallId(): string;
}

const defaultFreshInstallDeps: IFreshInstallDeps = {
  getAppInstallId: () => AsyncStorage.getItem(APP_INSTALL_ID_KEY),
  setAppInstallId: (id) => AsyncStorage.setItem(APP_INSTALL_ID_KEY, id),
  getKeychainInstallId: () => deviceKeychain.get(APP_INSTALL_ID_KEY),
  setKeychainInstallId: (id) => deviceKeychain.set(APP_INSTALL_ID_KEY, id),
  removeAllPortalLogins: () => portalLoginStore.removeAll(),
  clearSavedLogin: () => clearSavedLogin(),
  clearDevSeedFlag: () => deviceKeychain.remove(DEV_SEED_FLAG_KEY),
  newInstallId: () => Crypto.randomUUID(),
};

export async function clearLeftoverLoginsOnFreshInstall(
  deps: IFreshInstallDeps = defaultFreshInstallDeps
): Promise<FreshInstallOutcome> {
  let appId: string | null;
  let keychainId: string | null;
  try {
    appId = await deps.getAppInstallId();
    keychainId = await deps.getKeychainInstallId();
  } catch {
    return 'skipped';
  }

  if (appId !== null) {
    if (keychainId === appId) {
      return 'existing-install';
    }
    try {
      await deps.setKeychainInstallId(appId);
    } catch {
      return 'skipped';
    }
    return 'existing-install';
  }

  if (keychainId === null) {
    const newId = deps.newInstallId();
    try {
      await deps.setAppInstallId(newId);
      await deps.setKeychainInstallId(newId);
    } catch {
      return 'skipped';
    }
    return 'first-run';
  }

  const newId = deps.newInstallId();
  try {
    await deps.setAppInstallId(newId);
  } catch {
    return 'skipped';
  }

  await deps.removeAllPortalLogins().catch(() => undefined);
  await deps.clearSavedLogin().catch(() => undefined);
  await deps.clearDevSeedFlag().catch(() => undefined);
  await deps.setKeychainInstallId(newId).catch(() => undefined);
  return 'cleared-leftovers';
}

let ensureFreshInstallPromise: Promise<FreshInstallOutcome> | null = null;

/** Runs the check once per app start. Never rejects. */
export function ensureFreshInstallChecked(): Promise<FreshInstallOutcome> {
  if (!ensureFreshInstallPromise) {
    ensureFreshInstallPromise = clearLeftoverLoginsOnFreshInstall().catch(() => 'skipped' as const);
  }
  return ensureFreshInstallPromise;
}

/** Clears the once-per-start memo (unit tests only). */
export function resetEnsureFreshInstallMemoForTests(): void {
  ensureFreshInstallPromise = null;
}
