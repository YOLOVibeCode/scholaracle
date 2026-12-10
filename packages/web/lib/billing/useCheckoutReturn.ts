import { useEffect, useRef, useState } from 'react';
import { billingApi } from '@/lib/api/billing';

/**
 * What the billing page shows a buyer who came back from the store:
 * - `idle`: the visitor did not come from a checkout.
 * - `checking`: no answer yet.
 * - `confirming`: the store has the payment; the plan is being turned on.
 * - `active`: the plan is on.
 * - `not_paid`: no payment has come through (the buyer backed out, most likely).
 * - `slow`: the store has the payment, and turning the plan on is taking too long.
 * - `unreachable`: nothing could be checked.
 */
export type CheckoutReturnPhase =
  'idle' | 'checking' | 'confirming' | 'active' | 'not_paid' | 'slow' | 'unreachable';

/** Time between two questions to the API. */
export const CHECKOUT_POLL_MS = 2500;
/** "No payment" answers in a row before the page says so: a payment takes a few seconds to reach the store. */
export const CHECKOUT_NOT_PAID_AFTER = 4;
/** Questions asked before the page stops and tells the buyer to reload. */
export const CHECKOUT_MAX_POLLS = 36;

/**
 * Follows a buyer's return from the store until the plan is on or it is clear that it
 * will not be. The store returns a buyer who paid and one who backed out to the same
 * address, so the address proves nothing: the API is asked, and it asks the store.
 *
 * `onActive` runs once, when the plan is on.
 */
export function useCheckoutReturn(isReturning: boolean, onActive: () => void): CheckoutReturnPhase {
  const [phase, setPhase] = useState<CheckoutReturnPhase>(isReturning ? 'checking' : 'idle');
  const onActiveRef = useRef(onActive);
  useEffect(() => {
    onActiveRef.current = onActive;
  }, [onActive]);

  useEffect(() => {
    if (!isReturning) return undefined;

    let isStopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    let notPaidAnswers = 0;
    let hasPayment = false;
    let hasAnswer = false;

    const ask = async (): Promise<void> => {
      const state = await billingApi.getCheckoutState();
      if (isStopped) return;
      polls += 1;

      if (state === 'active') {
        setPhase('active');
        onActiveRef.current();
        return;
      }
      if (state === 'confirming') {
        hasPayment = true;
        hasAnswer = true;
        setPhase('confirming');
      } else if (state === 'none') {
        hasAnswer = true;
        notPaidAnswers += 1;
        // A payment the store has seen does not go away; "none" after it is a stale answer.
        if (!hasPayment && notPaidAnswers >= CHECKOUT_NOT_PAID_AFTER) setPhase('not_paid');
      }

      if (polls >= CHECKOUT_MAX_POLLS) {
        if (hasPayment) setPhase('slow');
        else if (!hasAnswer) setPhase('unreachable');
        else setPhase('not_paid');
        return;
      }
      timer = setTimeout(() => void ask(), CHECKOUT_POLL_MS);
    };

    void ask();
    return () => {
      isStopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [isReturning]);

  return phase;
}

/** True while a second purchase must not be offered: a payment may be on its way. */
export function isCheckoutUnsettled(phase: CheckoutReturnPhase): boolean {
  return (
    phase === 'checking' || phase === 'confirming' || phase === 'slow' || phase === 'unreachable'
  );
}
