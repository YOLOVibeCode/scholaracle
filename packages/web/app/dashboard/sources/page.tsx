'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import type { IHouseholdChildSource, IHouseholdChildSources } from '@scholaracle/contracts';
import { Plug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { householdApi } from '@/lib/api/household';
import { useAsyncData } from '@/lib/hooks';
import { ErrorDisplay } from '@/components/common';
import { formatDataAge } from '@/lib/formatDataAge';
import { ConnectSourceWizard } from '@/components/dashboard/students/ConnectSourceWizard';
import { ReconciliationCard } from '@/components/dashboard/integrations/ReconciliationCard';
import { SelfHostedScraperCard } from '@/components/dashboard/integrations/SelfHostedScraperCard';

function sourceInKind(
  sources: readonly IHouseholdChildSource[],
  kind: IHouseholdChildSource['kind']
): readonly IHouseholdChildSource[] {
  return sources.filter((s) => s.kind === kind);
}

function SourceCell({ sources }: { sources: readonly IHouseholdChildSource[] }) {
  if (sources.length === 0) {
    return <span className="text-sm text-muted-foreground">—</span>;
  }
  return (
    <ul className="space-y-1">
      {sources.map((source) => (
        <li key={source.sourceId} data-testid={`source-cell-${source.sourceId}`}>
          <div className="text-sm font-medium">{source.displayName}</div>
          <div className="text-xs text-muted-foreground">
            {formatDataAge(source.lastSuccessAt)}
            {source.lastSyncedByName ? ` · ${source.lastSyncedByName}` : ''}
          </div>
          {source.needsSignIn ? (
            <div className="text-xs font-medium text-amber-700 dark:text-amber-400">
              Needs sign-in on a phone
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ChildRow({
  child,
  onConnect,
}: {
  child: IHouseholdChildSources;
  onConnect: (studentId: string) => void;
}) {
  return (
    <tr data-testid={`sources-child-${child.studentId}`}>
      <th scope="row" className="align-top px-3 py-3 text-left">
        <Link
          href={`/dashboard/students/${child.studentId}?tab=sources`}
          className="font-medium hover:underline"
        >
          {child.name}
        </Link>
        {child.canManage && (
          <div className="mt-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onConnect(child.studentId)}
              data-testid={`button-connect-${child.studentId}`}
            >
              Connect source
            </Button>
          </div>
        )}
      </th>
      <td className="align-top px-3 py-3">
        <SourceCell sources={sourceInKind(child.sources, 'gradebook')} />
      </td>
      <td className="align-top px-3 py-3">
        <SourceCell sources={sourceInKind(child.sources, 'school_messages')} />
      </td>
    </tr>
  );
}

export default function SourcesPage() {
  const { data, isLoading, error, retry, refresh } = useAsyncData(() => householdApi.getSources(), {
    retryCount: 2,
    retryDelay: 1000,
  });
  const [connectStudentId, setConnectStudentId] = useState<string | null>(null);

  const handleConnected = useCallback(() => {
    setConnectStudentId(null);
    refresh();
  }, [refresh]);

  return (
    <div className="space-y-6" data-testid="sources-page">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Sources</h1>
        <p className="text-muted-foreground">
          Where each child&apos;s grades and school messages come from, and how old that data is.
        </p>
      </div>

      {isLoading && (
        <Card>
          <CardContent className="pt-6">
            <div className="h-24 animate-pulse rounded bg-muted" />
          </CardContent>
        </Card>
      )}
      {error && !isLoading && (
        <Card>
          <CardContent className="pt-6">
            <ErrorDisplay error={error} title="Failed to load sources" onRetry={retry} />
          </CardContent>
        </Card>
      )}
      {!isLoading && !error && data && (
        <>
          {data.children.length === 0 ? (
            <Card data-testid="sources-empty">
              <CardContent className="pt-6 text-sm text-muted-foreground">
                No children are shared with you yet.
              </CardContent>
            </Card>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[36rem] text-sm" data-testid="sources-grid">
                <thead className="border-b bg-muted/40">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left font-medium">
                      Child
                    </th>
                    <th scope="col" className="px-3 py-2 text-left font-medium">
                      Gradebook
                    </th>
                    <th scope="col" className="px-3 py-2 text-left font-medium">
                      School messages
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.children.map((child) => (
                    <ChildRow
                      key={child.studentId}
                      child={child}
                      onConnect={setConnectStudentId}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <Card data-testid="sources-logins">
            <CardHeader>
              <CardTitle className="text-base">Logins</CardTitle>
              <CardDescription>Portal accounts that read the children you can see.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.logins.length === 0 ? (
                <p className="text-sm text-muted-foreground">No portal logins yet.</p>
              ) : (
                <ul className="space-y-2">
                  {data.logins.map((login) => (
                    <li key={login.portalAccountId} data-testid={`login-${login.portalAccountId}`}>
                      <span className="font-medium">{login.displayName}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        — {login.children.map((c) => c.name).join(', ')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <ReconciliationCard />
      <SelfHostedScraperCard />

      <p className="text-xs text-muted-foreground">
        <Plug className="mr-1 inline h-3 w-3" />
        Provider settings still live on the{' '}
        <Link href="/dashboard/integrations" className="underline-offset-4 hover:underline">
          Integrations
        </Link>{' '}
        page.
      </p>

      {connectStudentId && (
        <ConnectSourceWizard
          open
          studentId={connectStudentId}
          onClose={() => setConnectStudentId(null)}
          onConnected={handleConnected}
        />
      )}
    </div>
  );
}
