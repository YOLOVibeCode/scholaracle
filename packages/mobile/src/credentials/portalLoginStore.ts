/**
 * portalLoginStore — the one place the app reads and writes saved school
 * sign-ins in the device Keychain. Each login is JSON (username, password,
 * baseUrl, provider, loginMethod); every write uses THIS_DEVICE_ONLY so
 * entries stay off iCloud Keychain backups.
 *
 * The store also keeps slc_portal_login_index in the Keychain: a JSON list of
 * credential keys it has written. That list is how a fresh install can find
 * sign-ins the previous install left behind. The connected-source registry
 * lives in AsyncStorage (slc_connected_sources), which is deleted with the
 * app; Keychain entries on iPhone are not.
 */
import * as SecureStore from 'expo-secure-store';

export type PortalProvider = 'canvas' | 'skyward' | 'aeries' | 'parent-square';

/** How the parent signs in at this portal (stored for fill eligibility). */
export type PortalLoginMethod = 'password' | 'other' | 'token';

export interface IPortalLogin {
  readonly username: string;
  readonly password: string;
  readonly baseUrl: string;
  readonly provider: PortalProvider;
  readonly loginMethod: PortalLoginMethod;
  /** When true, sync may auto-fill after device unlock. Default false for legacy entries. */
  readonly fillEnabled: boolean;
}

/** The only seam to the device Keychain. Tests pass an in-memory one. */
export interface IKeychain {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface IPortalLoginStore {
  read(key: string): Promise<IPortalLogin | null>;
  save(key: string, login: IPortalLogin): Promise<void>;
  replacePassword(key: string, password: string): Promise<void>;
  setFillEnabled(key: string, fillEnabled: boolean): Promise<void>;
  forgetPassword(key: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Removes every sign-in this store saved. Returns how many it removed. */
  removeAll(): Promise<number>;
}

const PORTAL_LOGIN_INDEX_KEY = 'slc_portal_login_index';

const VALID_PROVIDERS = new Set<PortalProvider>(['canvas', 'skyward', 'aeries', 'parent-square']);

export const deviceKeychain: IKeychain = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  remove: (key) => SecureStore.deleteItemAsync(key),
};

function parsePortalLogin(raw: string): IPortalLogin | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const baseUrl = obj['baseUrl'];
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') return null;
  const provider = obj['provider'];
  if (typeof provider !== 'string' || !VALID_PROVIDERS.has(provider as PortalProvider)) {
    return null;
  }
  const username = typeof obj['username'] === 'string' ? obj['username'] : '';
  const password = typeof obj['password'] === 'string' ? obj['password'] : '';
  const rawMethod = typeof obj['loginMethod'] === 'string' ? obj['loginMethod'] : 'direct';
  const loginMethod: PortalLoginMethod =
    rawMethod === 'other' || rawMethod === 'google_sso'
      ? 'other'
      : rawMethod === 'token'
        ? 'token'
        : 'password';
  const fillEnabled = typeof obj['fillEnabled'] === 'boolean' ? obj['fillEnabled'] : false;
  return {
    username,
    password,
    baseUrl,
    provider: provider as PortalProvider,
    loginMethod,
    fillEnabled,
  };
}

async function readIndexKeys(keychain: IKeychain): Promise<string[]> {
  const raw = await keychain.get(PORTAL_LOGIN_INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    if (!parsed.every((entry) => typeof entry === 'string')) return [];
    return parsed;
  } catch {
    return [];
  }
}

async function writeIndexKeys(keychain: IKeychain, keys: string[]): Promise<void> {
  await keychain.set(PORTAL_LOGIN_INDEX_KEY, JSON.stringify(keys));
}

export function createPortalLoginStore(keychain: IKeychain = deviceKeychain): IPortalLoginStore {
  let listChain: Promise<unknown> = Promise.resolve();

  function enqueueListUpdate<T>(task: () => Promise<T>): Promise<T> {
    const run = listChain.then(task);
    listChain = run.catch(() => undefined);
    return run;
  }

  async function addKeyToIndex(key: string): Promise<void> {
    await enqueueListUpdate(async () => {
      const keys = await readIndexKeys(keychain);
      if (keys.includes(key)) return;
      await writeIndexKeys(keychain, [...keys, key]);
    });
  }

  async function removeKeyFromIndex(key: string): Promise<void> {
    await enqueueListUpdate(async () => {
      const keys = await readIndexKeys(keychain);
      if (!keys.includes(key)) return;
      await writeIndexKeys(
        keychain,
        keys.filter((k) => k !== key)
      );
    });
  }

  return {
    async read(key: string): Promise<IPortalLogin | null> {
      const raw = await keychain.get(key);
      if (!raw) return null;
      return parsePortalLogin(raw);
    },

    async save(key: string, login: IPortalLogin): Promise<void> {
      await addKeyToIndex(key);
      await keychain.set(key, JSON.stringify(login));
    },

    async replacePassword(key: string, password: string): Promise<void> {
      const existing = await keychain.get(key);
      if (!existing) {
        throw new Error('No saved sign-in to update');
      }
      const login = parsePortalLogin(existing);
      if (!login) {
        throw new Error('No saved sign-in to update');
      }
      await addKeyToIndex(key);
      await keychain.set(key, JSON.stringify({ ...login, password }));
    },

    async setFillEnabled(key: string, fillEnabled: boolean): Promise<void> {
      const existing = await keychain.get(key);
      if (!existing) {
        throw new Error('No saved sign-in to update');
      }
      const login = parsePortalLogin(existing);
      if (!login) {
        throw new Error('No saved sign-in to update');
      }
      await addKeyToIndex(key);
      await keychain.set(key, JSON.stringify({ ...login, fillEnabled }));
    },

    async forgetPassword(key: string): Promise<void> {
      const existing = await keychain.get(key);
      if (!existing) return;
      const login = parsePortalLogin(existing);
      if (!login) return;
      await addKeyToIndex(key);
      await keychain.set(key, JSON.stringify({ ...login, password: '' }));
    },

    async remove(key: string): Promise<void> {
      await keychain.remove(key);
      await removeKeyFromIndex(key);
    },

    async removeAll(): Promise<number> {
      return enqueueListUpdate(async () => {
        const keys = await readIndexKeys(keychain);
        if (keys.length === 0) {
          try {
            await keychain.remove(PORTAL_LOGIN_INDEX_KEY);
          } catch {
            // best effort
          }
          return 0;
        }
        const failed: string[] = [];
        let removed = 0;
        for (const key of keys) {
          try {
            await keychain.remove(key);
            removed += 1;
          } catch {
            failed.push(key);
          }
        }
        if (failed.length === 0) {
          try {
            await keychain.remove(PORTAL_LOGIN_INDEX_KEY);
          } catch {
            // best effort
          }
        } else {
          await writeIndexKeys(keychain, failed);
        }
        return removed;
      });
    },
  };
}

export const portalLoginStore = createPortalLoginStore(deviceKeychain);
