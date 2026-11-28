'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Key, Link2, Plug, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { sourceDisplayName } from '@scholaracle/contracts';
import { sourcesApi, type IDataSource } from '@/lib/api/sources';
import { sharingApi } from '@/lib/api/sharing';
import { formatDataAge } from '@/lib/formatDataAge';
import { SyncHistorySheet } from './SyncHistorySheet';
import { SourceCredentialsSheet } from './SourceCredentialsSheet';
import { ConnectToIntegrationSheet } from '@/components/dashboard/integrations/ConnectToIntegrationSheet';

const DATA_KIND_LABELS: Record<string, string> = {
  grades: 'Grades',
  assignments: 'Assignments',
  calendar: 'Calendar',
  events: 'Calendar',
  messages: 'School messages',
  posts: 'School messages',
  materials: 'Materials',
};

export interface StudentDataSourcesTabProps {
  studentId: string;
  onConnectSource?: () => void;
  /** Owner and admin connect portals and edit credentials; members only look (sharing-spec §4.2). */
  canManageSources?: boolean;
}

export function StudentDataSourcesTab({
  studentId,
  onConnectSource,
  canManageSources = true,
}: StudentDataSourcesTabProps) {
  const [sources, setSources] = useState<readonly IDataSource[]>([]);
  const [viewerNames, setViewerNames] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(true);
  const [openRunSourceId, setOpenRunSourceId] = useState<string | null>(null);
  const [credentialsSource, setCredentialsSource] = useState<IDataSource | null>(null);
  const [connectToIntegrationOpen, setConnectToIntegrationOpen] = useState(false);

  const loadSources = useCallback(async () => {
    setLoading(true);
    const [list, people] = await Promise.all([
      sourcesApi.listForStudent(studentId),
      sharingApi.listPeople(studentId).catch(() => []),
    ]);
    setSources(list);
    setViewerNames(
      people
        .filter((p) => p.status === 'accepted' || p.isOwner)
        .map((p) => p.name ?? p.email ?? 'Someone')
    );
    setLoading(false);
  }, [studentId]);

  useEffect(() => {
    queueMicrotask(() => loadSources());
  }, [loadSources]);

  if (loading) {
    return (
      <div className="text-center py-8 text-gray-600 dark:text-gray-400" data-testid="loading-sources">
        Loading sources...
      </div>
    );
  }

  const linkedSourceIds = sources.map((s) => s.id);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Connected Sources</h2>
        {canManageSources && (
          <div className="flex flex-wrap gap-2" data-testid="sources-actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConnectToIntegrationOpen(true)}
              data-testid="button-connect-to-integration"
            >
              <Plug className="mr-2 h-4 w-4" />
              Connect to existing integration
            </Button>
            <Button
              type="button"
              onClick={onConnectSource}
              data-testid="button-connect-source"
            >
              <Plus className="mr-2 h-4 w-4" />
              Connect New Source
            </Button>
          </div>
        )}
      </div>

      {sources.length === 0 ? (
        <Card data-testid="empty-sources">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Link2 className="h-12 w-12 text-gray-400 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No data sources connected</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-4 text-center">
              {canManageSources
                ? 'Connect an LMS (Canvas, Skyward, etc.) so we can sync grades and assignments.'
                : 'The owner or an admin can connect a portal so grades and assignments sync.'}
            </p>
            {canManageSources && (
              <Button type="button" onClick={onConnectSource} data-testid="button-connect-source">
                <Plus className="mr-2 h-4 w-4" />
                Connect New Source
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3" data-testid="sources-list">
          {sources.map((source) => (
            <Card key={source.id} data-testid={`source-${source.id}`}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-base">{source.displayName}</CardTitle>
                    <CardDescription data-testid={`source-desc-${source.id}`}>
                      {source.provider} · {source.schedule.replace('_', ' ')} ·{' '}
                      {source.lastSuccessAt || source.lastSuccess
                        ? `Last sync: ${new Date(
                            source.lastSuccessAt ?? source.lastSuccess!
                          ).toLocaleString()}`
                        : 'No sync yet'}
                    </CardDescription>
                  </div>
                  <span
                    className={`inline-block w-2 h-2 rounded-full ${
                      source.status === 'active' ? 'bg-green-500' : source.status === 'error' ? 'bg-red-500' : 'bg-gray-400'
                    }`}
                    aria-label={source.status}
                  />
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="flex flex-wrap gap-2 mb-2">
                  {source.dataTypes.map((t) => (
                    <span key={t} className="text-xs px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-800">
                      {t}
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canManageSources && (
                    <Button variant="outline" size="sm" asChild>
                      <Link
                        href={`/dashboard/integrations/${source.id}`}
                        data-testid={`link-integration-${source.id}`}
                      >
                        View in Integrations
                      </Link>
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() => setOpenRunSourceId(source.id)}
                    data-testid={`button-view-runs-${source.id}`}
                  >
                    View Runs
                  </Button>
                  {canManageSources && (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() => setCredentialsSource(source)}
                      data-testid={`button-credentials-${source.id}`}
                    >
                      <Key className="h-3.5 w-3.5 mr-1" />
                      {source.hasCredentials ? 'Update credentials' : 'Add credentials'}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {sources.length > 0 && (
        <Card data-testid="where-this-comes-from">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Where this comes from</CardTitle>
            <CardDescription>
              Each kind of data, its portal, how old it is, and who can see this child.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {(['grades', 'assignments', 'calendar', 'messages'] as const).map((kind) => {
              const matching = sources.filter((s) =>
                kind === 'messages'
                  ? s.dataTypes.some((t) => t === 'messages' || t === 'posts') ||
                    s.provider === 'parent-square' ||
                    s.provider === 'parentsquare'
                  : s.dataTypes.includes(kind) || (kind === 'calendar' && s.dataTypes.includes('events'))
              );
              if (matching.length === 0) return null;
              return (
                <div key={kind} data-testid={`provenance-${kind}`}>
                  <div className="text-sm font-medium">{DATA_KIND_LABELS[kind] ?? kind}</div>
                  <ul className="mt-1 space-y-0.5 text-sm text-muted-foreground">
                    {matching.map((s) => (
                      <li key={`${kind}-${s.id}`}>
                        {sourceDisplayName(s.provider)} ·{' '}
                        {formatDataAge(s.lastSuccessAt ?? s.lastSuccess)}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {viewerNames.length > 0 && (
              <p className="text-sm" data-testid="provenance-viewers">
                Who sees this child: {viewerNames.join(', ')}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {sources.length > 0 && (
        <div className="text-right">
          <Link
            href={`/dashboard/students/${studentId}/runs`}
            className="text-sm text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
          >
            View all sync runs →
          </Link>
        </div>
      )}

      {openRunSourceId && (
        <SyncHistorySheet
          studentId={studentId}
          sourceId={openRunSourceId}
          onClose={() => setOpenRunSourceId(null)}
          onSyncDone={() => void loadSources()}
        />
      )}
      {credentialsSource && (
        <SourceCredentialsSheet
          open={Boolean(credentialsSource)}
          studentId={studentId}
          sourceId={credentialsSource.id}
          displayName={credentialsSource.displayName}
          onClose={() => setCredentialsSource(null)}
          onSaved={() => void loadSources()}
        />
      )}
      <ConnectToIntegrationSheet
        open={connectToIntegrationOpen}
        studentId={studentId}
        linkedSourceIds={linkedSourceIds}
        onClose={() => setConnectToIntegrationOpen(false)}
        onConnected={() => void loadSources()}
      />
    </div>
  );
}
