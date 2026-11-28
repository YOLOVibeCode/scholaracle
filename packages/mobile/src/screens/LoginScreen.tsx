/**
 * LoginScreen — email + password form, wires to AuthContext.
 *
 * Hard-won invariants (each reverses a shipped bug):
 * - The screen must stay MOUNTED during login (spinner renders in-button);
 *   auth errors come from context (single channel) and render below the
 *   button, where the keyboard cannot clip them.
 * - Saved-credential prefill only fills fields that are empty AND untouched;
 *   it must never overwrite what the user is typing.
 * - A 401 invalidates the saved password — otherwise the form silently
 *   resubmits a dead credential forever.
 * - Email and password are uncontrolled. A controlled `value=""` fights iOS
 *   Password AutoFill / 1Password: the native field shows the fill, React
 *   state stays empty, and Sign In posts Missing required fields.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
} from 'react-native';
import { View } from 'react-native';
import { useAuth } from '../auth/AuthContext';
import { NativeOAuthButtons } from '../auth/NativeOAuthButtons';
import {
  loadSavedLogin,
  saveLogin,
  clearSavedPassword,
  resolvePrefill,
} from '../credentials/savedLoginStore';
import { fieldTextFromChange, nativeTextOf, resolveLoginFields } from '../credentials/loginFields';
import { ApiError } from '../api/ApiError';
import { forgotPasswordUrl } from '../auth/forgotPasswordUrl';

export interface ILoginScreenProps {
  /** Parent first-run only. Students are parent-provisioned and stay on this form. */
  onCreateAccount?(): void;
}

export function LoginScreen({ onCreateAccount }: ILoginScreenProps = {}): React.ReactElement {
  const { login, isAuthenticating, error } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [prefillReady, setPrefillReady] = useState(false);
  const userEdited = useRef({ email: false, password: false });
  const currentValues = useRef({ email: '', password: '' });
  const isSubmitting = useRef(false);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  useEffect(() => {
    let cancelled = false;
    void loadSavedLogin()
      .then((saved) => {
        if (cancelled) return;
        const fill = resolvePrefill(saved, currentValues.current, userEdited.current);
        if (fill.email !== undefined) {
          currentValues.current.email = fill.email;
          setEmail(fill.email);
        }
        if (fill.password !== undefined) {
          currentValues.current.password = fill.password;
          setPassword(fill.password);
        }
      })
      .catch(() => {
        // Keychain unavailable — start with an empty form.
      })
      .finally(() => {
        if (!cancelled) setPrefillReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleEmailChange = useCallback((value: string): void => {
    userEdited.current.email = true;
    currentValues.current.email = value;
    setEmail(value);
  }, []);

  const handlePasswordChange = useCallback((value: string): void => {
    userEdited.current.password = true;
    currentValues.current.password = value;
    setPassword(value);
  }, []);

  const emailChangeHandlers = useMemo(
    () => ({
      onChangeText: handleEmailChange,
      onChange: (event: { nativeEvent: { text?: unknown } }): void => {
        handleEmailChange(fieldTextFromChange(event));
      },
      onEndEditing: (event: { nativeEvent: { text?: unknown } }): void => {
        handleEmailChange(fieldTextFromChange(event));
      },
    }),
    [handleEmailChange]
  );

  const passwordChangeHandlers = useMemo(
    () => ({
      onChangeText: handlePasswordChange,
      onChange: (event: { nativeEvent: { text?: unknown } }): void => {
        handlePasswordChange(fieldTextFromChange(event));
      },
      onEndEditing: (event: { nativeEvent: { text?: unknown } }): void => {
        handlePasswordChange(fieldTextFromChange(event));
      },
    }),
    [handlePasswordChange]
  );

  const handleLogin = async (): Promise<void> => {
    if (isSubmitting.current || isAuthenticating) return;
    isSubmitting.current = true;
    emailRef.current?.blur();
    passwordRef.current?.blur();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
    const { email: trimmedEmail, password: passwordValue } = resolveLoginFields(
      currentValues.current,
      {
        email: nativeTextOf(emailRef),
        password: nativeTextOf(passwordRef),
      }
    );
    try {
      await login(trimmedEmail, passwordValue);
      await saveLogin({ email: trimmedEmail, password: passwordValue }).catch(() => undefined);
    } catch (err: unknown) {
      // Context owns the error display. A 401 means the stored password is
      // dead — invalidate it so the next mount doesn't resubmit it.
      if (err instanceof ApiError && err.status === 401) {
        void clearSavedPassword(trimmedEmail);
      }
    } finally {
      isSubmitting.current = false;
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.body}>
        <Image
          source={require('../../assets/icon.png')}
          style={styles.logo}
          resizeMode="contain"
          accessibilityLabel="Scholarmancy logo"
        />
        <Text style={styles.title}>Scholarmancy</Text>
        <Text style={styles.subtitle}>Sign in to your account</Text>

        {prefillReady ? (
          <TextInput
            ref={emailRef}
            style={styles.input}
            placeholder="Email"
            placeholderTextColor="#999"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            autoComplete="username"
            importantForAutofill="yes"
            returnKeyType="next"
            defaultValue={email}
            onChange={emailChangeHandlers.onChange}
            onChangeText={emailChangeHandlers.onChangeText}
            onEndEditing={emailChangeHandlers.onEndEditing}
            testID="input-email"
          />
        ) : (
          <View style={styles.input} />
        )}
        <View style={styles.passwordRow}>
          {prefillReady ? (
            <TextInput
              ref={passwordRef}
              style={styles.passwordInput}
              placeholder="Password"
              placeholderTextColor="#999"
              secureTextEntry={!showPassword}
              textContentType="password"
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="current-password"
              importantForAutofill="yes"
              returnKeyType="done"
              defaultValue={password}
              onChange={passwordChangeHandlers.onChange}
              onChangeText={passwordChangeHandlers.onChangeText}
              onEndEditing={passwordChangeHandlers.onEndEditing}
              onSubmitEditing={handleLogin}
              testID="input-password"
            />
          ) : (
            <View style={styles.passwordInput} />
          )}
          <TouchableOpacity
            style={styles.eyeButton}
            onPress={() => setShowPassword((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
          >
            <Text style={styles.eyeIcon}>{showPassword ? 'Hide' : 'Show'}</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[styles.button, isAuthenticating && styles.buttonDisabled]}
          onPress={handleLogin}
          disabled={isAuthenticating}
          testID="button-login"
        >
          {isAuthenticating ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Sign In</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => void Linking.openURL(forgotPasswordUrl(email))}
          accessibilityRole="link"
          testID="link-forgot-password"
        >
          <Text style={styles.forgotLink}>Forgot password?</Text>
        </TouchableOpacity>

        {error && (
          <Text style={styles.error} testID="text-login-error">
            {error}
          </Text>
        )}

        {onCreateAccount !== undefined && (
          <>
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or</Text>
              <View style={styles.dividerLine} />
            </View>
            <NativeOAuthButtons
              disabled={isAuthenticating}
              onError={(msg) => {
                /* errors surface through AuthContext; relay unexpected ones inline */
                void msg;
              }}
            />
            <TouchableOpacity onPress={onCreateAccount} testID="link-create-parent-account">
              <Text style={styles.createLink}>Create a parent account</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  body: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  logo: {
    width: 96,
    height: 96,
    alignSelf: 'center',
    marginBottom: 16,
    borderRadius: 22,
  },
  title: {
    fontSize: 32,
    fontWeight: '700',
    color: '#1a1a2e',
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    color: '#6c757d',
    marginBottom: 32,
    textAlign: 'center',
  },
  input: {
    height: 52,
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dee2e6',
    paddingHorizontal: 16,
    fontSize: 16,
    marginBottom: 16,
    color: '#212529',
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dee2e6',
    marginBottom: 16,
  },
  passwordInput: {
    flex: 1,
    height: '100%',
    paddingHorizontal: 16,
    fontSize: 16,
    color: '#212529',
  },
  eyeButton: {
    paddingHorizontal: 14,
    height: '100%',
    justifyContent: 'center',
  },
  eyeIcon: {
    fontSize: 15,
    fontWeight: '600',
    color: '#4361ee',
  },
  button: {
    height: 52,
    backgroundColor: '#4361ee',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '600',
  },
  error: {
    color: '#dc3545',
    marginTop: 16,
    textAlign: 'center',
  },
  forgotLink: {
    color: '#4361ee',
    fontWeight: '600',
    marginTop: 16,
    textAlign: 'center',
    fontSize: 15,
  },
  createLink: {
    color: '#4361ee',
    fontWeight: '600',
    marginTop: 24,
    textAlign: 'center',
    fontSize: 16,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#dee2e6',
  },
  dividerText: {
    marginHorizontal: 12,
    fontSize: 13,
    color: '#6c757d',
  },
});
