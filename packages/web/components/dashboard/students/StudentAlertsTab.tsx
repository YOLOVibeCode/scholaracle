'use client';

import { useCallback, useEffect, useState } from 'react';
import type { StudentAccess } from '@scholaracle/contracts';
import { Bell, CheckCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { studentsApi, type IStudentAlert } from '@/lib/api/students';
import type { ISessionUser } from '@/lib/auth/sessionUser';
import { Badge } from '@/components/ui/badge';
import { MyChildAlertsCard } from './MyChildAlertsCard';
import { RecentMessagesCard } from './RecentMessagesCard';
import { TermSummaryCard } from './TermSummaryCard';

const severityColors: Record<string, string> = {
  critical: 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-200',
  warning: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-200',
  info: 'bg-blue-100 text-blue-800 dark:bg-blue-900/20 dark:text-blue-200',
  positive: 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-200',
};

export interface StudentAlertsTabProps {
  studentId: string;
  studentName: string;
  /** The viewer's access; until it is known, the "How you hear" card is not shown. */
  access?: StudentAccess;
  /** The signed-in user, to find their own alert settings. */
  viewer: ISessionUser | null;
}

/**
 * A child's Alerts tab: how the signed-in adult hears about this child (their own settings,
 * owner or shared adult alike), the latest messages about the child sent to them, then the
 * child's recent alerts.
 */
export function StudentAlertsTab({
  studentId,
  studentName,
  access,
  viewer,
}: StudentAlertsTabProps) {
  const [alerts, setAlerts] = useState<readonly IStudentAlert[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    const list = await studentsApi.getAlerts(studentId);
    setAlerts(list);
    setLoading(false);
  }, [studentId]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  const handleAcknowledge = async (id: string) => {
    const { alertsApi } = await import('@/lib/api/alerts');
    await alertsApi.acknowledge(id);
    void loadAlerts();
  };

  return (
    <div className="space-y-6">
      {access !== undefined && (
        <MyChildAlertsCard
          studentId={studentId}
          studentName={studentName}
          access={access}
          viewer={viewer}
        />
      )}

      {(access === 'owner' || access === 'admin') && (
        <TermSummaryCard studentId={studentId} studentName={studentName} />
      )}

      <RecentMessagesCard studentId={studentId} studentName={studentName} />

      <div>
        <h3 className="text-lg font-semibold mb-2">Recent alerts</h3>
        {loading ? (
          <div
            className="text-center py-8 text-gray-600 dark:text-gray-400"
            data-testid="loading-alerts"
          >
            Loading alerts...
          </div>
        ) : alerts.length === 0 ? (
          <Card data-testid="empty-alerts">
            <CardContent className="flex flex-col items-center justify-center py-8">
              <Bell className="h-10 w-10 text-gray-400 mb-2" />
              <p className="text-sm text-gray-600 dark:text-gray-400">
                No alerts for this student.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2" data-testid="student-alerts-list">
            {alerts.map((alert) => (
              <Card key={alert.id}>
                <CardHeader className="py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm">{alert.type.replace(/_/g, ' ')}</CardTitle>
                      <CardDescription>{alert.message}</CardDescription>
                      <Badge
                        className={severityColors[alert.severity] ?? severityColors.info}
                        variant="secondary"
                      >
                        {alert.severity}
                      </Badge>
                    </div>
                    {!alert.acknowledged && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleAcknowledge(alert.id)}
                        data-testid="button-acknowledge"
                      >
                        <CheckCircle className="mr-1 h-3 w-3" />
                        Acknowledge
                      </Button>
                    )}
                  </div>
                </CardHeader>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
