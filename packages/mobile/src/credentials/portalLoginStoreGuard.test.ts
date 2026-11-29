import fs from 'fs';
import path from 'path';

const MOBILE_PKG = path.join(__dirname, '..', '..');

const SECURE_STORE_IMPORT =
  /(?:from\s+['"]expo-secure-store['"]|require\s*\(\s*['"]expo-secure-store['"]\s*\))/;

const ALLOWED_SECURE_STORE_IMPORTS = [
  'api/client.ts',
  'auth/signOut.ts',
  'credentials/devCredentialSeed.ts',
  'credentials/portalLoginStore.ts',
  'credentials/savedLoginStore.ts',
  'device/deviceId.ts',
  'diag/gate.ts',
].sort();

const CREDENTIAL_KEYCHAIN_PATTERN = /SecureStore\.\w+\([^)]*[cC]redentialKey/;
const PORTAL_INDEX_PATTERN = /slc_portal_login_index/;
const SAVE_CREDENTIAL_IMPORT =
  /(?:from\s+['"]\.\.?\/[^'"]*saveCredential['"]|import\s+['"]\.\.?\/[^'"]*saveCredential['"])/;
// Emptying AsyncStorage makes the next launch look like a fresh install and deletes saved sign-ins.
const ASYNC_STORAGE_CLEAR_PATTERN = /AsyncStorage\.clear\s*\(/;

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function isScannedSource(file: string): boolean {
  const base = path.basename(file);
  if (base.endsWith('.test.ts') || base.endsWith('.test.tsx')) return false;
  if (base.endsWith('.generated.ts')) return false;
  return file.endsWith('.ts') || file.endsWith('.tsx');
}

describe('portalLoginStore guard', () => {
  const srcRoot = path.join(MOBILE_PKG, 'src');
  const appPath = path.join(MOBILE_PKG, 'App.tsx');
  const files = [...listSourceFiles(srcRoot).filter(isScannedSource), appPath];

  it('limits expo-secure-store imports to the allow-list', () => {
    const importers: string[] = [];
    for (const file of files) {
      const rel = file.startsWith(srcRoot) ? path.relative(srcRoot, file) : path.basename(file);
      const src = fs.readFileSync(file, 'utf8');
      if (SECURE_STORE_IMPORT.test(src)) importers.push(rel);
    }
    expect(importers.sort()).toEqual(ALLOWED_SECURE_STORE_IMPORTS);
  });

  it('blocks credential keys from reaching SecureStore outside the store', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = file.startsWith(srcRoot) ? path.relative(srcRoot, file) : path.basename(file);
      if (rel === path.join('credentials', 'portalLoginStore.ts')) continue;
      const src = fs.readFileSync(file, 'utf8');
      if (CREDENTIAL_KEYCHAIN_PATTERN.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the portal login index key inside the store', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = file.startsWith(srcRoot) ? path.relative(srcRoot, file) : path.basename(file);
      if (rel === path.join('credentials', 'portalLoginStore.ts')) continue;
      const src = fs.readFileSync(file, 'utf8');
      if (PORTAL_INDEX_PATTERN.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('does not call AsyncStorage.clear in production code', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = file.startsWith(srcRoot) ? path.relative(srcRoot, file) : path.basename(file);
      const src = fs.readFileSync(file, 'utf8');
      if (ASYNC_STORAGE_CLEAR_PATTERN.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('does not import the removed saveCredential helper', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = file.startsWith(srcRoot) ? path.relative(srcRoot, file) : path.basename(file);
      const src = fs.readFileSync(file, 'utf8');
      if (SAVE_CREDENTIAL_IMPORT.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});
