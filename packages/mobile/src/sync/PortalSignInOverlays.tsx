import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import type { IGoogleSignInGuidance } from './googleSignInGuidance';

interface IPasswordPromptProps {
  readonly visible: boolean;
  readonly title: string;
  readonly message: string;
  readonly submitLabel?: string;
  onSubmit(password: string): void;
  onCancel(): void;
}

export function PortalPasswordPrompt({
  visible,
  title,
  message,
  submitLabel = 'Save',
  onSubmit,
  onCancel,
}: IPasswordPromptProps): React.ReactElement {
  const [value, setValue] = useState('');

  React.useEffect(() => {
    if (!visible) setValue('');
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message}>{message}</Text>
          <TextInput
            style={styles.input}
            value={value}
            onChangeText={setValue}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            testID="input-portal-new-password"
          />
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={(): void => onSubmit(value)}
            testID="button-portal-new-password-save"
          >
            <Text style={styles.primaryBtnText}>{submitLabel}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onCancel} testID="button-portal-new-password-cancel">
            <Text style={styles.link}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface IGooglePanelProps {
  readonly guidance: IGoogleSignInGuidance | null;
  onDismiss(): void;
  onOpenPortal?(url: string): void;
}

export function GoogleSignInPanel({
  guidance,
  onDismiss,
  onOpenPortal,
}: IGooglePanelProps): React.ReactElement | null {
  if (!guidance) return null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <View style={styles.card} testID="panel-google-sign-in-stop">
          <Text style={styles.title}>{guidance.title}</Text>
          <Text style={styles.message}>{guidance.body}</Text>
          {guidance.openPortalUrl && onOpenPortal ? (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={(): void => onOpenPortal(guidance.openPortalUrl!)}
              testID="button-open-canvas-sign-in"
            >
              <Text style={styles.primaryBtnText}>Open Canvas</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.primaryBtn} onPress={onDismiss}>
            <Text style={styles.primaryBtnText}>Show sign-in page</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
  },
  title: { fontSize: 18, fontWeight: '700', color: '#1a1a2e', marginBottom: 8 },
  message: { fontSize: 15, color: '#495057', marginBottom: 16 },
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: '#dee2e6',
    borderRadius: 10,
    paddingHorizontal: 12,
    marginBottom: 12,
    fontSize: 16,
  },
  primaryBtn: {
    backgroundColor: '#4361ee',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  primaryBtnText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  link: { color: '#4361ee', textAlign: 'center', paddingVertical: 8 },
});
