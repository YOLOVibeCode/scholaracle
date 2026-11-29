/**
 * One-shot migration: re-write each existing portal credential through
 * portalLoginStore so it gets THIS_DEVICE_ONLY accessibility and its key is
 * added to the store's Keychain index. The flag key is slc_portal_logins_listed_v1
 * (replacing slc_portal_cred_this_device_only_v1) so the migration runs once
 * more on every install that already ran the old pass.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { connectedSourceStore } from '../sources/ConnectedSourceStore';
import { portalLoginStore, type IPortalLoginStore } from './portalLoginStore';

const MIGRATION_FLAG_KEY = 'slc_portal_logins_listed_v1';

export async function resavePortalCredentialsThisDeviceOnlyOnce(
  store: IPortalLoginStore = portalLoginStore
): Promise<void> {
  const done = await AsyncStorage.getItem(MIGRATION_FLAG_KEY);
  if (done === '1') return;

  const sources = await connectedSourceStore.list();
  for (const source of sources) {
    const login = await store.read(source.credentialKey);
    if (login != null) await store.save(source.credentialKey, login);
  }

  await AsyncStorage.setItem(MIGRATION_FLAG_KEY, '1');
}
