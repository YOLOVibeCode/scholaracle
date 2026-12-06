/**
 * DashboardScreen — student detail view with assignments, grades, documents, and sync history.
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  SectionList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { apiClient, type IAssignmentItem, type ISyncRunItem } from '../api/client';
import { ApiError } from '../api/ApiError';
import { formatDate, statusColor } from '../grades/format';
import type {
  ICourseGrade,
  ICourseGradeAssignment,
  ICourseMaterial,
  IStudentMaterialsResponse,
} from '@scholaracle/contracts';
import { openURL } from 'expo-linking';
import { connectedSourceStore, type IConnectedSource } from '../sources/ConnectedSourceStore';
import { providerDisplayName } from '../sync/syncAllByPortalAccount';
import { SyncChangeMark, SyncChangesSummary } from '../components/SyncChangeMark';

const MANAGE_SOURCES_URL = 'https://scholarmancy.com/dashboard/sources';

interface IDashboardData {
  readonly assignments: IAssignmentItem[];
  readonly overallGPA: number | null;
  readonly grades: readonly ICourseGrade[];
  /** Course grades and assignments the latest sync changed, for "3 changes since…". */
  readonly changesSinceLastSync?: number;
  readonly recentRuns: ISyncRunItem[];
  readonly materials: IStudentMaterialsResponse;
}

type DashboardTab = 'grades' | 'assignments' | 'documents' | 'runs';

interface IDashboardScreenProps {
  /** Mongo `id` from GET /api/students — used for all API calls. */
  readonly studentId: string;
  readonly studentName: string;
  /** External (portal) student id, when known. */
  readonly studentExternalId?: string;
  onSync(): void;
  onBack(): void;
  onOpenCourse(course: ICourseGrade): void;
  onOpenAssignmentFromTab(assignment: ICourseGradeAssignment, course: ICourseGrade): void;
  onRunHistory?(): void;
  /** Hidden for members: only the owner and admins may edit (sharing-spec §4.2). */
  onEditStudent?(): void;
  /** Opens "Family & guardians" for this student (every adult may look). */
  onOpenFamily?(): void;
}

export function DashboardScreen({
  studentId,
  studentName,
  studentExternalId,
  onSync,
  onBack,
  onOpenCourse,
  onOpenAssignmentFromTab,
  onRunHistory,
  onEditStudent,
  onOpenFamily,
}: IDashboardScreenProps): React.ReactElement {
  const [data, setData] = useState<IDashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DashboardTab>('grades');
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [childSources, setChildSources] = useState<readonly IConnectedSource[]>([]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setError(null);
      try {
        const [assignmentsRes, gradesRes, runsRes, materialsRes] = await Promise.all([
          apiClient.getStudentAssignments(studentId),
          apiClient.getStudentGrades(studentId),
          // Sync history is secondary: a failing runs request must not blank the dashboard.
          apiClient.getStudentRuns(studentId).catch(() => []),
          apiClient.getStudentMaterials(studentId),
        ]);
        setData({
          assignments: assignmentsRes,
          overallGPA: gradesRes.overallGPA ?? null,
          grades: gradesRes.courseGrades,
          changesSinceLastSync: gradesRes.changesSinceLastSync,
          recentRuns: runsRes,
          materials: materialsRes,
        });
      } catch (err: unknown) {
        const message =
          err instanceof ApiError && err.requestId
            ? `${err.message} (ref: ${err.requestId})`
            : err instanceof Error
              ? err.message
              : 'Failed to load data';
        setError(message);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [studentId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void connectedSourceStore
      .listForStudentRecord({ id: studentId, studentId: studentExternalId })
      .then(setChildSources);
  }, [studentId, studentExternalId]);

  const handleRefresh = (): void => {
    setIsRefreshing(true);
    void load(true);
  };

  // Double-tap guard: a fast second tap on Sync used to push two sync flows.
  const syncTapGuardRef = useRef(false);
  const handleSyncPress = (): void => {
    if (syncTapGuardRef.current) return;
    syncTapGuardRef.current = true;
    setTimeout(() => {
      syncTapGuardRef.current = false;
    }, 1000);
    onSync();
  };

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#4361ee" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Two rows: with Family, Edit, Runs and Sync next to the name, one row pushed Sync
          off the right edge on every phone. The actions wrap, so large text still fits. */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={onBack} accessibilityRole="button" testID="button-back">
            <Text style={styles.back}>‹ Back</Text>
          </TouchableOpacity>
          <Text style={styles.title} numberOfLines={1} testID="text-dashboard-title">
            {studentName}
          </Text>
        </View>
        <View style={styles.headerActions} testID="dashboard-actions">
          {onOpenFamily && (
            <TouchableOpacity
              style={styles.historyBtn}
              onPress={onOpenFamily}
              accessibilityRole="button"
              accessibilityLabel={`Family and guardians for ${studentName}`}
              testID="button-family"
            >
              <Text style={styles.historyText}>Family</Text>
            </TouchableOpacity>
          )}
          {onEditStudent && (
            <TouchableOpacity
              style={styles.historyBtn}
              onPress={onEditStudent}
              testID="button-edit-student"
            >
              <Text style={styles.historyText}>Edit</Text>
            </TouchableOpacity>
          )}
          {onRunHistory && (
            <TouchableOpacity style={styles.historyBtn} onPress={onRunHistory}>
              <Text style={styles.historyText}>Runs</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.syncBtn} onPress={handleSyncPress} testID="button-sync">
            <Text style={styles.syncText}>Sync</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.card} testID="child-sources">
        {childSources.length === 0 ? (
          <Text style={styles.cardSub}>No portals on this phone yet.</Text>
        ) : (
          childSources.map((source) => (
            <Text
              key={source.sourceId}
              style={styles.sourceLine}
              testID={`child-source-${source.sourceId}`}
            >
              {providerDisplayName(source.provider)}
            </Text>
          ))
        )}
        <TouchableOpacity
          onPress={() => void openURL(MANAGE_SOURCES_URL)}
          testID="link-manage-sources-website"
        >
          <Text style={styles.manageLink}>Manage on website</Text>
        </TouchableOpacity>
      </View>

      {/* One quiet line; the lists below keep their order (missing first). */}
      <SyncChangesSummary count={data?.changesSinceLastSync} testID="text-sync-changes" />

      <View style={styles.tabs}>
        {(['grades', 'assignments', 'documents', 'runs'] as const).map((tab) => (
          <TouchableOpacity
            key={tab}
            style={[styles.tab, activeTab === tab && styles.tabActive]}
            onPress={() => setActiveTab(tab)}
          >
            <Text style={[styles.tabText, activeTab === tab && styles.tabTextActive]}>
              {tab === 'grades'
                ? 'Grades'
                : tab === 'assignments'
                  ? 'Assignments'
                  : tab === 'documents'
                    ? 'Docs'
                    : 'History'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* No data at all: blocking error box replaces the content. */}
      {error && data === null && (
        <View style={styles.errorBox} testID="dashboard-error">
          <Text style={styles.error}>{error}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={() => void load()}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Stale data available: slim dismissible banner, content stays visible. */}
      {error && data !== null && (
        <View style={[styles.errorBox, styles.errorBanner]} testID="dashboard-error-banner">
          <Text style={styles.error} numberOfLines={2}>
            {error}
          </Text>
          <TouchableOpacity onPress={() => setError(null)} testID="dashboard-error-dismiss">
            <Text style={styles.dismissText}>Dismiss</Text>
          </TouchableOpacity>
        </View>
      )}

      {data !== null && activeTab === 'assignments' && (
        <SectionList
          sections={groupAssignmentsByStatus(data?.assignments ?? [])}
          keyExtractor={(item) => item._id}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionHeader}>{section.title}</Text>
          )}
          renderItem={({ item }) => {
            const course = item.courseExternalId
              ? (data?.grades ?? []).find((g) => g.courseExternalId === item.courseExternalId)
              : undefined;
            const fullAssignment = course?.assignments.find(
              (a) => a.externalId === item.assignmentExternalId
            );
            const isTappable = course != null && fullAssignment != null;
            return (
              <TouchableOpacity
                style={styles.card}
                activeOpacity={isTappable ? 0.7 : 1}
                onPress={() => {
                  if (isTappable) onOpenAssignmentFromTab(fullAssignment, course);
                }}
              >
                <View style={styles.cardRow}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={[styles.statusBadge, statusColor(item.status ?? '')]}>
                    {item.status ?? 'unknown'}
                  </Text>
                  {isTappable && <Text style={styles.chevron}>›</Text>}
                </View>
                <SyncChangeMark mark={item} testID="mark-assignment-sync-change" />
                {item.courseName && <Text style={styles.cardSub}>{item.courseName}</Text>}
                {item.dueAt && <Text style={styles.cardSub}>Due: {formatDate(item.dueAt)}</Text>}
              </TouchableOpacity>
            );
          }}
        />
      )}

      {data !== null && activeTab === 'grades' && (
        <SectionList
          sections={[{ title: 'Grades', data: [...(data?.grades ?? [])] }]}
          keyExtractor={(item) => item.courseExternalId}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
          ListHeaderComponent={
            data?.overallGPA != null ? (
              <View style={styles.gpaCard} testID="gpa-header">
                <Text style={styles.gpaLabel}>Overall</Text>
                <Text style={styles.gpaValue}>{data.overallGPA.toFixed(1)}</Text>
              </View>
            ) : null
          }
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionHeader}>{section.title}</Text>
          )}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.card}
              onPress={() => onOpenCourse(item)}
              testID="card-course"
            >
              <View style={styles.cardRow}>
                <Text style={styles.cardTitle} testID="text-course-name">
                  {item.courseName}
                </Text>
                <Text style={styles.gradeBadge} testID="text-course-grade">
                  {item.letterGrade ??
                    (item.officialGrade != null ? `${item.officialGrade.toFixed(1)}%` : 'N/A')}
                </Text>
                <Text style={styles.chevron}>›</Text>
              </View>
              <SyncChangeMark mark={item} testID="mark-course-sync-change" />
              <Text style={styles.cardSub}>
                {item.gradedAssignments}/{item.totalAssignments} graded
                {item.missingAssignments > 0 && (
                  <Text
                    style={styles.missingCount}
                  >{`  ·  ${item.missingAssignments} missing`}</Text>
                )}
              </Text>
            </TouchableOpacity>
          )}
        />
      )}

      {data !== null && activeTab === 'documents' && (
        <SectionList
          sections={documentSections(data.materials)}
          keyExtractor={(item) => item.externalId}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
          ListEmptyComponent={
            <Text style={styles.emptyDocs} testID="dashboard-documents-empty">
              No materials found for this student.
            </Text>
          }
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionHeader}>{section.title}</Text>
          )}
          renderItem={({ item }) => {
            const href = item.downloadUrl ?? item.url;
            const expanded = expandedDocId === item.externalId;
            return (
              <TouchableOpacity
                style={styles.card}
                testID="dashboard-document-item"
                onPress={() => {
                  if (href != null && href !== '') {
                    void openURL(href);
                    return;
                  }
                  if (item.extractedText != null && item.extractedText !== '') {
                    setExpandedDocId(expanded ? null : item.externalId);
                  }
                }}
              >
                <View style={styles.cardRow}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={styles.statusBadge}>{item.type}</Text>
                </View>
                {item.fileName != null && item.fileName !== '' ? (
                  <Text style={styles.cardSub}>{item.fileName}</Text>
                ) : null}
                {item.linkAccessibility === 'authenticated' ? (
                  <Text style={styles.cardSub}>Needs school login</Text>
                ) : null}
                {item.extractedText != null && item.extractedText !== '' ? (
                  <Text style={styles.cardSub} numberOfLines={expanded ? undefined : 3}>
                    {item.extractedText}
                  </Text>
                ) : null}
              </TouchableOpacity>
            );
          }}
        />
      )}

      {data !== null && activeTab === 'runs' && (
        <SectionList
          sections={[{ title: 'Recent Syncs', data: data?.recentRuns ?? [] }]}
          keyExtractor={(item) => item._id}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionHeader}>{section.title}</Text>
          )}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.cardRow}>
                <Text style={styles.cardTitle}>{item.provider}</Text>
                <Text style={[styles.statusBadge, runStatusColor(item.status)]}>{item.status}</Text>
              </View>
              <Text style={styles.cardSub}>{formatDate(item.startedAt)}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

function documentSections(
  materials: IStudentMaterialsResponse
): Array<{ title: string; data: ICourseMaterial[] }> {
  return materials.courses
    .filter((course) => course.materials.length > 0)
    .map((course) => ({ title: course.courseName, data: [...course.materials] }));
}

function groupAssignmentsByStatus(
  items: IAssignmentItem[]
): Array<{ title: string; data: IAssignmentItem[] }> {
  const missing = items.filter((a) => a.status === 'missing');
  const upcoming = items.filter(
    (a) => a.status !== 'missing' && (!a.dueAt || new Date(a.dueAt) > new Date())
  );
  const past = items.filter(
    (a) => a.status !== 'missing' && a.dueAt && new Date(a.dueAt) <= new Date()
  );
  return [
    ...(missing.length > 0 ? [{ title: 'Missing', data: missing }] : []),
    ...(upcoming.length > 0 ? [{ title: 'Upcoming', data: upcoming }] : []),
    ...(past.length > 0 ? [{ title: 'Past', data: past }] : []),
  ];
}

function runStatusColor(status: string): { color: string } {
  // Server run statuses: started/uploaded are in-flight, committed is the
  // terminal success state, failed is the only true failure.
  if (status === 'success' || status === 'committed') return { color: '#28a745' };
  if (status === 'failed') return { color: '#dc3545' };
  return { color: '#6c757d' };
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    padding: 16,
    gap: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#dee2e6',
  },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: { color: '#4361ee', fontSize: 17 },
  title: { flex: 1, fontSize: 18, fontWeight: '700', color: '#1a1a2e' },
  headerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  historyBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#4361ee',
  },
  historyText: { color: '#4361ee', fontWeight: '600', fontSize: 14 },
  syncBtn: {
    backgroundColor: '#4361ee',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  syncText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#dee2e6',
  },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: '#4361ee' },
  tabText: { color: '#6c757d', fontWeight: '500', fontSize: 13 },
  tabTextActive: { color: '#4361ee', fontWeight: '700' },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6c757d',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#f8f9fa',
    textTransform: 'uppercase',
  },
  card: {
    backgroundColor: '#fff',
    marginHorizontal: 16,
    marginVertical: 4,
    borderRadius: 10,
    padding: 14,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  cardRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { flex: 1, fontSize: 15, fontWeight: '600', color: '#1a1a2e', marginRight: 8 },
  cardSub: { fontSize: 13, color: '#6c757d', marginTop: 3 },
  sourceLine: { fontSize: 15, fontWeight: '600', color: '#1a1a2e', marginTop: 2 },
  manageLink: { fontSize: 14, color: '#4361ee', fontWeight: '600', marginTop: 8 },
  statusBadge: { fontSize: 12, fontWeight: '600' },
  gradeBadge: { fontSize: 16, fontWeight: '700', color: '#4361ee' },
  chevron: { color: '#adb5bd', fontSize: 22, marginLeft: 8 },
  missingCount: { color: '#dc3545' },
  error: { color: '#dc3545', flex: 1 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff5f5',
    borderColor: '#f5c2c7',
    borderWidth: 1,
    borderRadius: 10,
    margin: 16,
    padding: 12,
    gap: 12,
  },
  retryButton: {
    backgroundColor: '#4361ee',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  errorBanner: { marginVertical: 6, paddingVertical: 6 },
  dismissText: { color: '#4361ee', fontWeight: '600', fontSize: 13 },
  gpaCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#4361ee',
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 12,
    padding: 16,
  },
  gpaLabel: { color: '#dbe2ff', fontSize: 14, fontWeight: '600' },
  gpaValue: { color: '#fff', fontSize: 24, fontWeight: '700' },
  emptyDocs: {
    fontSize: 14,
    color: '#6c757d',
    textAlign: 'center',
    marginTop: 32,
    paddingHorizontal: 24,
  },
});
