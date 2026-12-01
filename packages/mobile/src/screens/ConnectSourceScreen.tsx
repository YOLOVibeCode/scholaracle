/**
 * ConnectSourceScreen
 *
 * Guides the user through connecting a school portal:
 *   1. Select provider (Canvas, Skyward, Aeries)
 *   2. Enter portal URL
 *   3. Enter credentials — stored in Keychain ONLY, never sent to server
 *
 * The connector token is minted from the server and stored separately in SecureStore.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  Switch,
  Linking,
  Modal,
} from 'react-native';
import { WebView } from 'react-native-webview';
import {
  ADAPTER_IDS,
  buildCredentialKey,
  connectedSourceStore,
  sourceIdForStudent,
} from '../sources/ConnectedSourceStore';
import { portalLoginStore, type IPortalLogin } from '../credentials/portalLoginStore';
import { appDeviceUnlock } from '../credentials/appDeviceUnlock';
import { apiClient, type IStudentListItem } from '../api/client';
import { registerHouseholdBinding } from '../sources/registerHouseholdBinding';
import { extractHostname } from '../utils/urlNormalize';
import type { ISourceInvitePayload } from '@scholaracle/contracts';
import { connectSourceInitialState } from '../install/connectSourceInitialState';
import {
  canvasObserverPairingSettingsUrl,
  canvasPairingHaveCodeHint,
  canvasPairingSafariHint,
  canvasParentAccountHint,
  canvasPasswordLoginUrl,
} from '@scholaracle/scraper-core';

type Provider = 'canvas' | 'skyward' | 'aeries' | 'parent-square';

interface IProviderInfo {
  readonly id: Provider;
  readonly name: string;
  readonly urlPlaceholder: string;
  readonly loginMethod: 'direct' | 'google_sso';
}

const PROVIDERS: IProviderInfo[] = [
  {
    id: 'canvas',
    name: 'Canvas LMS',
    urlPlaceholder: 'https://yourschool.instructure.com',
    loginMethod: 'direct',
  },
  {
    id: 'skyward',
    name: 'Skyward Family Access',
    urlPlaceholder: 'https://yourdistrict.skyward.com',
    loginMethod: 'direct',
  },
  {
    id: 'aeries',
    name: 'Aeries Parent Portal',
    urlPlaceholder: 'https://yourschool.aeries.net',
    loginMethod: 'direct',
  },
  {
    id: 'parent-square',
    name: 'ParentSquare',
    urlPlaceholder: 'https://www.parentsquare.com',
    loginMethod: 'direct',
  },
];

interface IConnectSourceScreenProps {
  readonly studentExternalId?: string;
  readonly studentId?: string;
  readonly invite?: ISourceInvitePayload;
  onConnected(): void;
  onCancel(): void;
}

export function ConnectSourceScreen({
  studentExternalId,
  studentId,
  invite,
  onConnected,
  onCancel,
}: IConnectSourceScreenProps): React.ReactElement {
  const initial = connectSourceInitialState(invite);
  const [step, setStep] = useState<'provider' | 'url' | 'child' | 'credentials'>(initial.step);
  const [householdStudents, setHouseholdStudents] = useState<readonly IStudentListItem[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<IStudentListItem | null>(null);
  const [resolvedStudentId, setResolvedStudentId] = useState<string | undefined>(
    invite?.studentId ?? studentId
  );
  const [resolvedExternalId, setResolvedExternalId] = useState<string | undefined>(
    invite?.studentExternalId ?? studentExternalId
  );
  const [selectedProvider, setSelectedProvider] = useState<IProviderInfo | null>(
    () => PROVIDERS.find((p) => p.id === initial.provider) ?? null
  );
  const [portalUrl, setPortalUrl] = useState(initial.portalUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [credentialMode, setCredentialMode] = useState<
    'choose' | 'password' | 'other' | 'token' | 'pairing'
  >('choose');
  const [showParentSignup, setShowParentSignup] = useState(false);
  const [fillEnabled, setFillEnabled] = useState(false);
  const [deviceCanUnlock, setDeviceCanUnlock] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (step !== 'credentials') return;
    void appDeviceUnlock()
      .canUnlock()
      .then(setDeviceCanUnlock)
      .catch(() => setDeviceCanUnlock(false));
  }, [step]);

  const handleSelectProvider = (provider: IProviderInfo): void => {
    setSelectedProvider(provider);
    setPortalUrl(provider.urlPlaceholder);
    setUrlError(null);
    setStep('url');
  };

  const needsChildStep = !resolvedStudentId;

  const loadStudents = useCallback(async (): Promise<void> => {
    try {
      const list = await apiClient.getStudents();
      setHouseholdStudents(list);
    } catch {
      setHouseholdStudents([]);
    }
  }, []);

  useEffect(() => {
    if (step === 'child') {
      void loadStudents();
    }
  }, [step, loadStudents]);

  const handleUrlNext = (): void => {
    const trimmed = portalUrl.trim();
    // Pure string parsing — RN's URL polyfill never throws and returns ''
    // hostnames for anything it can't parse.
    if (extractHostname(trimmed) === '') {
      setUrlError('Enter a full portal address like https://school.example.com');
      return;
    }
    setUrlError(null);
    setPortalUrl(trimmed);
    setStep(needsChildStep ? 'child' : 'credentials');
  };

  const handleSelectChild = (student: IStudentListItem): void => {
    setSelectedStudent(student);
    setResolvedStudentId(student.id);
    setResolvedExternalId(student.studentId ?? student.id);
    setStep('credentials');
  };

  const handleSaveCredentials = async (): Promise<void> => {
    if (!selectedProvider) return;
    if (credentialMode === 'token' && !password.trim()) {
      Alert.alert('Missing token', 'Paste the Canvas access token from Account → Settings.');
      return;
    }
    if (credentialMode === 'password' && (!username.trim() || !password.trim())) {
      Alert.alert('Missing fields', 'Please enter both username and password.');
      return;
    }

    const institutionExternalId = extractHostname(portalUrl);
    const mongoId = resolvedStudentId;
    const externalId = resolvedExternalId ?? mongoId;
    if (!externalId || !mongoId) {
      Alert.alert(
        'Add a student first',
        'Create a child profile before connecting a school portal.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const loginMethod =
        credentialMode === 'other' ? 'other' : credentialMode === 'token' ? 'token' : 'password';
      const credential: IPortalLogin = {
        username: credentialMode === 'token' ? 'token' : username.trim(),
        password: credentialMode === 'other' ? '' : password,
        baseUrl: portalUrl,
        provider: selectedProvider.id,
        loginMethod,
        fillEnabled:
          (credentialMode === 'password' || credentialMode === 'token') &&
          fillEnabled &&
          deviceCanUnlock,
      };

      // Store credentials in Keychain — never sent to server
      const key = buildCredentialKey(selectedProvider.id, portalUrl);
      await portalLoginStore.save(key, credential);

      const sourceId = mongoId
        ? sourceIdForStudent(selectedProvider.id, institutionExternalId, mongoId)
        : `local-${selectedProvider.id}-${institutionExternalId}`;
      const adapterId = ADAPTER_IDS[selectedProvider.id] ?? `com.${selectedProvider.id}`;
      const connectedSource = {
        provider: selectedProvider.id,
        adapterId,
        baseUrl: portalUrl,
        sourceId,
        credentialKey: key,
        studentExternalId: externalId,
        institutionExternalId,
        studentId: mongoId,
        adapterVersion: '0.1.0',
      } as const;
      const displayName = `${selectedProvider.name} (${institutionExternalId})`;

      let portalAccountId: string | undefined;
      try {
        portalAccountId = await registerHouseholdBinding({
          source: connectedSource,
          displayName,
          registrar: apiClient,
        });
      } catch {
        // Offline — local connect still works; sync re-registers.
      }

      await connectedSourceStore.upsert({
        ...connectedSource,
        portalAccountId,
      });

      Alert.alert(
        'Connected!',
        `${selectedProvider.name} credentials saved securely on your device. Tap Sync to fetch your data.`,
        [{ text: 'OK', onPress: onConnected }]
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save';
      Alert.alert('Error', msg);
    } finally {
      setIsSaving(false);
    }
  };

  const openPairingInSafari = (): void => {
    const url = canvasObserverPairingSettingsUrl(portalUrl);
    void Linking.openURL(url).catch(() => {
      Alert.alert('Could not open Safari', 'Open Canvas in Safari, then Account → Settings.');
    });
  };

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        // Without this the first tap on Next/Save only dismisses the keyboard.
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={onCancel}>
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Connect Portal</Text>
          <View style={{ width: 60 }} />
        </View>

        {step === 'provider' && (
          <View>
            <Text style={styles.stepTitle}>Select your school system</Text>
            {PROVIDERS.map((p) => (
              <TouchableOpacity
                key={p.id}
                style={styles.providerCard}
                onPress={() => handleSelectProvider(p)}
                testID={`button-provider-${p.id}`}
              >
                <Text style={styles.providerName}>{p.name}</Text>
                <Text style={styles.chevron}>›</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {step === 'url' && selectedProvider && (
          <View>
            <Text style={styles.stepTitle}>Enter your {selectedProvider.name} URL</Text>
            <Text style={styles.stepHint}>
              This is the web address you use to log in at school.
            </Text>
            <TextInput
              style={styles.input}
              value={portalUrl}
              onChangeText={(text): void => {
                setPortalUrl(text);
                setUrlError(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="next"
              // The field starts as a template URL; select it so typing replaces it
              // instead of leaving the template's tail after the cursor.
              selectTextOnFocus
              onSubmitEditing={handleUrlNext}
              testID="input-connect-url"
            />
            {urlError && (
              <Text style={styles.urlError} testID="url-error">
                {urlError}
              </Text>
            )}
            <TouchableOpacity
              style={styles.button}
              onPress={handleUrlNext}
              testID="button-connect-url-next"
            >
              <Text style={styles.buttonText}>Next</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.back} onPress={() => setStep('provider')}>
              <Text style={styles.backText}>← Back</Text>
            </TouchableOpacity>
          </View>
        )}

        {step === 'child' && (
          <View>
            <Text style={styles.stepTitle}>Which child?</Text>
            <Text style={styles.stepHint}>
              This portal login will sync data for the child you pick.
            </Text>
            {householdStudents.length === 0 ? (
              <Text style={styles.stepHint}>
                No students yet. Add a child from the student list first.
              </Text>
            ) : (
              householdStudents.map((s) => (
                <TouchableOpacity
                  key={s.id}
                  style={styles.providerCard}
                  onPress={() => handleSelectChild(s)}
                  testID={`connect-child-${s.id}`}
                >
                  <Text style={styles.providerName}>{s.name}</Text>
                  <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>
              ))
            )}
            <TouchableOpacity style={styles.back} onPress={() => setStep('url')}>
              <Text style={styles.backText}>← Back</Text>
            </TouchableOpacity>
          </View>
        )}

        {step === 'credentials' && selectedProvider && (
          <View>
            <Text style={styles.stepTitle}>Sign in to {selectedProvider.name}</Text>
            {selectedStudent ? (
              <Text style={styles.stepHint} testID="connect-selected-child">
                Child: {selectedStudent.name}
              </Text>
            ) : null}
            {initial.urlLocked ? <Text style={styles.stepHint}>{portalUrl}</Text> : null}
            <View style={styles.securityBadge}>
              <Text style={styles.securityText}>
                🔒 Your credentials are stored only on this device — never sent to our servers.
              </Text>
            </View>

            {credentialMode === 'choose' ? (
              <>
                <TouchableOpacity
                  style={styles.providerCard}
                  onPress={() => setCredentialMode('password')}
                  testID="button-connect-password-login"
                >
                  <Text style={styles.providerName}>Email and password</Text>
                  <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.providerCard}
                  onPress={() => setCredentialMode('other')}
                  testID="button-connect-sso-login"
                >
                  <Text style={styles.providerName}>
                    I sign in another way (Google, Microsoft, Clever)
                  </Text>
                  <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>
                {selectedProvider.id === 'canvas' ? (
                  <>
                    <TouchableOpacity
                      style={styles.providerCard}
                      onPress={() => setCredentialMode('pairing')}
                      testID="button-connect-canvas-pairing"
                    >
                      <Text style={styles.providerName}>I need a Canvas pairing code</Text>
                      <Text style={styles.chevron}>›</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.providerCard}
                      onPress={() => setCredentialMode('token')}
                      testID="button-connect-canvas-token"
                    >
                      <Text style={styles.providerName}>I have a Canvas access token</Text>
                      <Text style={styles.chevron}>›</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
              </>
            ) : credentialMode === 'pairing' ? (
              <>
                <Text style={styles.stepHint}>{canvasPairingSafariHint()}</Text>
                <TouchableOpacity
                  style={styles.button}
                  onPress={openPairingInSafari}
                  testID="button-canvas-pairing-safari"
                >
                  <Text style={styles.buttonText}>Get the code in Safari</Text>
                </TouchableOpacity>
                <Text style={styles.stepHint}>{canvasPairingHaveCodeHint(portalUrl)}</Text>
                <TouchableOpacity
                  style={styles.button}
                  onPress={() => setShowParentSignup(true)}
                  testID="button-canvas-pairing-have-code"
                >
                  <Text style={styles.buttonText}>I have the code</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.button}
                  onPress={() => setCredentialMode('password')}
                  testID="button-canvas-pairing-save-parent"
                >
                  <Text style={styles.buttonText}>Save parent email and password</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.back} onPress={() => setCredentialMode('choose')}>
                  <Text style={styles.backText}>← Back</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                {credentialMode === 'token' ? null : (
                  <>
                    <Text style={styles.label}>Username / Email</Text>
                    <TextInput
                      style={styles.input}
                      value={username}
                      onChangeText={setUsername}
                      autoCapitalize="none"
                      keyboardType="email-address"
                      returnKeyType="next"
                      placeholder="your.email@school.edu"
                      placeholderTextColor="#999"
                      testID="input-connect-username"
                    />
                  </>
                )}

                {credentialMode === 'password' || credentialMode === 'token' ? (
                  <>
                    <Text style={styles.label}>
                      {credentialMode === 'token' ? 'Canvas access token' : 'Password'}
                    </Text>
                    {credentialMode === 'token' ? (
                      <Text style={styles.stepHint}>
                        In Canvas, open Account → Settings → New Access Token. The token stays on
                        this phone. A rejected token asks you to paste a new one.
                      </Text>
                    ) : null}
                    <TextInput
                      style={styles.input}
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry
                      returnKeyType="done"
                      onSubmitEditing={handleSaveCredentials}
                      placeholder="••••••••"
                      placeholderTextColor="#999"
                      testID="input-connect-password"
                    />
                    <View style={styles.fillRow}>
                      <Text style={styles.fillLabel}>Sign in for me after Face ID</Text>
                      <Switch
                        value={fillEnabled}
                        onValueChange={setFillEnabled}
                        disabled={!deviceCanUnlock}
                        testID="switch-connect-fill"
                      />
                    </View>
                    {!deviceCanUnlock ? (
                      <Text style={styles.stepHint}>
                        Turn on a phone passcode to use automatic sign-in.
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <Text style={styles.stepHint}>
                    {selectedProvider.id === 'canvas'
                      ? canvasParentAccountHint(portalUrl)
                      : "You will sign in through your school's SSO inside the app. No password is saved."}
                  </Text>
                )}

                <TouchableOpacity
                  style={[styles.button, isSaving && styles.buttonDisabled]}
                  onPress={handleSaveCredentials}
                  disabled={isSaving}
                  testID="button-connect-save"
                >
                  {isSaving ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.buttonText}>Save &amp; Connect</Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity style={styles.back} onPress={() => setCredentialMode('choose')}>
                  <Text style={styles.backText}>← Back</Text>
                </TouchableOpacity>
              </>
            )}

            {initial.urlLocked || credentialMode !== 'choose' ? null : (
              <TouchableOpacity style={styles.back} onPress={() => setStep('url')}>
                <Text style={styles.backText}>← Back</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>
      <Modal
        visible={showParentSignup}
        animationType="slide"
        onRequestClose={() => setShowParentSignup(false)}
      >
        <View style={styles.signupSheet}>
          <View style={styles.signupHeader}>
            <TouchableOpacity
              onPress={() => setShowParentSignup(false)}
              testID="button-canvas-parent-signup-done"
            >
              <Text style={styles.cancelText}>Done</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Create parent account</Text>
            <View style={{ width: 60 }} />
          </View>
          <Text style={styles.signupHint}>
            Tap Parent of a Canvas User? Canvas asks for the code on that page. Then come back and
            save the parent email and password.
          </Text>
          <WebView
            source={{ uri: canvasPasswordLoginUrl(portalUrl) }}
            style={styles.signupWebView}
            testID="webview-canvas-parent-signup"
          />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  content: { padding: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
    paddingTop: 8,
  },
  cancelText: { color: '#4361ee', fontSize: 16 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#1a1a2e' },
  stepTitle: { fontSize: 20, fontWeight: '700', color: '#1a1a2e', marginBottom: 8 },
  stepHint: { fontSize: 14, color: '#6c757d', marginBottom: 20 },
  urlError: { color: '#dc3545', fontSize: 13, marginTop: -8, marginBottom: 12 },
  providerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  providerName: { flex: 1, fontSize: 17, fontWeight: '600', color: '#1a1a2e' },
  chevron: { color: '#adb5bd', fontSize: 22 },
  label: { fontSize: 14, fontWeight: '600', color: '#495057', marginBottom: 8 },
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
  securityBadge: {
    backgroundColor: '#d4edda',
    borderRadius: 10,
    padding: 12,
    marginBottom: 20,
  },
  securityText: { color: '#155724', fontSize: 13 },
  button: {
    height: 52,
    backgroundColor: '#4361ee',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  back: { alignItems: 'center', paddingVertical: 8 },
  backText: { color: '#4361ee', fontSize: 15 },
  fillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  fillLabel: { flex: 1, fontSize: 15, color: '#1a1a2e', marginRight: 12 },
  signupSheet: { flex: 1, backgroundColor: '#f8f9fa', paddingTop: 48 },
  signupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  signupHint: { fontSize: 14, color: '#6c757d', paddingHorizontal: 16, marginBottom: 12 },
  signupWebView: { flex: 1 },
});
