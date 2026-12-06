'use client';

import Link from 'next/link';
import type { ITextSummaryChild, ITextSummaryItem, ITextSummaryPayload } from '@scholaracle/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { childBoardHref } from '@/lib/messages/messageWords';

function dueWords(item: ITextSummaryItem): string {
  const parts: string[] = [];
  if (item.dueAt) {
    const due = new Date(item.dueAt);
    if (!Number.isNaN(due.getTime())) {
      parts.push(
        `due ${due.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`
      );
    }
  }
  if (item.daysAgo !== undefined && item.daysAgo > 0) {
    parts.push(`${item.daysAgo} day${item.daysAgo === 1 ? '' : 's'} late`);
  }
  return parts.join(' · ');
}

/** "5 missing, 2 new" */
export function summaryCountWords(child: Pick<ITextSummaryChild, 'missingTotal' | 'missingNew'>): string {
  const total = `${child.missingTotal} missing`;
  return child.missingNew > 0 ? `${total}, ${child.missingNew} new` : total;
}

function ChildSummary({ child }: { readonly child: ITextSummaryChild }) {
  const hidden = child.missingTotal - child.items.length;
  return (
    <Card data-testid={`summary-child-${child.studentId}`}>
      <CardContent className="space-y-3 pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">{child.name}</h2>
          <p className="text-sm font-medium" data-testid="summary-counts">
            {summaryCountWords(child)}
          </p>
        </div>
        {child.items.length > 0 && (
          <ul className="divide-y rounded-md border" data-testid="summary-items">
            {child.items.map((item, index) => (
              <li
                key={`${item.title}-${item.dueAt ?? ''}-${index}`}
                className="flex flex-wrap items-start justify-between gap-2 p-3"
                data-testid="summary-item"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="break-words text-sm font-medium">{item.title}</p>
                  <p className="break-words text-xs text-muted-foreground">
                    {[item.course, dueWords(item)].filter((part) => part !== '').join(' · ')}
                  </p>
                </div>
                {item.isNew && (
                  <Badge
                    variant="secondary"
                    className="bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200"
                    data-testid="summary-item-new"
                  >
                    New
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        )}
        {hidden > 0 && (
          <p className="text-sm text-muted-foreground" data-testid="summary-more">
            And {hidden} more on {child.name}&apos;s board.
          </p>
        )}
        <Button asChild variant="outline" size="sm">
          <Link href={childBoardHref(child.studentId)} data-testid={`summary-board-${child.studentId}`}>
            Open {child.name}&apos;s board
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * What a texted summary said, per child: the counts, the missing work (new work marked) and
 * the way to the child's board. The API leaves out children the reader can no longer see.
 */
export function TextSummaryBlock({ summary }: { readonly summary: ITextSummaryPayload }) {
  if (summary.children.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="text-summary-empty">
        None of the children in this summary are shared with you now.
      </p>
    );
  }
  return (
    <section className="space-y-4" aria-label="What was missing" data-testid="text-summary">
      {summary.children.map((child) => (
        <ChildSummary key={child.studentId} child={child} />
      ))}
    </section>
  );
}
