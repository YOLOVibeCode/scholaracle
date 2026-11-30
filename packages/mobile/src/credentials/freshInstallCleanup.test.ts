import AsyncStorage from '@react-native-async-storage/async-storage';
import { createInMemoryKeychain } from './inMemoryKeychain';
import {
  clearLeftoverLoginsOnFreshInstall,
  ensureFreshInstallChecked,
  resetEnsureFreshInstallMemoForTests,
  type IFreshInstallDeps,
  type FreshInstallOutcome,
} from './freshInstallCleanup';
import { createPortalLoginStore, type IPortalLogin } from './portalLoginStore';
import { resavePortalCredentialsThisDeviceOnlyOnce } from './resavePortalCredentialsThisDeviceOnlyOnce';
import { connectedSourceStore, type IConnectedSource } from '../sources/ConnectedSourceStore';
import { clearSavedLogin, saveLogin } from './savedLoginStore';
import * as SecureStore from 'expo-secure-store';

const INSTALL_ID = '00000000-0000-4000-8000-000000000099';
const NEW_ID = '00000000-0000-4000-8000-000000000088';

function makeDeps(overrides: Partial<IFreshInstallDeps> = {}): {
  deps: IFreshInstallDeps;
  calls: string[];
} {
  const calls: string[] = [];
  let appId: string | null = null;
  let keychainId: string | null = null;
  const deps: IFreshInstallDeps = {
    getAppInstallId: async () => appId,
    setAppInstallId: async (id) => {
      calls.push(`setApp:${id}`);
      appId = id;
    },
    getKeychainInstallId: async () => keychainId,
    setKeychainInstallId: async (id) => {
      calls.push(`setKeychain:${id}`);
      keychainId = id;
    },
    removeAllPortalLogins: async () => {
      calls.push('removeAllPortalLogins');
      return 0;
    },
    clearSavedLogin: async () => {
      calls.push('clearSavedLogin');
    },
    clearDevSeedFlag: async () => {
      calls.push('clearDevSeedFlag');
    },
    newInstallId: () => NEW_ID,
    ...overrides,
  };
  return { deps, calls };
}

describe('clearLeftoverLoginsOnFreshInstall', () => {
  it('existing-install when both ids match', async () => {
    const { deps, calls } = makeDeps({
      getAppInstallId: async () => INSTALL_ID,
      getKeychainInstallId: async () => INSTALL_ID,
    });
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('existing-install');
    expect(calls).toEqual([]);
  });

  it('syncs keychain when app id present but keychain differs', async () => {
    const { deps, calls } = makeDeps({
      getAppInstallId: async () => INSTALL_ID,
      getKeychainInstallId: async () => 'other',
    });
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('existing-install');
    expect(calls).toEqual([`setKeychain:${INSTALL_ID}`]);
  });

  it('syncs keychain when app id present but keychain missing', async () => {
    const { deps, calls } = makeDeps({
      getAppInstallId: async () => INSTALL_ID,
      getKeychainInstallId: async () => null,
    });
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('existing-install');
    expect(calls).toEqual([`setKeychain:${INSTALL_ID}`]);
  });

  it('first-run when both ids are missing', async () => {
    const { deps, calls } = makeDeps();
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('first-run');
    expect(calls).toEqual([`setApp:${NEW_ID}`, `setKeychain:${NEW_ID}`]);
    expect(calls).not.toContain('removeAllPortalLogins');
  });

  it('clears leftovers only after AsyncStorage id is written', async () => {
    const order: string[] = [];
    const deps = makeDeps({
      getAppInstallId: async () => null,
      getKeychainInstallId: async () => 'leftover-keychain-id',
      setAppInstallId: async (id) => {
        order.push(`setApp:${id}`);
      },
      removeAllPortalLogins: async () => {
        order.push('removeAllPortalLogins');
        return 1;
      },
      clearSavedLogin: async () => {
        order.push('clearSavedLogin');
      },
      clearDevSeedFlag: async () => {
        order.push('clearDevSeedFlag');
      },
      setKeychainInstallId: async (id) => {
        order.push(`setKeychain:${id}`);
      },
    }).deps;
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('cleared-leftovers');
    expect(order[0]).toBe(`setApp:${NEW_ID}`);
    expect(order.indexOf('removeAllPortalLogins')).toBeGreaterThan(0);
    expect(order.indexOf(`setKeychain:${NEW_ID}`)).toBeGreaterThan(
      order.indexOf('clearDevSeedFlag')
    );
  });

  it('skips deletes when writing the AsyncStorage id fails', async () => {
    const { deps, calls } = makeDeps({
      getAppInstallId: async () => null,
      getKeychainInstallId: async () => 'old',
      setAppInstallId: async () => {
        throw new Error('disk full');
      },
    });
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('skipped');
    expect(calls.filter((c) => c.startsWith('removeAll') || c.startsWith('clear'))).toEqual([]);
  });

  it('skips when reading app id fails', async () => {
    const { deps, calls } = makeDeps({
      getAppInstallId: async () => {
        throw new Error('read fail');
      },
    });
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('skipped');
    expect(calls).toEqual([]);
  });

  it('skips when reading the Keychain install id fails', async () => {
    const { deps, calls } = makeDeps({
      getAppInstallId: async () => null,
      getKeychainInstallId: async () => {
        throw new Error('keychain locked');
      },
    });
    await expect(clearLeftoverLoginsOnFreshInstall(deps)).resolves.toBe('skipped');
    expect(calls).toEqual([]);
  });
});

describe('fresh install whole life', () => {
  const CRED_KEY = 'slc_creds_canvas_school.example.com';
  const login: IPortalLogin = {
    username: 'u',
    password: 'mock-password-1',
    baseUrl: 'https://school.example.com',
    provider: 'canvas',
    loginMethod: 'password',
    fillEnabled: false,
  };

  beforeEach(async () => {
    await AsyncStorage.clear();
    resetEnsureFreshInstallMemoForTests();
  });

  async function runCheck(
    keychain: ReturnType<typeof createInMemoryKeychain>
  ): Promise<FreshInstallOutcome> {
    const portalStore = createPortalLoginStore(keychain);
    return clearLeftoverLoginsOnFreshInstall({
      getAppInstallId: () => AsyncStorage.getItem('slc_install_id'),
      setAppInstallId: (id) => AsyncStorage.setItem('slc_install_id', id),
      getKeychainInstallId: () => keychain.get('slc_install_id'),
      setKeychainInstallId: (id) => keychain.set('slc_install_id', id),
      removeAllPortalLogins: () => portalStore.removeAll(),
      clearSavedLogin: () => clearSavedLogin(),
      clearDevSeedFlag: () => keychain.remove('slc_dev_creds_seeded_v1'),
      newInstallId: () => NEW_ID,
    });
  }

  it('survives update, clears on reinstall, then protects new saves', async () => {
    const keychain = createInMemoryKeychain();

    expect(await runCheck(keychain)).toBe('first-run');
    const portalStore = createPortalLoginStore(keychain);
    await portalStore.save(CRED_KEY, login);
    await saveLogin({ email: 'a@b.c', password: 'pw' });
    await keychain.set('slc_dev_creds_seeded_v1', '1');

    expect(await runCheck(keychain)).toBe('existing-install');
    expect(await portalStore.read(CRED_KEY)).toEqual(login);

    expect(await runCheck(keychain)).toBe('existing-install');

    const deleteSpy = jest.spyOn(SecureStore, 'deleteItemAsync');
    deleteSpy.mockClear();
    await AsyncStorage.clear();
    expect(await runCheck(keychain)).toBe('cleared-leftovers');
    expect(await portalStore.read(CRED_KEY)).toBeNull();
    expect(deleteSpy).toHaveBeenCalledWith('slc_saved_login');
    expect(await keychain.get('slc_dev_creds_seeded_v1')).toBeNull();
    deleteSpy.mockRestore();

    expect(await runCheck(keychain)).toBe('existing-install');
    await portalStore.save(CRED_KEY, login);
    expect(await runCheck(keychain)).toBe('existing-install');
    expect(await portalStore.read(CRED_KEY)).toEqual(login);
  });
});

describe('upgrade from build without portal login store', () => {
  const CRED_KEY = 'slc_creds_canvas_school.example.com';
  const login: IPortalLogin = {
    username: 'parent',
    password: 'mock-password-1',
    baseUrl: 'https://school.example.com',
    provider: 'canvas',
    loginMethod: 'password',
    fillEnabled: false,
  };

  function makeSource(): IConnectedSource {
    return {
      provider: 'canvas',
      adapterId: 'com.instructure.canvas',
      baseUrl: 'https://school.example.com',
      sourceId: 'local-canvas-school',
      credentialKey: CRED_KEY,
      studentExternalId: 'stu-1',
      institutionExternalId: 'school.example.com',
      adapterVersion: '0.1.0',
    };
  }

  async function runCheck(
    keychain: ReturnType<typeof createInMemoryKeychain>,
    portalStore: ReturnType<typeof createPortalLoginStore>
  ): Promise<FreshInstallOutcome> {
    return clearLeftoverLoginsOnFreshInstall({
      getAppInstallId: () => AsyncStorage.getItem('slc_install_id'),
      setAppInstallId: (id) => AsyncStorage.setItem('slc_install_id', id),
      getKeychainInstallId: () => keychain.get('slc_install_id'),
      setKeychainInstallId: (id) => keychain.set('slc_install_id', id),
      removeAllPortalLogins: () => portalStore.removeAll(),
      clearSavedLogin: () => clearSavedLogin(),
      clearDevSeedFlag: () => keychain.remove('slc_dev_creds_seeded_v1'),
      newInstallId: () => NEW_ID,
    });
  }

  beforeEach(async () => {
    await AsyncStorage.clear();
    resetEnsureFreshInstallMemoForTests();
  });

  it('first-run keeps a legacy sign-in, migration lists it, reinstall clears it', async () => {
    const keychain = createInMemoryKeychain();
    const portalStore = createPortalLoginStore(keychain);
    await keychain.set(CRED_KEY, JSON.stringify(login));
    expect(await keychain.get('slc_portal_login_index')).toBeNull();
    await connectedSourceStore.upsert(makeSource());

    expect(await runCheck(keychain, portalStore)).toBe('first-run');
    expect(await portalStore.read(CRED_KEY)).toEqual(login);

    await resavePortalCredentialsThisDeviceOnlyOnce(portalStore);
    expect(JSON.parse((await keychain.get('slc_portal_login_index')) ?? '[]')).toEqual([CRED_KEY]);
    expect(await portalStore.read(CRED_KEY)).toEqual(login);

    expect(await runCheck(keychain, portalStore)).toBe('existing-install');

    await AsyncStorage.clear();
    expect(await runCheck(keychain, portalStore)).toBe('cleared-leftovers');
    expect(await portalStore.read(CRED_KEY)).toBeNull();
  });
});

describe('ensureFreshInstallChecked', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    resetEnsureFreshInstallMemoForTests();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('runs the check once for many calls', async () => {
    const setSpy = jest.spyOn(AsyncStorage, 'setItem');
    setSpy.mockClear();
    const [a, b] = await Promise.all([ensureFreshInstallChecked(), ensureFreshInstallChecked()]);
    expect(a).toBe('first-run');
    expect(b).toBe('first-run');
    const installWrites = setSpy.mock.calls.filter(([k]) => k === 'slc_install_id');
    expect(installWrites).toHaveLength(1);
  });

  it('resolves skipped when the check throws', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('boom'));
    await expect(ensureFreshInstallChecked()).resolves.toBe('skipped');
  });
});
