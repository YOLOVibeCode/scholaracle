'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import type { StudentAccess } from '@scholaracle/contracts';
import { ArrowLeft, LayoutDashboard, ListTodo, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ActionBoard } from '@/components/dashboard/students/ActionBoard';
import { studentsApi, type IStudent } from '@/lib/api/students';
import { getSessionUser, type ISessionUser } from '@/lib/auth/sessionUser';
import { canEditStudent, canManagePeople, canManageSources } from '@/lib/sharing/access';
import { StudentOverviewTab } from '@/components/dashboard/students/StudentOverviewTab';
import { StudentDataSourcesTab } from '@/components/dashboard/students/StudentDataSourcesTab';
import { StudentAlertsTab } from '@/components/dashboard/students/StudentAlertsTab';
import { StudentActivityTab } from '@/components/dashboard/students/StudentActivityTab';
import { StudentGradesTab } from '@/components/dashboard/students/StudentGradesTab';
import { ConnectSourceWizard } from '@/components/dashboard/students/ConnectSourceWizard';
import { FamilyCard } from '@/components/dashboard/sharing/FamilyCard';
import { ShareDialog } from '@/components/dashboard/sharing/ShareDialog';
import { SharedWithYouLine } from '@/components/dashboard/sharing/SharedWithYouLine';
import { StudentDocumentsTab } from '@/components/dashboard/students/StudentDocumentsTab';
import { StudentTrendsTab } from '@/components/dashboard/students/StudentTrendsTab';
import { StudentSchoolMessagesTab } from '@/components/dashboard/students/StudentSchoolMessagesTab';

type TabId =
  | 'overview'
  | 'sources'
  | 'alerts'
  | 'activity'
  | 'grades'
  | 'documents'
  | 'messages'
  | 'parents'
  | 'trends';

const VALID_TABS: TabId[] = [
  'overview',
  'sources',
  'alerts',
  'activity',
  'grades',
  'documents',
  'messages',
  'parents',
  'trends',
];

/**
 * `?board=<bucket>` (reminder texts: `?board=needs_attention#action-board`) opens the tab with
 * the action board and scrolls to it. The query is what counts: a `#fragment` does not survive a
 * sign-in, and the board renders after the page has loaded.
 */
const BOARD_BUCKETS: readonly string[] = [
  'needs_attention',
  'due_soon',
  'in_progress',
  'recently_graded',
  'caught_up',
];
const ACTION_BOARD_ELEMENT_ID = 'action-board';
const ACTION_BOARD_TAB: TabId = 'overview';

/** Tab ids stay stable (`?tab=parents`, `data-testid="tab-parents"`); only the label changed. */
const TAB_LABELS: Record<TabId, string> = {
  overview: 'Overview',
  sources: 'Data Sources',
  alerts: 'Alerts',
  activity: 'Activity',
  grades: 'Grades',
  documents: 'Documents',
  messages: 'School messages',
  parents: 'Family & guardians',
  trends: 'Trends',
};

export default function EditStudentPage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const studentId = params.id as string;

  const [student, setStudent] = useState<IStudent | null>(null);
  const [name, setName] = useState('');
  const [grade, setGrade] = useState('');
  const [studentIdField, setStudentIdField] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [connectWizardOpen, setConnectWizardOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [familyRefresh, setFamilyRefresh] = useState(0);
  const [viewer, setViewer] = useState<ISessionUser | null>(null);

  // Unknown until the student has loaded: every role-gated control stays hidden until then,
  // so a member never sees owner controls flash (sharing-spec §4.2).
  const access: StudentAccess | undefined = student?.access;
  const mayEdit = access !== undefined && canEditStudent(access);
  const maySources = access !== undefined && canManageSources(access);
  const mayShare = access !== undefined && canManagePeople(access);
  const invitedBy = student?.invitedBy;
  const ownerName =
    invitedBy && student && invitedBy.userId === student.userId ? invitedBy.name : undefined;

  useEffect(() => {
    setViewer(getSessionUser());
  }, []);

  // Only the latest load may change the page. The student can be loaded more than once at a
  // time (the dev server mounts the page twice, connecting a source reloads it), and an answer
  // that arrives late must not put the stored name back over what the parent is typing.
  const latestLoad = useRef(0);

  const loadStudent = useCallback(async () => {
    if (!studentId) return;
    const load = ++latestLoad.current;
    const isLatest = (): boolean => load === latestLoad.current;
    setIsLoading(true);
    try {
      const data = await studentsApi.getById(studentId);
      if (!isLatest()) return;
      if (data) {
        setStudent(data);
        setName(data.name);
        setGrade(data.grade ?? '');
        setStudentIdField(data.studentId ?? data.school ?? '');
      } else {
        setError('Student not found');
      }
    } catch (err) {
      if (!isLatest()) return;
      setError(err instanceof Error ? err.message : 'Failed to load student');
    } finally {
      if (isLatest()) setIsLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    void loadStudent();
  }, [loadStudent]);

  const board = searchParams.get('board');
  const wantsBoard = board !== null && BOARD_BUCKETS.includes(board);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (wantsBoard) {
      setActiveTab(ACTION_BOARD_TAB);
    } else if (tab && (VALID_TABS as readonly string[]).includes(tab)) {
      setActiveTab(tab as TabId);
    }
  }, [searchParams, wantsBoard]);

  // Once the student has loaded and the board's tab is showing, bring the board into view.
  const scrolledToBoard = useRef(false);
  useEffect(() => {
    if (!wantsBoard || isLoading || activeTab !== ACTION_BOARD_TAB || scrolledToBoard.current) {
      return;
    }
    const element = document.getElementById(ACTION_BOARD_ELEMENT_ID);
    if (element) {
      scrolledToBoard.current = true;
      element.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [wantsBoard, isLoading, activeTab]);

  const setActiveTabWithUrl = (tab: TabId) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams.toString());
    next.set('tab', tab);
    // The board link has done its job; left in, it would pull the page back to the board's tab.
    next.delete('board');
    router.replace(`/dashboard/students/${studentId}?${next.toString()}`, { scroll: false });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsSaving(true);
    try {
      const result = await studentsApi.update(studentId, {
        name,
        grade: grade || undefined,
        studentId: studentIdField || undefined,
      });
      if (result) {
        setStudent(result);
        router.push('/dashboard/students');
      } else {
        setError('Failed to update student');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="text-center py-12 text-gray-600 dark:text-gray-400">Loading student...</div>
      </div>
    );
  }

  if (error && !student) {
    return (
      <div className="space-y-6">
        <div className="text-center py-12">
          <p className="text-red-600 dark:text-red-400">{error}</p>
          <Button variant="outline" className="mt-4" asChild>
            <Link href="/dashboard/students">Back to Students</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* On a phone the buttons go to a line of their own: a row that cannot wrap is wider than
          the screen, and the tabs and cards below scroll sideways with it. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3" data-testid="student-header">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/dashboard/students" data-testid="back-link">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div className="min-w-0 grow basis-48" data-testid="student-header-title">
          <h1 className="break-words text-3xl font-bold tracking-tight">
            {student?.name ?? 'Student'}
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            {student?.grade
              ? `Grade ${student.grade}`
              : mayEdit
                ? 'Update student information'
                : 'Student information'}
          </p>
          <SharedWithYouLine access={student?.access} sharedByName={invitedBy?.name} />
        </div>
        <div
          className="flex flex-wrap items-center gap-2 sm:gap-4"
          data-testid="student-header-actions"
        >
          {mayShare && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShareOpen(true)}
              data-testid="button-share-student"
            >
              <UserPlus className="mr-2 h-4 w-4" />
              Share
            </Button>
          )}
          <Button variant="outline" size="sm" asChild data-testid="button-workflow">
            <Link href={`/dashboard/students/${studentId}/workflow`}>
              <ListTodo className="mr-2 h-4 w-4" />
              Workflow
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild data-testid="button-view-as-student">
            <Link href={`/dashboard/students/${studentId}/view`}>
              <LayoutDashboard className="mr-2 h-4 w-4" />
              View as student
            </Link>
          </Button>
        </div>
      </div>

      <div role="tablist" aria-label="Student sections" className="flex flex-wrap gap-2" data-testid="student-tabs">
        {VALID_TABS.map((tabId) => {
          const isActive = activeTab === tabId;
          const panelId = `tabpanel-${tabId}`;
          const tabIdAttr = `tab-${tabId}`;
          return (
            <button
              key={tabId}
              id={tabIdAttr}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={panelId}
              data-testid={`tab-${tabId}`}
              className={`px-3 py-2 rounded border transition-colors ${
                isActive
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background hover:bg-muted/50'
              }`}
              onClick={() => setActiveTabWithUrl(tabId)}
            >
              {TAB_LABELS[tabId]}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && (
        <div
          id="tabpanel-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
          className="space-y-6"
        >
          <Card
            id={ACTION_BOARD_ELEMENT_ID}
            className="scroll-mt-20"
            data-testid="student-action-board"
          >
            <CardHeader>
              <CardTitle>Action board</CardTitle>
              <CardDescription>What needs attention, what is due soon, what is in progress</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionBoard studentId={studentId} />
            </CardContent>
          </Card>
          <StudentOverviewTab
            studentId={studentId}
            student={student}
            name={name}
            grade={grade}
            studentIdField={studentIdField}
            error={error}
            isSaving={isSaving}
            readOnly={!mayEdit}
            onNameChange={setName}
            onGradeChange={setGrade}
            onStudentIdFieldChange={setStudentIdField}
            onSubmit={handleSubmit}
            onCancel={() => router.push('/dashboard/students')}
          />
        </div>
      )}

      {activeTab === 'sources' && (
        <div id="tabpanel-sources" role="tabpanel" aria-labelledby="tab-sources">
          <StudentDataSourcesTab
            studentId={studentId}
            canManageSources={maySources}
            onConnectSource={maySources ? () => setConnectWizardOpen(true) : undefined}
          />
        </div>
      )}

      {activeTab === 'alerts' && (
        <div id="tabpanel-alerts" role="tabpanel" aria-labelledby="tab-alerts">
          <StudentAlertsTab
            studentId={studentId}
            studentName={student?.name ?? 'this student'}
            access={access}
            viewer={viewer}
          />
        </div>
      )}

      {activeTab === 'activity' && (
        <div id="tabpanel-activity" role="tabpanel" aria-labelledby="tab-activity">
          <StudentActivityTab studentId={studentId} />
        </div>
      )}

      {activeTab === 'grades' && (
        <div id="tabpanel-grades" role="tabpanel" aria-labelledby="tab-grades">
          <StudentGradesTab studentId={studentId} />
        </div>
      )}

      {activeTab === 'documents' && (
        <div id="tabpanel-documents" role="tabpanel" aria-labelledby="tab-documents">
          <StudentDocumentsTab studentId={studentId} />
        </div>
      )}

      {activeTab === 'messages' && (
        <div id="tabpanel-messages" role="tabpanel" aria-labelledby="tab-messages">
          <StudentSchoolMessagesTab studentId={studentId} />
        </div>
      )}

      {activeTab === 'parents' && student && access !== undefined && (
        <div id="tabpanel-parents" role="tabpanel" aria-labelledby="tab-parents">
          <FamilyCard
            studentId={studentId}
            studentName={student.name}
            access={access}
            viewer={viewer}
            ownerName={ownerName}
            refreshToken={familyRefresh}
            onShare={mayShare ? () => setShareOpen(true) : undefined}
            onOpenMyAlerts={() => setActiveTabWithUrl('alerts')}
            onLeft={() => router.push('/dashboard/students')}
          />
        </div>
      )}

      {activeTab === 'trends' && (
        <div id="tabpanel-trends" role="tabpanel" aria-labelledby="tab-trends">
          <StudentTrendsTab studentId={studentId} />
        </div>
      )}

      {maySources && (
        <ConnectSourceWizard
          open={connectWizardOpen}
          studentId={studentId}
          onClose={() => setConnectWizardOpen(false)}
          onConnected={loadStudent}
        />
      )}

      {mayShare && (
        <ShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          defaultStudentIds={[studentId]}
          onSent={() => setFamilyRefresh((n) => n + 1)}
        />
      )}
    </div>
  );
}
