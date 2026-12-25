/**
 * Stops the store billing a buyer who is leaving: every subscription the store still
 * holds for them is cancelled now. Account deletion runs it before anything is removed,
 * because the rows it removes are the only place this server keeps the store's ref.
 *
 * Two sources name what to cancel:
 * - the subscription recorded here, while it is still running;
 * - what the store itself says it holds for the buyer. That catches a subscription this
 *   server does not show as running: one cancelled here only, or one whose start event
 *   never arrived.
 *
 * The store goes first, as in endStoreSubscriptionNow: this throws when the store could
 * not be reached or failed, and then the caller must change nothing.
 */

import type { Db } from 'mongodb';
import { SubscriptionRepository } from '@scholaracle/database';
import { ExternalServiceError } from '@scholaracle/contracts';
import { logger } from '../../logger';
import type {
  INoctusoftStoreClient,
  IStoreEntitlements,
} from '../noctusoft-store/NoctusoftStoreClient';
import { cancelAtStoreNow } from './endStoreSubscriptionNow';

export interface ICancelBuyerSubscriptionsDeps {
  readonly database: Db;
  /** Absent when this server has no store keys. */
  readonly storeClient?: Pick<INoctusoftStoreClient, 'cancelSubscription' | 'getEntitlements'>;
}

/**
 * - `cancelled`: the store was told to end at least one subscription (or answered that it
 *   had already ended).
 * - `nothing-to-cancel`: neither this server nor the store names a subscription that can
 *   still bill.
 */
export type CancelBuyerSubscriptionsOutcome = 'cancelled' | 'nothing-to-cancel';

/** Subscription states recorded here in which the store can still bill. */
const RUNNING_HERE = new Set(['active', 'trialing', 'past_due', 'paused']);

/** Store subscription states that have ended and bill no more. */
const ENDED_AT_STORE = new Set(['canceled', 'cancelled', 'incomplete_expired', 'ended']);

/** True when the store still holds a subscription for the buyer that could bill again. */
function isHeldByStore(held: IStoreEntitlements): boolean {
  if (!held.subscriptionRef) return false;
  if (held.active) return true;
  return held.status !== null && !ENDED_AT_STORE.has(held.status);
}

export async function cancelStoreSubscriptionsOfBuyer(
  deps: ICancelBuyerSubscriptionsDeps,
  userId: string
): Promise<CancelBuyerSubscriptionsOutcome> {
  const subscription = await new SubscriptionRepository(deps.database).findByUserId(userId);
  const recordedRef = subscription?.storeSubscriptionId ?? null;
  const isRunningHere = recordedRef !== null && RUNNING_HERE.has(subscription?.status ?? '');

  if (!deps.storeClient) {
    if (isRunningHere) {
      throw new ExternalServiceError(
        'A store subscription is running and this server has no store keys to cancel it'
      );
    }
    return 'nothing-to-cancel';
  }

  const refs = new Set<string>();
  if (isRunningHere && recordedRef) {
    refs.add(recordedRef);
  }

  try {
    const held = await deps.storeClient.getEntitlements(userId);
    if (isHeldByStore(held) && held.subscriptionRef) {
      refs.add(held.subscriptionRef);
    }
  } catch (err) {
    // A buyer who once bought here may still be billed by a subscription this server
    // shows as ended; without the store's answer that cannot be ruled out.
    if (recordedRef !== null && !isRunningHere) {
      throw err;
    }
    // Running here: the cancel below decides. Never bought here: nothing is known to
    // cancel, and the account is not held hostage to the store being reachable.
    logger.warn(
      { userId, hasRunningSubscription: isRunningHere },
      'The store could not be asked what a leaving buyer still holds'
    );
  }

  for (const ref of refs) {
    await cancelAtStoreNow(deps.storeClient, ref, userId);
  }
  return refs.size > 0 ? 'cancelled' : 'nothing-to-cancel';
}
