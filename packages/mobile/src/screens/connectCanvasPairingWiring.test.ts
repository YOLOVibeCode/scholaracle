/**
 * Source-level wiring: Canvas pairing stays on Canvas's pages.
 * Safari gets the student Settings URL; the in-app browser gets /login/canvas.
 * Scholarmancy never has a pairing-code field.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const MOBILE = path.join(__dirname, '..', '..');
const CONNECT = fs.readFileSync(
  path.join(MOBILE, 'src', 'screens', 'ConnectSourceScreen.tsx'),
  'utf8'
);

describe('Connect Canvas pairing walkthrough', () => {
  it('opens student Settings in Safari and parent sign-up in the in-app browser', () => {
    expect(CONNECT).toContain('canvasObserverPairingSettingsUrl');
    expect(CONNECT).toContain('Linking.openURL');
    expect(CONNECT).toContain('testID="button-canvas-pairing-safari"');
    expect(CONNECT).toContain('testID="button-canvas-pairing-have-code"');
    expect(CONNECT).toContain('canvasPasswordLoginUrl');
    expect(CONNECT).toMatch(/WebView/);
  });

  it('has no pairing-code field and does not save a pairing code in Keychain', () => {
    expect(CONNECT).not.toMatch(
      /pairingCode|pairing_code|input-connect-pairing|testID="input-connect-pairing"/
    );
    expect(CONNECT).toContain("credentialMode === 'pairing'");
    expect(CONNECT).toContain("setCredentialMode('password')");
  });
});
