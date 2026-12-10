import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { CheckoutReturnPhase } from '@/lib/billing/useCheckoutReturn';

const COPY: Partial<Record<CheckoutReturnPhase, { title: string; body: string }>> = {
  checking: {
    title: 'Checking your payment',
    body: 'This takes a few seconds. Keep this page open.',
  },
  confirming: {
    title: 'Payment received',
    body: 'Your plan is being turned on. This page updates by itself.',
  },
  slow: {
    title: 'Payment received',
    body: 'Turning your plan on is taking longer than usual. Reload this page in a minute. Your payment is recorded, so do not buy again.',
  },
  unreachable: {
    title: 'We could not check your payment',
    body: 'Reload this page in a minute. Do not buy again until this page shows your plan or says that no payment came through.',
  },
  not_paid: {
    title: 'No payment came through',
    body: 'If you left the payment page without paying, nothing was charged and you can pick a plan below. If you did pay, wait a minute and reload this page before you try again.',
  },
};

/**
 * What a buyer who came back from the store is told while the page finds out whether
 * they paid. Shows nothing for a visitor who did not come from a checkout, or once the
 * plan is on (the page says that itself).
 */
export function CheckoutReturnCard({ phase }: { readonly phase: CheckoutReturnPhase }) {
  const copy = COPY[phase];
  if (!copy) return null;
  return (
    <Card data-testid="checkout-return" data-phase={phase} role="status" aria-live="polite">
      <CardHeader>
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription>{copy.body}</CardDescription>
      </CardHeader>
    </Card>
  );
}
