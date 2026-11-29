/**
 * Scholaracle Mobile App — Root component.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { StatusBar } from 'expo-status-bar';
import { View, StyleSheet, Alert } from 'react-native';
import { useLinkingURL } from 'expo-linking';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/auth/AuthContext';
import { StudentsScreen } from './src/screens/StudentsScreen';
import { OnboardingScreen } from './src/onboarding/OnboardingScreen';
import type { IApplyOnboardingResult } from './src/onboarding/applyOnboarding';
import { ConnectSourceScreen } from './src/screens/ConnectSourceScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { CourseDetailScreen } from './src/screens/CourseDetailScreen';
import { AssignmentDetailScreen } from './src/screens/AssignmentDetailScreen';
import { SyncScreen } from './src/screens/SyncScreen';
import { SyncAllScreen } from './src/screens/SyncAllScreen';
import { RunHistoryScreen } from './src/screens/RunHistoryScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { PlanScreen } from './src/screens/PlanScreen';
import { StudentEditScreen } from './src/screens/StudentEditScreen';
import { AlertsScreen } from './src/screens/AlertsScreen';
import { NotificationSettingsScreen } from './src/screens/NotificationSettingsScreen';
import { TodayScreen } from './src/screens/TodayScreen';
import { StudentWorkPackScreen } from './src/screens/StudentWorkPackScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { InvitationsScreen } from './src/screens/InvitationsScreen';
import { ShareStudentScreen } from './src/screens/ShareStudentScreen';
import { FamilyScreen } from './src/screens/FamilyScreen';
import {
  canEditStudent,
  canManagePortals,
  connectPortalBlockedMessage,
} from './src/sharing/accessMatrix';
import {
  INITIAL_HOME,
  accessMapOf,
  canReturnToInvitations,
  emptyHomeReady,
  homeLoadFailed,
  homeLoaded,
  homeWithStudents,
  loadHomeData,
  showOnboardingGate,
  studentCountOf,
  type IHomeData,
} from './src/sharing/homeData';
import { registerForPushNotifications } from './src/notifications/pushSetup';
import { usePushTapNavigation } from './src/notifications/usePushTapNavigation';
import { seedSecureStoreFromDevEnv } from './src/credentials/devCredentialSeed';
import { ensureFreshInstallChecked } from './src/credentials/freshInstallCleanup';
import { resavePortalCredentialsThisDeviceOnlyOnce } from './src/credentials/resavePortalCredentialsThisDeviceOnlyOnce';
import { connectedSourceStore, type IConnectedSource } from './src/sources/ConnectedSourceStore';
import { displayNameForSource } from './src/sync/syncAllByPortalAccount';
import { type IStudentListItem } from './src/api/client';
import { isDemoDeepLink, DEMO_EMAIL, DEMO_PASSWORD } from './src/demo/demoLogin';
import { isDiagDeepLink } from './src/demo/diagDeepLink';
import { extractMagicToken } from './src/auth/magicDeepLink';
import { installDiagCapture, log, openDiagPanel, unlockDiag } from './src/diag';
import { DebugOverlay } from './src/components/debug/DebugOverlay';
import { DeployStamp } from './src/components/DeployStamp';
import { AppRootGuard } from './src/launch/AppRootGuard';
import type {
  ICourseGrade,
  ICourseGradeAssignment,
  ISourceInvitePayload,
} from '@scholaracle/contracts';
import { handleInstallLink, redeemPendingInstall } from './src/install/handleInstallLink';
import { installSourceLinkParser } from './src/install/installSourceDeepLink';
import { pendingSourceInviteStore } from './src/install/pendingSourceInviteStore';
import { sourceInviteApplier } from './src/install/applySourceInvite';
import { apiClient } from './src/api/client';
import { fetchPendingSyncRequestsOnAppOpen } from './src/sync/pendingSyncOnAppOpen';
import { fetchServedSelectorPatchesOnAppOpen } from './src/sync/servedSelectorPatchesOnAppOpen';
import { extractHostname } from './src/utils/urlNormalize';
import {
  clampNavView,
  homeViewForRole,
  isStudentSession,
  mayStorePortalCredentials,
  type AppNavView,
} from './src/studio/studentMode';

// Install capture taps once at module load — before any other code runs.
installDiagCapture();

type AppView = AppNavView;

interface INavState {
  readonly view: AppView;
  readonly student?: IStudentListItem;
  readonly syncSource?: IConnectedSource;
  readonly syncAllSources?: readonly IConnectedSource[];
  readonly syncAllReturn?: 'settings' | 'dashboard';
  readonly syncReturn?: 'settings' | 'dashboard';
  readonly signInOnly?: boolean;
  readonly course?: ICourseGrade;
  readonly assignment?: ICourseGradeAssignment;
  readonly sourceInvite?: ISourceInvitePayload;
  readonly assignmentExternalId?: string;
  /** Where the student edit screen returns to. */
  readonly editReturn?: 'dashboard' | 'students';
  /** Which studio tab the work pack returns to. */
  readonly studioReturn?: 'today' | 'week';
  /** Where the Share screen returns to (Family & guardians preselects `student`). */
  readonly shareReturn?: 'students' | 'family';
}

function AppContent(): React.ReactElement {
  const { isLoggedIn, isLoading, login, accountEpoch, role } = useAuth();
  const studentMode = isStudentSession(role);
  const [loggedOutSurface, setLoggedOutSurface] = useState<'login' | 'onboarding'>('login');
  const [nav, setNav] = useState<INavState>({ view: 'students' });
  // Parent home data (students, pending sharing invitations, inviter names): loaded once per
  // session here and handed to the screens, which ask for a refresh instead of refetching.
  const [home, setHome] = useState<IHomeData>(INITIAL_HOME);
  const [isHomeRefreshing, setIsHomeRefreshing] = useState(false);
  const studentCount = studentCountOf(home);
  // Sharing: an invitee with no students of their own sees the Students screen (banner), not
  // onboarding, until they tap "Get started" (setupRequested); Back from there undoes it.
  const [setupRequested, setSetupRequested] = useState(false);
  const linkingUrl = useLinkingURL();
  const handledDemoUrl = useRef<string | null>(null);
  const handledDiagUrl = useRef<string | null>(null);
  const handledInstallUrl = useRef<string | null>(null);
  const handledMagicUrl = useRef<string | null>(null);

  useEffect(() => {
    void ensureFreshInstallChecked();
  }, []);

  // Trace navigation changes into the diag ring buffer.
  useEffect(() => {
    log('info', 'nav', nav.view);
  }, [nav.view]);

  // scholarmancy://diag — unlock and open the diagnostic overlay.
  useEffect(() => {
    if (!isDiagDeepLink(linkingUrl) || handledDiagUrl.current === linkingUrl) return;
    handledDiagUrl.current = linkingUrl ?? null;
    void unlockDiag().then(() => openDiagPanel());
  }, [linkingUrl]);

  // scholarmancy://demo — quick-login to the public demo account. No
  // pre-logout: a successful login overwrites the tokens anyway, and a
  // failed one must leave the existing session untouched.
  useEffect(() => {
    if (isLoading) return;
    if (!isDemoDeepLink(linkingUrl) || handledDemoUrl.current === linkingUrl) return;
    handledDemoUrl.current = linkingUrl ?? null;
    void (async (): Promise<void> => {
      try {
        await login(DEMO_EMAIL, DEMO_PASSWORD);
        setNav({ view: 'students' });
      } catch {
        Alert.alert('Demo unavailable', 'Could not sign in to the demo account right now.');
      }
    })();
  }, [isLoading, linkingUrl, login]);

  // scholarmancy://magic?token=<raw> — one-tap magic login sent via email/SMS.
  useEffect(() => {
    if (isLoading) return;
    const magicToken = extractMagicToken(linkingUrl);
    if (!magicToken || handledMagicUrl.current === linkingUrl) return;
    handledMagicUrl.current = linkingUrl ?? null;
    void (async (): Promise<void> => {
      try {
        await apiClient.loginWithMagicToken(magicToken);
        setNav({ view: 'students' });
      } catch {
        Alert.alert(
          'Link expired',
          'This login link has already been used or has expired. Ask your parent to send a new one.',
          [{ text: 'OK' }]
        );
      }
    })();
  }, [isLoading, linkingUrl]);

  const applyInviteNav = useCallback((payload: ISourceInvitePayload): void => {
    const student: IStudentListItem = {
      id: payload.studentId,
      userId: '',
      name: payload.displayName,
      studentId: payload.studentExternalId,
      // A source invite always comes from an owner/admin for their own student.
      access: 'owner',
      peopleCount: 1,
    };
    setNav({ view: 'connect-source', student, sourceInvite: payload });
  }, []);

  useEffect(() => {
    if (isLoading) return;
    if (!installSourceLinkParser.isInstallSourceDeepLink(linkingUrl)) return;
    if (handledInstallUrl.current === linkingUrl) return;
    if (isLoggedIn && studentMode) return;
    handledInstallUrl.current = linkingUrl ?? null;
    void handleInstallLink(linkingUrl, {
      parser: installSourceLinkParser,
      pending: pendingSourceInviteStore,
      redeem: (token) => apiClient.redeemSourceInvite(token),
      apply: sourceInviteApplier,
      isLoggedIn,
      onApplied: (payload) => applyInviteNav(payload),
      onError: (message) => Alert.alert('Install link', message),
    });
  }, [isLoading, isLoggedIn, studentMode, linkingUrl, applyInviteNav]);

  useEffect(() => {
    if (isLoading || !isLoggedIn || studentMode) return;
    void redeemPendingInstall({
      pending: pendingSourceInviteStore,
      redeem: (token) => apiClient.redeemSourceInvite(token),
      apply: sourceInviteApplier,
      onApplied: (payload) => applyInviteNav(payload),
      onError: (message) => Alert.alert('Install link', message),
    });
  }, [isLoading, isLoggedIn, studentMode, applyInviteNav]);

  useEffect(() => {
    if (!isLoggedIn || studentMode) return;
    void fetchPendingSyncRequestsOnAppOpen(() => apiClient.getPendingSyncRequests()).catch(
      () => undefined
    );
  }, [isLoggedIn, studentMode, accountEpoch]);

  useEffect(() => {
    if (!isLoggedIn || studentMode) return;
    void (async (): Promise<void> => {
      try {
        const connectorToken = await apiClient.getOrMintConnectorToken();
        const sources = await apiClient.listIngestConnectorSources(connectorToken);
        const hosts = sources
          .map((s) => (s.portalBaseUrl ? extractHostname(s.portalBaseUrl) : ''))
          .filter((h) => h.length > 0);
        await fetchServedSelectorPatchesOnAppOpen(hosts, (portalHost) =>
          apiClient.getServedSelectorPatches(portalHost, connectorToken)
        );
      } catch {
        // Best-effort: sync still works without remote patches.
      }
    })();
  }, [isLoggedIn, studentMode, accountEpoch]);

  // A failed load keeps the previous data (never zero): a transient error must not flip a
  // parent into onboarding. Only the very first failure shows the Students error state.
  const refreshHome = useCallback((): void => {
    setIsHomeRefreshing(true);
    void loadHomeData(apiClient)
      .then((loaded) => setHome(homeLoaded(loaded)))
      .catch((err: unknown) =>
        setHome((h) =>
          homeLoadFailed(h, err instanceof Error ? err.message : 'Failed to load students')
        )
      )
      .finally(() => setIsHomeRefreshing(false));
  }, []);

  useEffect(() => {
    if (!isLoggedIn) {
      setHome(INITIAL_HOME);
      setSetupRequested(false);
      return;
    }
    if (studentMode) {
      setHome(emptyHomeReady());
      return;
    }
    refreshHome();
  }, [isLoggedIn, studentMode, accountEpoch, refreshHome]);

  useEffect(() => {
    if (!isLoggedIn) return;
    if (studentMode || (studentCount != null && studentCount > 0)) {
      void registerForPushNotifications();
    }
    if (mayStorePortalCredentials(role) && studentCount != null && studentCount > 0) {
      void (async (): Promise<void> => {
        await ensureFreshInstallChecked();
        await resavePortalCredentialsThisDeviceOnlyOnce();
        await seedSecureStoreFromDevEnv();
      })();
    }
  }, [isLoggedIn, studentMode, studentCount, role]);

  // Notification taps (live + cold start): open the student/course/assignment named in the push
  // data; student sessions and unroutable pushes land on the role's home.
  usePushTapNavigation({
    isLoading,
    isLoggedIn,
    role,
    accountEpoch,
    onNavigate: (next) => setNav(next),
  });

  // Reset navigation on login/logout so the next session starts on the right home.
  useEffect(() => {
    if (!isLoggedIn) {
      setNav({ view: 'students' });
      return;
    }
    setLoggedOutSurface('login');
    setNav({ view: homeViewForRole(role) });
  }, [isLoggedIn, accountEpoch, role]);

  const startSync = useCallback(async (student: IStudentListItem) => {
    // Never fail silently: this runs from a button as `void startSync()`, so a lookup
    // that hangs or throws used to leave the parent tapping Sync with no response.
    let sources: readonly IConnectedSource[];
    try {
      sources = await withTimeout(connectedSourceStore.listForStudentRecord(student), 5000);
    } catch (err) {
      Alert.alert(
        'Could not start sync',
        err instanceof Error ? err.message : 'Reading saved portals failed.'
      );
      return;
    }
    if (sources.length === 0) {
      // Members may request a sync but not connect a portal (sharing-spec §4.2).
      if (!canManagePortals(student.access)) {
        Alert.alert('No portal connected', connectPortalBlockedMessage(student.name));
        return;
      }
      Alert.alert(
        'No portal connected',
        `Connect a school portal for ${student.name} first, then sync.`,
        [{ text: 'Connect', onPress: () => setNav({ view: 'connect-source', student }) }]
      );
      return;
    }
    if (sources.length === 1) {
      setNav({ view: 'sync', student, syncSource: sources[0] });
      return;
    }
    setNav({
      view: 'sync-all',
      student,
      syncAllSources: sources,
      syncAllReturn: 'dashboard',
    });
  }, []);

  const finishOnboarding = useCallback(
    async (result: IApplyOnboardingResult) => {
      // Show the new students at once; the refresh brings access / people counts.
      setHome((h) => homeWithStudents(h, result.students));
      refreshHome();
      const first = result.students[0];
      if (!first) {
        setNav({ view: 'students' });
        return;
      }
      const sources = await connectedSourceStore.listForStudentRecord(first);
      if (sources.length === 1) {
        setNav({ view: 'sync', student: first, syncSource: sources[0] });
        return;
      }
      if (sources.length > 1) {
        setNav({
          view: 'sync-all',
          student: first,
          syncAllSources: sources,
          syncAllReturn: 'dashboard',
        });
        return;
      }
      setNav({ view: 'dashboard', student: first });
    },
    [refreshHome]
  );

  if (isLoading) return <View style={styles.loading} />;

  if (nav.view === 'connect-source' && !studentMode) {
    return (
      <ConnectSourceScreen
        studentExternalId={nav.sourceInvite?.studentExternalId ?? nav.student?.studentId}
        studentId={nav.sourceInvite?.studentId ?? nav.student?.id}
        invite={nav.sourceInvite}
        onConnected={() =>
          setNav({ view: nav.student ? 'dashboard' : 'students', student: nav.student })
        }
        onCancel={() =>
          setNav({ view: nav.student ? 'dashboard' : 'students', student: nav.student })
        }
      />
    );
  }

  if (!isLoggedIn) {
    if (loggedOutSurface === 'onboarding') {
      return (
        <OnboardingScreen
          entry="logged-out"
          onComplete={(result) => {
            void finishOnboarding(result);
          }}
        />
      );
    }
    return (
      <LoginScreen
        onCreateAccount={() => {
          setLoggedOutSurface('onboarding');
        }}
      />
    );
  }

  if (studentMode) {
    const view = clampNavView(role, nav.view);
    if (view === 'work-pack' && nav.assignmentExternalId) {
      return (
        <StudentWorkPackScreen
          assignmentExternalId={nav.assignmentExternalId}
          onBack={() => setNav({ view: nav.studioReturn ?? 'today' })}
        />
      );
    }
    if (view === 'settings') {
      return <SettingsScreen hideHousehold onBack={() => setNav({ view: 'today' })} />;
    }
    const studioTab = view === 'week' ? 'week' : 'today';
    return (
      <TodayScreen
        key={accountEpoch}
        tab={studioTab}
        onSelectTab={(tab) => setNav({ view: tab })}
        onOpenAssignment={(assignmentExternalId) =>
          setNav({ view: 'work-pack', assignmentExternalId, studioReturn: studioTab })
        }
        onOpenSettings={() => setNav({ view: 'settings' })}
      />
    );
  }

  if (studentCount === null) {
    return <View style={styles.loading} />;
  }

  if (showOnboardingGate(home, setupRequested) && nav.view === 'students') {
    return (
      <OnboardingScreen
        entry="logged-in"
        onComplete={(result) => {
          void finishOnboarding(result);
        }}
        onBack={
          canReturnToInvitations(home, setupRequested)
            ? (): void => setSetupRequested(false)
            : undefined
        }
      />
    );
  }

  if (nav.view === 'dashboard' && nav.student) {
    return (
      <DashboardScreen
        studentId={nav.student.id}
        studentName={nav.student.name}
        studentExternalId={nav.student.studentId}
        onSync={() => {
          void startSync(nav.student!);
        }}
        onBack={() => setNav({ view: 'students' })}
        onOpenCourse={(course) => setNav({ view: 'course-detail', student: nav.student, course })}
        onOpenAssignmentFromTab={(assignment, course) =>
          setNav({
            view: 'assignment-detail',
            student: nav.student,
            course,
            assignment,
          })
        }
        onRunHistory={() => setNav({ view: 'run-history', student: nav.student })}
        onEditStudent={
          canEditStudent(nav.student.access)
            ? (): void =>
                setNav({ view: 'student-edit', student: nav.student, editReturn: 'dashboard' })
            : undefined
        }
        onOpenFamily={() => setNav({ view: 'family', student: nav.student })}
      />
    );
  }

  if (nav.view === 'family' && nav.student) {
    return (
      <FamilyScreen
        student={nav.student}
        onBack={() => setNav({ view: 'dashboard', student: nav.student })}
        onShare={() => setNav({ view: 'share', student: nav.student, shareReturn: 'family' })}
        onLeft={() => {
          setNav({ view: 'students' });
          refreshHome();
        }}
      />
    );
  }

  if (nav.view === 'share') {
    const back = (): void =>
      setNav(
        nav.shareReturn === 'family' && nav.student
          ? { view: 'family', student: nav.student }
          : { view: 'students' }
      );
    return (
      <ShareStudentScreen
        students={home.students}
        preselectStudentId={nav.shareReturn === 'family' ? nav.student?.id : undefined}
        onBack={back}
        onDone={back}
      />
    );
  }

  if (nav.view === 'invitations') {
    return (
      <InvitationsScreen onBack={() => setNav({ view: 'students' })} onChanged={refreshHome} />
    );
  }

  if (nav.view === 'course-detail' && nav.student && nav.course) {
    return (
      <CourseDetailScreen
        studentId={nav.student.id}
        course={nav.course}
        onBack={() => setNav({ view: 'dashboard', student: nav.student })}
        onCourseUpdated={(updatedCourse) =>
          setNav({ view: 'course-detail', student: nav.student, course: updatedCourse })
        }
        onOpenAssignment={(assignment) =>
          setNav({
            view: 'assignment-detail',
            student: nav.student,
            course: nav.course,
            assignment,
          })
        }
      />
    );
  }

  if (nav.view === 'assignment-detail' && nav.student && nav.course && nav.assignment) {
    return (
      <AssignmentDetailScreen
        studentId={nav.student.id}
        courseName={nav.course.courseName}
        assignment={nav.assignment}
        onBack={() => setNav({ view: 'course-detail', student: nav.student, course: nav.course })}
      />
    );
  }

  if (nav.view === 'sync' && nav.student && nav.syncSource) {
    const syncReturn = nav.syncReturn ?? 'dashboard';
    const finishSync = (): void =>
      setNav(
        syncReturn === 'settings'
          ? { view: 'settings' }
          : { view: 'dashboard', student: nav.student }
      );
    return (
      <SyncScreen
        credentialKey={nav.syncSource.credentialKey}
        signInOnly={nav.signInOnly}
        connectedSource={{
          ...nav.syncSource,
          studentId: nav.syncSource.studentId ?? nav.student.id,
        }}
        config={{
          provider: nav.syncSource.provider,
          adapterId: nav.syncSource.adapterId,
          baseUrl: nav.syncSource.baseUrl,
          studentExternalId: nav.syncSource.studentExternalId,
          institutionExternalId: nav.syncSource.institutionExternalId,
          sourceId: nav.syncSource.sourceId,
          studentNameHint: nav.student.name,
        }}
        onDone={finishSync}
        onCancel={finishSync}
      />
    );
  }

  if (nav.view === 'run-history') {
    return (
      <RunHistoryScreen
        onBack={() =>
          setNav({ view: nav.student ? 'dashboard' : 'students', student: nav.student })
        }
      />
    );
  }

  if (nav.view === 'plan') {
    return <PlanScreen onBack={() => setNav({ view: 'settings' })} />;
  }

  if (nav.view === 'student-edit' && nav.student) {
    const returnTo = nav.editReturn ?? 'students';
    return (
      <StudentEditScreen
        student={nav.student}
        onBack={() =>
          setNav(
            returnTo === 'dashboard'
              ? { view: 'dashboard', student: nav.student }
              : { view: 'students' }
          )
        }
        onSaved={(updated) =>
          setNav(
            returnTo === 'dashboard'
              ? { view: 'dashboard', student: updated }
              : { view: 'students' }
          )
        }
        onRemoved={() => {
          setNav({ view: 'students' });
          refreshHome();
        }}
      />
    );
  }

  if (nav.view === 'alerts') {
    return <AlertsScreen onBack={() => setNav({ view: 'students' })} />;
  }

  if (nav.view === 'notification-settings') {
    return <NotificationSettingsScreen onBack={() => setNav({ view: 'settings' })} />;
  }

  if (nav.view === 'settings') {
    return (
      <SettingsScreen
        accessById={accessMapOf(home)}
        students={home.students}
        onOpenPlan={() => setNav({ view: 'plan' })}
        onBack={() => setNav({ view: 'students' })}
        onOpenNotificationSettings={() => setNav({ view: 'notification-settings' })}
        onSyncAll={(grouped) => {
          if (grouped.length === 0) return;
          setNav({ view: 'sync-all', syncAllSources: grouped, syncAllReturn: 'settings' });
        }}
        onCheckSignIn={(source) => {
          const student = home.students.find((s) => s.id === source.studentId);
          if (!student) return;
          setNav({
            view: 'sync',
            student,
            syncSource: source,
            signInOnly: true,
            syncReturn: 'settings',
          });
        }}
      />
    );
  }

  if (nav.view === 'sync-all' && nav.syncAllSources?.length) {
    const returnView = nav.syncAllReturn === 'dashboard' && nav.student ? 'dashboard' : 'settings';
    return (
      <SyncAllScreen
        items={nav.syncAllSources.map((source) => ({
          config: {
            provider: source.provider,
            adapterId: source.adapterId,
            baseUrl: source.baseUrl,
            studentExternalId: source.studentExternalId,
            institutionExternalId: source.institutionExternalId,
            sourceId: source.sourceId,
            adapterVersion: source.adapterVersion,
          },
          studentNameHint: displayNameForSource(source, home.students),
          connectedSource: source,
        }))}
        onDone={() =>
          setNav(
            returnView === 'dashboard'
              ? { view: 'dashboard', student: nav.student }
              : { view: 'settings' }
          )
        }
        onCancel={() =>
          setNav(
            returnView === 'dashboard'
              ? { view: 'dashboard', student: nav.student }
              : { view: 'settings' }
          )
        }
      />
    );
  }

  return (
    <StudentsScreen
      key={accountEpoch}
      home={home}
      isRefreshing={isHomeRefreshing}
      onRefresh={refreshHome}
      onSelectStudent={(student) => setNav({ view: 'dashboard', student })}
      onAddSource={() => setNav({ view: 'connect-source' })}
      onStartSetup={() => {
        setSetupRequested(true);
        setNav({ view: 'students' });
      }}
      onOpenSettings={() => setNav({ view: 'settings' })}
      onEditStudent={(student) => setNav({ view: 'student-edit', student, editReturn: 'students' })}
      onOpenAlerts={() => setNav({ view: 'alerts' })}
      onOpenInvitations={() => setNav({ view: 'invitations' })}
      onShare={() => setNav({ view: 'share', shareReturn: 'students' })}
    />
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out reading saved portals.')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    );
  });
}

export default function App(): React.ReactElement {
  return (
    <AppRootGuard>
      <AppRoot />
    </AppRootGuard>
  );
}

function AppRoot(): React.ReactElement {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
          <AppContent />
          <DeployStamp />
        </SafeAreaView>
        <StatusBar style="auto" />
        {/* DebugOverlay is outside SafeAreaView so it floats over everything,
            but inside AuthProvider so AuthTrace can call useAuth(). */}
        <DebugOverlay />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: '#f8f9fa' },
  safeArea: { flex: 1, backgroundColor: '#f8f9fa' },
});
