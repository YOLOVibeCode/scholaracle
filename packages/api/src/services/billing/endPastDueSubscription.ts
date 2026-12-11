/**
 * A store subscription whose payment did not go through is cancelled at once.
 *
 * Owner's rule (2026-12-11): a past-due customer is not left on a paid plan while the
 * card is retried. When the store reports a failed payment (or a subscription that is
 * past due), the plan ends here now and the store is asked to end the subscription now,
 * so the unpaid bill is not retried and nothing more is charged. The customer can buy
 * again from the billing page; the page says why the plan ended.
 */

import type { Db } from 'mongodb';
import { SubscriptionRepository, UserRepository } from '@scholaracle/database';
import { ExternalServiceError, getErrorReporter } from '@scholaracle/contracts';
import { logger } from '../../logger';
import type { INoctusoftStoreClient } from '../noctusoft-store/NoctusoftStoreClient';

/** `cancellationReason` of a plan ended because a payment did not go through. */
export const PAYMENT_FAILED_REASON = 'payment_failed';

export interface IEndPastDueDeps {
  readonly database: Db;
  /** Absent when this server has no store keys; the plan still ends here. */
  readonly storeClient?: Pick<INoctusoftStoreClient, 'cancelSubscription'>;
}

export interface IEndPastDueParams {
  readonly userId: string;
  /** The store subscription the event names; the user's recorded one when the event names none. */
  readonly storeSubscriptionId: string | null;
  /**
   * When the store saw the payment fail (webhook only). A plan that is running again and
   * was updated after this moment was paid for since, and is left alone.
   */
  readonly failedAt?: Date | null;
}

/**
 * - `ended`: the plan ended here and the store ended the subscription.
 * - `ended-store-refused`: the plan ended here; the store would not cancel (it has
 *   already ended it, or does not know it). Retrying would not change that.
 * - `ended-without-store`: the plan ended here; this server cannot reach the store.
 * - `other-subscription`: the plan here is not that store subscription (a newer one, a
 *   coupon trial or an admin grant); the store was asked to end it, the plan is untouched.
 * - `nothing-to-end`: neither the event nor the user names a store subscription.
 * - `paid-since`: a payment went through after this failure (the events arrived out of
 *   order, or this one was sent again); nothing is cancelled.
 */
export type EndPastDueOutcome =
  | 'ended'
  | 'ended-store-refused'
  | 'ended-without-store'
  | 'other-subscription'
  | 'nothing-to-end'
  | 'paid-since';

/** Store answers that mean "this cannot be cancelled", not "try again later". */
const FINAL_STORE_REFUSALS = new Set([400, 404, 409, 410, 422]);

/**
 * Asks the store to cancel the subscription now, then ends the user's plan here for a
 * failed payment. Safe to run twice for the same event.
 *
 * The store goes first. Throws when the store could not be reached or failed (network,
 * 5xx, auth, rate limit), and then nothing changes here: the webhook answers non-2xx and
 * the store sends the event again, or the customer presses Cancel again. Ending the plan
 * here while the store still holds the subscription would be worse: the store would keep
 * retrying the card, and a charge that then went through would find the plan cancelled
 * here and could not revive it.
 */
export async function endPastDueStoreSubscription(
  deps: IEndPastDueDeps,
  params: IEndPastDueParams
): Promise<EndPastDueOutcome> {
  const subscriptionRepo = new SubscriptionRepository(deps.database);
  const subscription = await subscriptionRepo.findByUserId(params.userId);
  const storeSubscriptionId =
    params.storeSubscriptionId ?? subscription?.storeSubscriptionId ?? null;
  if (!storeSubscriptionId) {
    return 'nothing-to-end';
  }

  // The plan here belongs to another subscription (a newer store one, a coupon trial or
  // an admin grant): it is left alone, and only the store's subscription is ended.
  const isOther = subscription !== null && subscription.storeSubscriptionId !== storeSubscriptionId;

  if (
    !isOther &&
    params.failedAt &&
    (subscription?.status === 'active' || subscription?.status === 'trialing') &&
    subscription.updatedAt.getTime() > params.failedAt.getTime()
  ) {
    logger.info(
      { userId: params.userId },
      'A payment failure older than the running plan was ignored; a later payment went through'
    );
    return 'paid-since';
  }

  let ended: EndPastDueOutcome;
  if (deps.storeClient) {
    ended = (await cancelAtStoreNow(deps.storeClient, storeSubscriptionId, params.userId))
      ? 'ended'
      : 'ended-store-refused';
  } else {
    logger.error(
      { userId: params.userId },
      'A store subscription is past due and this server has no store client to cancel it'
    );
    getErrorReporter().captureMessage(
      'Past-due store subscription could not be cancelled: no store client',
      { userId: params.userId }
    );
    ended = 'ended-without-store';
  }

  if (isOther) {
    return 'other-subscription';
  }
  await endPlanForMissedPayment(deps.database, params.userId, storeSubscriptionId);
  logger.info({ userId: params.userId, outcome: ended }, 'Plan ended for a missed payment');
  return ended;
}

/**
 * True when the store cancelled the subscription, false when it answered that it cannot
 * (already ended there, or unknown): retrying would not change that. Throws otherwise.
 */
async function cancelAtStoreNow(
  storeClient: Pick<INoctusoftStoreClient, 'cancelSubscription'>,
  storeSubscriptionId: string,
  userId: string
): Promise<boolean> {
  try {
    await storeClient.cancelSubscription(storeSubscriptionId, { atPeriodEnd: false });
    return true;
  } catch (err) {
    const status =
      err instanceof ExternalServiceError
        ? (err.details as { status?: number } | undefined)?.status
        : undefined;
    if (status !== undefined && FINAL_STORE_REFUSALS.has(status)) {
      logger.warn(
        { userId, storeStatus: status },
        'The store would not cancel a past-due subscription; it has likely ended it already'
      );
      return false;
    }
    throw err;
  }
}

async function endPlanForMissedPayment(
  database: Db,
  userId: string,
  storeSubscriptionId: string
): Promise<void> {
  const subscriptionRepo = new SubscriptionRepository(database);
  const existing = await subscriptionRepo.findByUserId(userId);
  const now = new Date();
  if (existing) {
    // A second delivery of the same event keeps the first end time.
    const alreadyEnded =
      existing.status === 'cancelled' && existing.cancellationReason === PAYMENT_FAILED_REASON;
    if (!alreadyEnded) {
      await subscriptionRepo.update(userId, {
        status: 'cancelled',
        cancelledAt: now,
        cancelAtPeriodEnd: false,
        cancellationReason: PAYMENT_FAILED_REASON,
      });
    }
  } else {
    // No plan here (its start never arrived): record the store subscription as ended, so
    // a late start cannot revive it. No reason: the page has no paid plan to say ended.
    await subscriptionRepo.create({
      userId,
      plan: 'free',
      status: 'cancelled',
      currentPeriodStart: now,
      currentPeriodEnd: now,
      billingCycle: 'monthly',
      cancelledAt: now,
      storeSubscriptionId,
    });
  }
  try {
    await new UserRepository(database).updateSubscription(userId, {
      plan: 'free',
      status: 'cancelled',
    });
  } catch {
    // Best-effort, as in revokeOrMarkPastDue: the subscription row decides the plan.
  }
}
