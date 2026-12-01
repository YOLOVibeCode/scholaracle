import * as SecureStore from 'expo-secure-store';
import { createInMemoryKeychain } from './inMemoryKeychain';
import {
  createPortalLoginStore,
  deviceKeychain,
  type IPortalLogin,
  type PortalProvider,
} from './portalLoginStore';

const sampleLogin = (overrides: Partial<IPortalLogin> = {}): IPortalLogin => ({
  username: 'parent',
  password: 'mock-password-1',
  baseUrl: 'https://school.example.com',
  provider: 'canvas',
  loginMethod: 'password',
  fillEnabled: false,
  ...overrides,
});

const CRED_KEY = 'slc_creds_canvas_school.example.com';

describe('portalLoginStore', () => {
  describe('read', () => {
    it('returns null when the item is missing', async () => {
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toBeNull();
    });

    it('returns a valid login', async () => {
      const keychain = createInMemoryKeychain({
        [CRED_KEY]: JSON.stringify(sampleLogin()),
      });
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toEqual(sampleLogin());
    });

    it('returns null when the value is not JSON', async () => {
      const keychain = createInMemoryKeychain({ [CRED_KEY]: 'not-json{' });
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toBeNull();
    });

    it('returns null when baseUrl is missing or empty', async () => {
      const keychain = createInMemoryKeychain({
        [CRED_KEY]: JSON.stringify({ provider: 'canvas', username: 'u' }),
      });
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toBeNull();
    });

    it('returns null for an unknown provider', async () => {
      const keychain = createInMemoryKeychain({
        [CRED_KEY]: JSON.stringify({
          ...sampleLogin(),
          provider: 'blackboard',
        }),
      });
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toBeNull();
    });

    it('defaults missing username, password, loginMethod and fillEnabled', async () => {
      const keychain = createInMemoryKeychain({
        [CRED_KEY]: JSON.stringify({
          baseUrl: 'https://school.example.com',
          provider: 'canvas',
        }),
      });
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toEqual({
        username: '',
        password: '',
        baseUrl: 'https://school.example.com',
        provider: 'canvas',
        loginMethod: 'password',
        fillEnabled: false,
      });
    });

    it('maps legacy google_sso loginMethod to other', async () => {
      const keychain = createInMemoryKeychain({
        [CRED_KEY]: JSON.stringify({
          ...sampleLogin(),
          loginMethod: 'google_sso',
        }),
      });
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toEqual(
        sampleLogin({ loginMethod: 'other', password: 'mock-password-1' })
      );
    });

    it('keeps a Canvas access token loginMethod', async () => {
      const keychain = createInMemoryKeychain({
        [CRED_KEY]: JSON.stringify(sampleLogin({ loginMethod: 'token', password: 'mock-token-1' })),
      });
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).resolves.toEqual(
        sampleLogin({ loginMethod: 'token', password: 'mock-token-1' })
      );
    });

    it('rejects when the Keychain read fails', async () => {
      const keychain = createInMemoryKeychain();
      jest.spyOn(keychain, 'get').mockRejectedValue(new Error('locked'));
      const store = createPortalLoginStore(keychain);
      await expect(store.read(CRED_KEY)).rejects.toThrow('locked');
    });
  });

  describe('save', () => {
    it('round-trips the item through read', async () => {
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      await store.save(CRED_KEY, sampleLogin());
      await expect(store.read(CRED_KEY)).resolves.toEqual(sampleLogin());
    });

    it('lists the key once however many times it is saved', async () => {
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      await store.save(CRED_KEY, sampleLogin());
      await store.save(CRED_KEY, sampleLogin({ password: 'mock-password-2' }));
      const indexRaw = await keychain.get('slc_portal_login_index');
      expect(JSON.parse(indexRaw ?? '[]')).toEqual([CRED_KEY]);
    });

    it('treats a broken list item as empty', async () => {
      const keychain = createInMemoryKeychain({ slc_portal_login_index: 'not-json' });
      const store = createPortalLoginStore(keychain);
      await store.save(CRED_KEY, sampleLogin());
      const indexRaw = await keychain.get('slc_portal_login_index');
      expect(JSON.parse(indexRaw ?? '[]')).toEqual([CRED_KEY]);
    });

    it('deviceKeychain set uses WHEN_UNLOCKED_THIS_DEVICE_ONLY', async () => {
      const store = createPortalLoginStore(deviceKeychain);
      await store.save(CRED_KEY, sampleLogin());
      expect(SecureStore.setItemAsync).toHaveBeenCalledWith(CRED_KEY, expect.any(String), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    });
  });

  describe('setFillEnabled', () => {
    it('changes only fillEnabled', async () => {
      const store = createPortalLoginStore(createInMemoryKeychain());
      await store.save(CRED_KEY, sampleLogin({ fillEnabled: false }));
      await store.setFillEnabled(CRED_KEY, true);
      await expect(store.read(CRED_KEY)).resolves.toEqual(sampleLogin({ fillEnabled: true }));
    });
  });

  describe('replacePassword', () => {
    it('changes only the password', async () => {
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      await store.save(CRED_KEY, sampleLogin());
      await store.replacePassword(CRED_KEY, 'mock-password-2');
      await expect(store.read(CRED_KEY)).resolves.toEqual(
        sampleLogin({ password: 'mock-password-2' })
      );
    });

    it('rejects when nothing is saved', async () => {
      const store = createPortalLoginStore(createInMemoryKeychain());
      await expect(store.replacePassword(CRED_KEY, 'x')).rejects.toThrow(
        'No saved sign-in to update'
      );
    });
  });

  describe('forgetPassword', () => {
    it('blanks only the password', async () => {
      const store = createPortalLoginStore(createInMemoryKeychain());
      await store.save(CRED_KEY, sampleLogin());
      await store.forgetPassword(CRED_KEY);
      await expect(store.read(CRED_KEY)).resolves.toEqual(sampleLogin({ password: '' }));
    });

    it('does nothing when nothing is saved', async () => {
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      await store.forgetPassword(CRED_KEY);
      expect(keychain.keys()).toEqual([]);
    });
  });

  describe('remove', () => {
    it('deletes the item and its list entry and leaves the others', async () => {
      const other = 'slc_creds_skyward_x';
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      await store.save(CRED_KEY, sampleLogin());
      await store.save(other, sampleLogin({ provider: 'skyward' as PortalProvider }));
      await store.remove(CRED_KEY);
      expect(await keychain.get(CRED_KEY)).toBeNull();
      const indexRaw = await keychain.get('slc_portal_login_index');
      expect(JSON.parse(indexRaw ?? '[]')).toEqual([other]);
    });
  });

  describe('removeAll', () => {
    it('deletes every listed item and the list and returns the count', async () => {
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      await store.save(CRED_KEY, sampleLogin());
      await store.save('slc_creds_skyward_y', sampleLogin({ provider: 'skyward' }));
      const count = await store.removeAll();
      expect(count).toBe(2);
      expect(keychain.keys()).toEqual([]);
    });

    it('keeps a failed delete on the list and clears it on a later removeAll', async () => {
      const other = 'slc_creds_aeries_a';
      const innerMap = new Map<string, string>(
        Object.entries({
          slc_portal_login_index: JSON.stringify([CRED_KEY, other]),
          [CRED_KEY]: JSON.stringify(sampleLogin()),
          [other]: JSON.stringify(sampleLogin({ provider: 'aeries' })),
        })
      );
      let credRemovable = false;
      const keychain = {
        get: async (k: string) => innerMap.get(k) ?? null,
        set: async (k: string, v: string) => {
          innerMap.set(k, v);
        },
        remove: async (k: string) => {
          if (k === CRED_KEY && !credRemovable) throw new Error('nope');
          innerMap.delete(k);
        },
        keys: () => [...innerMap.keys()],
      };
      const store = createPortalLoginStore(keychain);
      expect(await store.removeAll()).toBe(1);
      expect(JSON.parse(innerMap.get('slc_portal_login_index') ?? '[]')).toEqual([CRED_KEY]);
      expect(innerMap.has(CRED_KEY)).toBe(true);

      credRemovable = true;
      expect(await store.removeAll()).toBe(1);
      expect(innerMap.has(CRED_KEY)).toBe(false);
      expect(innerMap.has('slc_portal_login_index')).toBe(false);
    });
  });

  describe('concurrent saves', () => {
    it('lists both keys when two saves start together', async () => {
      const keychain = createInMemoryKeychain();
      const store = createPortalLoginStore(keychain);
      const other = 'slc_creds_skyward_concurrent';
      await Promise.all([
        store.save(CRED_KEY, sampleLogin()),
        store.save(other, sampleLogin({ provider: 'skyward' })),
      ]);
      const indexRaw = await keychain.get('slc_portal_login_index');
      const listed = JSON.parse(indexRaw ?? '[]') as string[];
      expect(listed.sort()).toEqual([CRED_KEY, other].sort());
    });
  });
});
