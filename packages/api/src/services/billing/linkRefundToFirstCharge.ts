/**
 * Finds the charge behind a store refund that names a payment this server never recorded.
 *
 * A subscription's first bill is recorded here with no store payment ref: the store's
 * start event names the subscription and no payment. A refund of that bill made outside
 * this server (the store's console, the provider's dashboard) then arrives as
 * purchase.refunded naming only a payment ref nothing here holds, with no buyer and no
 * subscription. Left there, the refund ended no plan: the owner's rule (a refund stops
 * the plan) did not hold for the one refund a new customer is most likely to ask for.
 *
 * The store knows what was refunded. For each charge recorded here without a payment ref,
 * its buyer's purchases are read from the store, and the charge whose subscription shows
 * more money returned than is recorded here is the one. It is then given the event's
 * payment ref, so the usual refund handling ends the plan and records the refund once.
 *
 * A wrong match would end the wrong plan and send a later refund to the wrong payment, so
 * the match is refused when the store's rows leave more than one charge it could be.
 */

import type { Db } from 'mongodb';
import { PaymentRepository, type Payment } from '@scholaracle/database';
import { logger } from '../../logger';
import type {
  INoctusoftStoreClient,
  IStorePurchase,
} from '../noctusoft-store/NoctusoftStoreClient';

export interface ILinkRefundDeps {
  readonly database: Db;
  readonly storeClient: Pick<INoctusoftStoreClient, 'getPurchases'>;
}

export interface IUnmatchedRefund {
  /** The store's ref of the refunded payment; no payment here carries it yet. */
  readonly paymentId: string;
  /** What this refund returned. */
  readonly refundedCents: number;
  /** The subscription the event names, when it names one (today's refund events do not). */
  readonly subscriptionId?: string | null;
  /** When the provider says the refund happened. */
  readonly occurredAt?: string | null;
}

/** Charges looked at for one unmatched refund, newest first. One store read per buyer. */
export const MAX_FIRST_CHARGE_CANDIDATES = 25;

/**
 * How far before the refund a store row may have last moved and still be the refund's.
 * A refund moves its row, so the row is never older than the refund; this allows for two
 * clocks (the provider's on the event, the store's on the row).
 */
export const ROW_CLOCK_ALLOWANCE_MS = 10 * 60_000;

/** Store row states that mean money went back. */
const REFUNDED_STATES = new Set(['refunded', 'partially_refunded']);

/** Local charge states a refund can still land on. */
const REFUNDABLE_STATES = new Set(['succeeded', 'partially_refunded']);

interface ICandidate {
  readonly payment: Payment;
  /** What the store shows returned beyond what is recorded here; null when it gives no amount. */
  readonly unrecordedCents: number | null;
}

/**
 * What the store's row shows returned and this server has not recorded for the
 * subscription: a positive amount, `null` when the store marks the row refunded without
 * an amount, or `0` when nothing is outstanding.
 */
function unrecordedRefundCents(row: IStorePurchase, recordedCents: number): number | null {
  if (row.refundedCents !== null) {
    return Math.max(0, row.refundedCents - recordedCents);
  }
  const isRefunded = row.status !== null && REFUNDED_STATES.has(row.status);
  return isRefunded && recordedCents === 0 ? null : 0;
}

function timeOf(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

/** False when the store's row last moved too long before the refund to be the refund's. */
function couldHoldRefund(row: IStorePurchase, refundedAt: number | null): boolean {
  const movedAt = timeOf(row.updatedAt);
  if (refundedAt === null || movedAt === null) return true;
  return movedAt >= refundedAt - ROW_CLOCK_ALLOWANCE_MS;
}

/** The newest charge of the named subscription that has no payment ref and money left. */
async function chargeOfNamedSubscription(
  paymentRepo: PaymentRepository,
  subscriptionRef: string
): Promise<Payment | null> {
  const charges = await paymentRepo.findByStoreSubscriptionId(subscriptionRef);
  return (
    charges.find((charge) => !charge.storePaymentId && REFUNDABLE_STATES.has(charge.status)) ?? null
  );
}

/** The one charge the store's rows point to, or null when there is none or more than one. */
async function chargeTheStoreShowsRefunded(
  deps: ILinkRefundDeps,
  paymentRepo: PaymentRepository,
  refund: IUnmatchedRefund
): Promise<Payment | null> {
  const charges = await paymentRepo.findSubscriptionChargesWithoutStorePayment(
    MAX_FIRST_CHARGE_CANDIDATES
  );
  const refundedAt = timeOf(refund.occurredAt);

  const purchasesByBuyer = new Map<string, readonly IStorePurchase[]>();
  const seenSubscriptions = new Set<string>();
  const candidates: ICandidate[] = [];
  for (const payment of charges) {
    const subscriptionRef = payment.storeSubscriptionId;
    // Newest first: an older charge of a subscription already looked at is not its last.
    if (!subscriptionRef || seenSubscriptions.has(subscriptionRef)) continue;
    seenSubscriptions.add(subscriptionRef);

    let purchases = purchasesByBuyer.get(payment.userId);
    if (!purchases) {
      purchases = await deps.storeClient.getPurchases(payment.userId);
      purchasesByBuyer.set(payment.userId, purchases);
    }
    const row = purchases.find((purchase) => purchase.subscriptionRef === subscriptionRef);
    if (!row || !couldHoldRefund(row, refundedAt)) continue;

    // The store's row covers every payment of the subscription, so what is already
    // recorded here for any of them (a refunded renewal, say) is taken off first.
    const recorded = (await paymentRepo.findByStoreSubscriptionId(subscriptionRef)).reduce(
      (sum, charge) => sum + charge.amountRefunded,
      0
    );
    const unrecordedCents = unrecordedRefundCents(row, recorded);
    if (unrecordedCents === 0) continue;
    candidates.push({ payment, unrecordedCents });
  }

  // Several first bills refunded and none linked yet: the one whose outstanding amount is
  // this refund's. Still more than one, and nothing says which: none is taken.
  const sameAmount = candidates.filter(
    (candidate) => candidate.unrecordedCents === refund.refundedCents
  );
  const pool = sameAmount.length > 0 ? sameAmount : candidates;
  if (pool.length > 1) {
    logger.warn(
      { candidates: pool.length },
      'Refund could belong to more than one first charge; none was linked'
    );
    return null;
  }
  return pool[0]?.payment ?? null;
}

/**
 * Gives the refunded payment's ref to the first charge it belongs to and returns that
 * charge, or returns null when no single charge can be named (the caller reports it).
 * Throws when the store could not be read, so the event is sent again.
 */
export async function linkRefundToFirstCharge(
  deps: ILinkRefundDeps,
  refund: IUnmatchedRefund
): Promise<Payment | null> {
  const paymentRepo = new PaymentRepository(deps.database);
  const charge = refund.subscriptionId
    ? await chargeOfNamedSubscription(paymentRepo, refund.subscriptionId)
    : await chargeTheStoreShowsRefunded(deps, paymentRepo, refund);
  if (!charge?._id) return null;

  const paymentId = charge._id.toString();
  const isLinked = await paymentRepo.setStorePaymentIdIfMissing(paymentId, refund.paymentId);
  if (!isLinked) return null;
  logger.info({ paymentId }, 'Refund of a first charge linked to its payment');
  return paymentRepo.findById(paymentId);
}
