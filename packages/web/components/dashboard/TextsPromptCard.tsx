'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MessageSquareText } from 'lucide-react';
import { TEXTS_SETTINGS_PATH } from '@scholaracle/contracts';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { settingsApi, type IUserSettingsResponse } from '@/lib/api/settings';
import { shouldShowTextsPrompt } from '@/lib/settings/textsPrompt';

export interface TextsPromptCardProps {
  /** What GET /api/settings said, or null while it loads. */
  readonly settings: IUserSettingsResponse | null;
  /** The person follows at least one child, as owner or as an adult it is shared with. */
  readonly followsChildren: boolean;
  /** Test seam: the clock. */
  readonly now?: () => Date;
}

/**
 * "Get a text each school day": a calm card on the dashboard for a parent whose texts are not
 * on (no number, no opt-in, or the SMS switch off). It links to Settings at the number and the
 * opt-in, and goes away once texts are on. "Not now" hides it for TEXTS_PROMPT_SNOOZE_DAYS,
 * kept on the account (`dashboard.textsPromptDismissedAt`), so every browser and device agrees.
 */
export function TextsPromptCard({
  settings,
  followsChildren,
  now = () => new Date(),
}: TextsPromptCardProps) {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || !shouldShowTextsPrompt({ settings, followsChildren, now: now() })) {
    return null;
  }

  const notNow = (): void => {
    setDismissed(true);
    void settingsApi.update({
      dashboard: { textsPromptDismissedAt: now().toISOString() },
    });
  };

  return (
    <Card
      className="gap-0 py-4"
      role="region"
      aria-labelledby="texts-prompt-title"
      data-testid="texts-prompt-card"
    >
      <CardContent
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        data-testid="texts-prompt-body"
      >
        <div className="flex min-w-0 items-start gap-3">
          <MessageSquareText
            className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2 id="texts-prompt-title" className="text-sm font-medium">
              Get a text each school day: add your mobile number
            </h2>
            <p className="text-sm text-muted-foreground">
              One short text when work is missing: how much for each child and what is new. Add your
              number in Settings and tick the text opt-in.
            </p>
          </div>
        </div>
        <div
          className="flex flex-wrap items-center gap-2 sm:shrink-0"
          data-testid="texts-prompt-actions"
        >
          <Button size="sm" asChild>
            <Link href={TEXTS_SETTINGS_PATH} data-testid="texts-prompt-add-number">
              Add my number
            </Link>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={notNow}
            data-testid="texts-prompt-not-now"
          >
            Not now
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
