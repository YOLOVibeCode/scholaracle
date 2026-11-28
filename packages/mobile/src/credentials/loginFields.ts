/**
 * Login field helpers — iOS Password AutoFill / 1Password can paint the native
 * UITextField without React state catching up. Submit must prefer the native
 * text when it is present, and every native change event must write the same
 * buffer Sign In reads.
 */

export interface ILoginFieldPair {
  readonly email: string;
  readonly password: string;
}

/**
 * Native AutoFill wins over empty React state. Typed state wins when the
 * native field has not reported text yet. Email is trimmed; password is not.
 */
export function resolveLoginFields(
  typed: ILoginFieldPair,
  native: ILoginFieldPair
): ILoginFieldPair {
  return {
    email: (native.email !== '' ? native.email : typed.email).trim(),
    password: native.password !== '' ? native.password : typed.password,
  };
}

/** Pull `nativeEvent.text` off onChange / onEndEditing without assuming RN types. */
export function fieldTextFromChange(event: { nativeEvent: { text?: unknown } }): string {
  return typeof event.nativeEvent.text === 'string' ? event.nativeEvent.text : '';
}

/**
 * RN's host instance sometimes keeps the last native string even when
 * onChangeText did not update React state. Missing or non-string → empty.
 */
export function nativeTextOf(ref: { current: unknown }): string {
  if (ref.current === null || typeof ref.current !== 'object') return '';
  const text = (ref.current as { _lastNativeText?: unknown })._lastNativeText;
  return typeof text === 'string' ? text : '';
}
