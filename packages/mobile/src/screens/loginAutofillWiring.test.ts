/**
 * Source-level guard: iOS/1Password can paint LoginScreen's fields while React
 * state stays empty. Sign In must not submit the controlled `value=""` strings.
 * There is no RN render harness — same pattern as dashboardHeaderWiring.test.ts.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

const LOGIN = fs.readFileSync(path.join(__dirname, 'LoginScreen.tsx'), 'utf8');

describe('LoginScreen AutoFill wiring', () => {
  it('does not drive email or password with a controlled value prop', () => {
    expect(LOGIN).not.toMatch(/value=\{email\}/);
    expect(LOGIN).not.toMatch(/value=\{password\}/);
  });

  it('mounts the fields uncontrolled after saved-login prefill', () => {
    expect(LOGIN).toMatch(/defaultValue=\{email\}/);
    expect(LOGIN).toMatch(/defaultValue=\{password\}/);
    expect(LOGIN).toMatch(/prefillReady/);
  });

  it('writes every native change into the buffer Sign In reads', () => {
    expect(LOGIN).toMatch(/onChange=\{emailChangeHandlers\.onChange\}/);
    expect(LOGIN).toMatch(/onChangeText=\{emailChangeHandlers\.onChangeText\}/);
    expect(LOGIN).toMatch(/onEndEditing=\{emailChangeHandlers\.onEndEditing\}/);
    expect(LOGIN).toMatch(/onChange=\{passwordChangeHandlers\.onChange\}/);
    expect(LOGIN).toMatch(/onChangeText=\{passwordChangeHandlers\.onChangeText\}/);
    expect(LOGIN).toMatch(/onEndEditing=\{passwordChangeHandlers\.onEndEditing\}/);
    expect(LOGIN).toMatch(/currentValues\.current/);
  });

  it('submits resolveLoginFields of typed + native text, not useState snapshots', () => {
    expect(LOGIN).toMatch(/resolveLoginFields\(/);
    expect(LOGIN).toMatch(/await login\(trimmedEmail, passwordValue\)/);
    expect(LOGIN).not.toMatch(/await login\(trimmedEmail, password\);/);
    expect(LOGIN).toMatch(/emailRef\.current\?\.blur\(\)/);
    expect(LOGIN).toMatch(/passwordRef\.current\?\.blur\(\)/);
  });
});
