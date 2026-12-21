'use client';

import { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import {
  studentsApi,
  type ITermSummaryPreviewMessage,
  type ITermSummaryView,
  type TermSummaryTextStyle,
} from '@/lib/api/students';

export interface ITermSummaryCardProps {
  readonly studentId: string;
  readonly studentName: string;
}

const STYLES: readonly { value: TermSummaryTextStyle; label: string; hint: string }[] = [
  {
    value: 'movers',
    label: 'Only classes that moved 10 points or more',
    hint: 'Short and quiet when nothing changed. The email always lists every class.',
  },
  {
    value: 'all',
    label: 'Every class',
    hint: 'One text holds about 100 characters, so a long list is cut short; the email has them all.',
  },
];

/**
 * "End-of-term summaries": whether this child's adults are told when a grading period closes
 * (and when semester, exam and final marks are posted), and how much the text lists. Owner and
 * admins only. The preview shows the words and sends nothing.
 */
export function TermSummaryCard({ studentId, studentName }: ITermSummaryCardProps) {
  const [settings, setSettings] = useState<ITermSummaryView | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<readonly ITermSummaryPreviewMessage[] | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void studentsApi.getById(studentId).then((s) => {
      if (isCurrent) setSettings(s?.termSummary ?? { enabled: true, textStyle: 'movers' });
    });
    return () => {
      isCurrent = false;
    };
  }, [studentId]);

  const save = async (patch: { enabled?: boolean; textStyle?: TermSummaryTextStyle }) => {
    setSaving(true);
    setError(null);
    try {
      setSettings(await studentsApi.setTermSummary(studentId, patch));
      setPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const showPreview = async () => {
    setError(null);
    try {
      setPreview(await studentsApi.previewTermSummary(studentId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The preview did not load. Try again.');
    }
  };

  if (!settings) return null;

  return (
    <Card data-testid="term-summary-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <GraduationCap className="h-4 w-4" />
          End-of-term summaries
        </CardTitle>
        <CardDescription>
          When {studentName}&apos;s school closes a grading period, and again when semester, exam
          and final marks are posted, the adults who follow {studentName} are told once. Each adult
          still chooses their own channels under &ldquo;How you hear about {studentName}&rdquo;.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-center gap-3 text-sm">
          <Switch
            checked={settings.enabled}
            disabled={saving}
            onCheckedChange={(enabled) => void save({ enabled })}
            data-testid="term-summary-enabled"
          />
          Tell us at the end of each grading period
        </label>

        <fieldset className="space-y-2" disabled={saving || !settings.enabled}>
          <legend className="text-sm font-medium">What the text message lists</legend>
          {STYLES.map((style) => (
            <label key={style.value} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name={`term-summary-style-${studentId}`}
                className="mt-1"
                checked={settings.textStyle === style.value}
                onChange={() => void save({ textStyle: style.value })}
                data-testid={`term-summary-style-${style.value}`}
              />
              <span>
                {style.label}
                <span className="block text-xs text-muted-foreground">{style.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="space-y-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void showPreview()}
            data-testid="term-summary-preview-button"
          >
            Preview (sends nothing)
          </Button>
          {preview !== null && preview.length === 0 && (
            <p className="text-sm text-muted-foreground" data-testid="term-summary-preview-empty">
              Nothing is waiting: no grading period has closed since the school was first read.
            </p>
          )}
          {preview?.map((m, i) => (
            <div
              key={`${m.kind}-${i}`}
              className="rounded-md border p-3 text-sm"
              data-testid="term-summary-preview-message"
            >
              <p className="font-medium">Text</p>
              <p className="mb-2">{m.text}</p>
              <p className="font-medium">Email: {m.emailSubject}</p>
              <p className="whitespace-pre-line">{m.emailBody}</p>
            </div>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive" data-testid="term-summary-error">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
