/**
 * One-shot migration: re-write existing portal credentials with THIS_DEVICE_ONLY
 * Keychain accessibility so older installs inherit backup exclusions.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { connectedSourceStore } from '../sources/ConnectedSourceStore';
import { portalLoginStore } from './portalLoginStore';

const MIGRATION_FLAG_KEY = 'slc_portal_logins_listed_v1';

export async function resavePortalCredentialsThisDeviceOnlyOnce(): Promise<void> {
  const done = await AsyncStorage.getItem(MIGRATION_FLAG_KEY);
  if (done === '1') return;

  const sources = await connectedSourceStore.list();
  for (const source of sources) {
    const login = await portalLoginStore.read(source.credentialKey);
    if (login != null) await portalLoginStore.save(source.credentialKey, login);
  }

  await AsyncStorage.setItem(MIGRATION_FLAG_KEY, '1');
}
