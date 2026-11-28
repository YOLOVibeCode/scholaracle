import { fieldTextFromChange, nativeTextOf, resolveLoginFields } from './loginFields';

describe('resolveLoginFields', () => {
  it('prefers native AutoFill over empty React state', () => {
    expect(
      resolveLoginFields(
        { email: '', password: '' },
        { email: 'parent@example.com', password: 'native-secret' }
      )
    ).toEqual({ email: 'parent@example.com', password: 'native-secret' });
  });

  it('keeps typed values when native has not reported text', () => {
    expect(
      resolveLoginFields(
        { email: 'typed@example.com', password: 'typed-secret' },
        { email: '', password: '' }
      )
    ).toEqual({ email: 'typed@example.com', password: 'typed-secret' });
  });

  it('trims email from either source and leaves the password untouched', () => {
    expect(
      resolveLoginFields(
        { email: ' typed@example.com ', password: ' spaces ' },
        { email: '', password: '' }
      )
    ).toEqual({ email: 'typed@example.com', password: ' spaces ' });
    expect(
      resolveLoginFields(
        { email: '', password: '' },
        { email: ' native@example.com ', password: ' native-spaces ' }
      )
    ).toEqual({ email: 'native@example.com', password: ' native-spaces ' });
  });
});

describe('fieldTextFromChange', () => {
  it('reads nativeEvent.text when it is a string', () => {
    expect(fieldTextFromChange({ nativeEvent: { text: 'filled' } })).toBe('filled');
  });

  it('returns empty when nativeEvent.text is missing or the wrong type', () => {
    expect(fieldTextFromChange({ nativeEvent: {} })).toBe('');
    expect(fieldTextFromChange({ nativeEvent: { text: 1 } })).toBe('');
  });
});

describe('nativeTextOf', () => {
  it('reads _lastNativeText from a host ref when it is a string', () => {
    expect(nativeTextOf({ current: { _lastNativeText: 'from-native' } })).toBe('from-native');
  });

  it('returns empty when the ref has no native string', () => {
    expect(nativeTextOf({ current: null })).toBe('');
    expect(nativeTextOf({ current: {} })).toBe('');
    expect(nativeTextOf({ current: { _lastNativeText: 1 } })).toBe('');
  });
});
