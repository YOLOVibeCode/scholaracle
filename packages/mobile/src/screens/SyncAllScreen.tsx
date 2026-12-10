/**
 * Runs multiple on-device syncs for one portal login without tearing down the WebView.
 */

import React, { useRef, useState, useCallback, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { portalLoginStore, type IPortalLogin } from '../credentials/portalLoginStore';
import { portalSignInStartUrl } from '@scholaracle/scraper-core';
import { runSyncPipeline, SyncError, type ISyncProgress } from '../scraper/SyncOrchestrator';
import { SyncWebView, type ISyncWebViewRef } from '../scraper/SyncWebView';
import { describeSyncFailure, type ISyncFailureView } from '../scraper/loginDetect';
import { WebViewPageDriver } from '../scraper/WebViewPageDriver';
import { WebViewAssetHost } from '../scraper/WebViewAssetHost';
import { apiClient } from '../api/client';
import type { IConnectedSource } from '../sources/ConnectedSourceStore';
import { ensureBindingAfterSync } from '../sources/ensureBindingAfterSync';
import { runLedger } from '../ledger/RunLedger';
import { isStudentLimitError } from '../plan/studentLimit';
import type { ISyncOrchestratorConfig } from '../scraper/SyncOrchestrator';
import { useSyncKeepAwake } from '../sync/useSyncKeepAwake';
import { usePortalLoginAutomation } from '../sync/usePortalLoginAutomation';
import { GoogleSignInPanel, PortalPasswordPrompt } from '../sync/PortalSignInOverlays';

interface ISyncAllItem {
  readonly config: ISyncOrchestratorConfig;
  readonly studentNameHint: string;
  readonly connectedSource: IConnectedSource;
}

interface ISyncAllScreenProps {
  readonly items: readonly ISyncAllItem[];
  onDone(): void;
  onCancel?(): void;
}

type SyncState = 'loading-creds' | 'login' | 'syncing' | 'done' | 'error';

export function SyncAllScreen({
  items,
  onDone,
  onCancel,
}: ISyncAllScreenProps): React.ReactElement {
  useSyncKeepAwake();
  const driverRef = useRef(new WebViewPageDriver());
  const webViewRef = useRef<ISyncWebViewRef>(null);
  const [syncState, setSyncState] = useState<SyncState>('loading-creds');
  const [credential, setCredential] = useState<IPortalLogin | null>(null);
  const [queueIndex, setQueueIndex] = useState(0);
  const [progress, setProgress] = useState<ISyncProgress | null>(null);
  const [failure, setFailure] = useState<ISyncFailureView | null>(null);
  const [showWebView, setShowWebView] = useState(false);
  const isRunning = useRef(false);
  const keepWebViewMounted = useRef(true);
  const cancelledRef = useRef(false);
  const isCheckingLoginRef = useRef(false);

  const activeItem = items[queueIndex];
  const credentialKey = activeItem?.connectedSource.credentialKey ?? '';

  useEffect(() => {
    if (!credentialKey) return;
    let cancelled = false;
    setSyncState('loading-creds');
    portalLoginStore
      .read(credentialKey)
      .then((cred) => {
        if (cancelled) return;
        if (!cred) {
          setFailure(
            describeSyncFailure({
              phase: 'local',
              message: 'Missing credentials',
              provider: activeItem?.config.provider ?? 'canvas',
              loginFormShowing: false,
            })
          );
          setSyncState('error');
          return;
        }
        setCredential(cred);
        setSyncState('login');
        setShowWebView(true);
      })
      .catch(() => {
        if (!cancelled) setSyncState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [credentialKey, activeItem?.config.provider]);

  const runActiveSync = useCallback(
    async (index: number): Promise<void> => {
      const item = items[index];
      if (!item || isRunning.current) return;
      isRunning.current = true;
      setSyncState('syncing');
      setShowWebView(false);
      try {
        const connectorToken = await apiClient.getOrMintConnectorToken();
        await runSyncPipeline(
          driverRef.current,
          {
            ...item.config,
            studentNameHint: item.studentNameHint,
          },
          apiClient,
          connectorToken,
          runLedger,
          (p: ISyncProgress) => setProgress(p),
          undefined,
          new WebViewAssetHost({
            driver: driverRef.current,
            connectorToken,
            sourceId: item.config.sourceId,
            provider: item.config.provider,
            portalOrigin: item.config.baseUrl.replace(/^(https?:\/\/[^/]+).*$/, '$1'),
            apiBaseUrl: apiClient.baseUrlValue,
          })
        );
        try {
          await ensureBindingAfterSync({
            source: item.connectedSource,
            registrar: apiClient,
          });
        } catch {
          // Binding registration is best-effort after a successful sync.
        }
        if (index < items.length - 1) {
          const next = items[index + 1]!;
          setQueueIndex(index + 1);
          isRunning.current = false;
          if (next.connectedSource.credentialKey === item.connectedSource.credentialKey) {
            await runActiveSync(index + 1);
          } else {
            setShowWebView(true);
            setSyncState('login');
          }
          return;
        }
        setSyncState('done');
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Sync failed';
        const phase = err instanceof SyncError ? err.phase : undefined;
        setFailure(
          describeSyncFailure({
            phase,
            message,
            provider: item.config.provider,
            loginFormShowing: false,
            isStudentLimit: isStudentLimitError(err),
          })
        );
        setSyncState('error');
      } finally {
        isRunning.current = false;
      }
    },
    [items]
  );

  const portalAuto = usePortalLoginAutomation({
    driver: driverRef.current,
    credential,
    credentialKey,
    onSignedIn: (): void => void runActiveSync(queueIndex),
    onManual: (): void => setShowWebView(true),
    isActive: syncState === 'login',
    cancelledRef,
    signInReportContext: activeItem
      ? {
          sourceId: activeItem.config.sourceId,
          provider: activeItem.config.provider,
          studentExternalId: activeItem.config.studentExternalId,
          adapterVersion: activeItem.config.adapterVersion,
        }
      : undefined,
  });

  const { tryAutoSignIn } = portalAuto;

  useEffect(() => {
    if (syncState === 'login' && credential) {
      void tryAutoSignIn();
    }
  }, [syncState, credential, tryAutoSignIn]);

  const handleLoginCandidate = useCallback(
    async (_url: string): Promise<void> => {
      if (isRunning.current || isCheckingLoginRef.current) return;
      isCheckingLoginRef.current = true;
      try {
        await tryAutoSignIn();
      } finally {
        isCheckingLoginRef.current = false;
      }
    },
    [tryAutoSignIn]
  );

  const handleContinue = useCallback((): void => {
    void runActiveSync(queueIndex);
  }, [queueIndex, runActiveSync]);

  return (
    <View style={styles.container} testID="sync-all-screen">
      <GoogleSignInPanel
        guidance={portalAuto.googleGuidance}
        onDismiss={portalAuto.dismissGooglePanel}
        onOpenPortal={portalAuto.openGooglePortalUrl}
      />
      <PortalPasswordPrompt
        visible={portalAuto.passwordPrompt !== null}
        title="New school password"
        message={portalAuto.passwordPrompt?.message ?? ''}
        submitLabel="Try again"
        onSubmit={portalAuto.resolvePasswordPrompt}
        onCancel={portalAuto.cancelPasswordPrompt}
      />
      <PortalPasswordPrompt
        visible={portalAuto.portalNewPasswordPrompt !== null}
        title="Update saved password"
        message={portalAuto.portalNewPasswordPrompt?.message ?? ''}
        onSubmit={portalAuto.resolvePortalNewPasswordPrompt}
        onCancel={portalAuto.cancelPortalNewPasswordPrompt}
      />
      {credential && keepWebViewMounted.current ? (
        <SyncWebView
          key={credentialKey}
          ref={webViewRef}
          driver={driverRef.current}
          visible={showWebView && syncState === 'login'}
          initialUrl={portalSignInStartUrl({
            provider: credential.provider,
            baseUrl: credential.baseUrl,
            loginMethod: credential.loginMethod,
          })}
          onLoginCandidate={(url): void => void handleLoginCandidate(url)}
        />
      ) : null}

      {syncState === 'login' && (
        <TouchableOpacity
          style={styles.button}
          onPress={handleContinue}
          testID="button-sync-all-continue"
        >
          <Text style={styles.buttonText}>I’m signed in, continue sync</Text>
        </TouchableOpacity>
      )}

      {syncState === 'syncing' && (
        <View style={styles.overlay}>
          <ActivityIndicator size="large" color="#4361ee" />
          <Text style={styles.statusText}>
            Syncing {activeItem?.studentNameHint ?? 'student'} ({queueIndex + 1}/{items.length})
          </Text>
          <Text style={styles.subText}>{progress?.message ?? ''}</Text>
        </View>
      )}

      {syncState === 'done' && (
        <View style={styles.overlay}>
          <Text style={styles.statusText}>All students synced</Text>
          <TouchableOpacity style={styles.button} onPress={onDone} testID="button-sync-all-done">
            <Text style={styles.buttonText}>Done</Text>
          </TouchableOpacity>
        </View>
      )}

      {syncState === 'error' && (
        <View style={styles.overlay}>
          <Text style={styles.statusText}>{failure?.message ?? 'Sync failed'}</Text>
          <TouchableOpacity style={styles.button} onPress={onCancel ?? onDone}>
            <Text style={styles.buttonText}>Close</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  statusText: { fontSize: 17, fontWeight: '600', marginTop: 16, textAlign: 'center' },
  subText: { fontSize: 14, color: '#6c757d', marginTop: 8, textAlign: 'center' },
  button: {
    marginTop: 16,
    backgroundColor: '#4361ee',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 12,
    alignSelf: 'center',
  },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
});
