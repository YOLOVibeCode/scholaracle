import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import {
  PaymentRepository,
  UserRepository,
  WebhookEventRepository,
  type IWebhookEventWriter,
} from '@scholaracle/database';
import { getErrorReporter } from '@scholaracle/contracts';
import { asyncHandler } from '../../../middleware/asyncHandler';
import { verifyNoctusoftWebhookSignature } from '../../../services/noctusoft-store/verifyNoctusoftWebhookSignature';
import type { INoctusoftStoreWebhookEventV1 } from '../../../services/noctusoft-store/types';
import { resolveWebhookBillingContext } from '../../../services/billing/resolveWebhookBillingContext';
import {
  activateOrRenewSubscription,
  recordPastDuePayment,
  recordStoreRefund,
  revokeOrMarkPastDue,
  syncStoreSubscriptionState,
} from '../../../services/billing/applyBillingEntitlement';
import {
  endPastDueStoreSubscription,
  endRefundedStoreSubscription,
} from '../../../services/billing/endStoreSubscriptionNow';
import { linkRefundToFirstCharge } from '../../../services/billing/linkRefundToFirstCharge';
import type { INoctusoftStoreClient } from '../../../services/noctusoft-store/NoctusoftStoreClient';
import { logger } from '../../../logger';

export interface INoctusoftWebhookDeps {
  readonly database: Db;
  readonly webhookSecret: string;
  readonly webhookEventWriter?: IWebhookEventWriter;
  /**
   * The store alias this environment sells through. A correctly signed event
   * from any other store is acknowledged and changes nothing.
   */
  readonly storeAlias: string;
  /**
   * The mode this environment trades in. An event in the other mode (test money
   * reaching production, or live money reaching UAT) is acknowledged and
   * changes nothing.
   */
  readonly storeMode: 'test' | 'live';
  /**
   * Cancels a past-due subscription at the store at once. Without it a failed payment
   * still ends the plan here, and the error reporter says the store was not told.
   *
   * With `getPurchases`, a refund that names a payment this server never recorded (a
   * subscription's first bill) is matched to its charge by asking the store.
   */
  readonly storeClient?: Pick<INoctusoftStoreClient, 'cancelSubscription'> &
    Partial<Pick<INoctusoftStoreClient, 'getPurchases'>>;
}

/** The store event contract this server reads. */
const SUPPORTED_EVENT_VERSION = 1;

/** Events that carry money for a plan. */
const PAID_EVENTS = new Set(['purchase.paid', 'subscription.started', 'subscription.renewed']);
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

/** Money the app took (or gave back) but could not attach to a user or plan. */
interface IOrphan {
  readonly reason: string;
  readonly event: INoctusoftStoreWebhookEventV1;
}

function parseDate(value: string | null | undefined): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function receiptUrlFromEvent(event: INoctusoftStoreWebhookEventV1): string | undefined {
  const receipt = event.receipt;
  if (!receipt) {
    return undefined;
  }
  const candidate = receipt.pdfUrl ?? receipt.url;
  if (candidate && /^https?:\/\//i.test(candidate)) {
    return candidate;
  }
  return undefined;
}

export function noctusoftWebhookRouter(deps: INoctusoftWebhookDeps): Router {
  const router = Router();
  const userRepo = new UserRepository(deps.database);
  const defaultWebhookRepo = new WebhookEventRepository(deps.database);
  void defaultWebhookRepo.ensureIndexes().catch((err: unknown) => {
    logger.error({ err }, 'Failed to ensure webhook_events indexes');
  });
  const webhookEventWriter: IWebhookEventWriter = deps.webhookEventWriter ?? defaultWebhookRepo;

  router.post(
    '/',
    asyncHandler((req: Request, res: Response) => handleWebhook(req, res))
  );

  async function handleWebhook(req: Request, res: Response): Promise<void> {
    const signature = req.headers['x-noctusoft-signature'] as string | undefined;
    const rawBody = (req as unknown as { body: string | Buffer }).body;
    const body =
      typeof rawBody === 'string'
        ? rawBody
        : Buffer.isBuffer(rawBody)
          ? rawBody.toString('utf8')
          : '';

    if (!signature) {
      res.status(400).json({ error: 'Missing x-noctusoft-signature header' });
      return;
    }

    const isValid = verifyNoctusoftWebhookSignature(body, signature, deps.webhookSecret);
    if (!isValid) {
      res.status(403).json({ error: 'Invalid webhook signature' });
      return;
    }

    let event: INoctusoftStoreWebhookEventV1;
    try {
      event = JSON.parse(body) as INoctusoftStoreWebhookEventV1;
    } catch {
      res.status(400).json({ error: 'Body is not JSON' });
      return;
    }

    // A body in a contract this server does not read is refused, not acknowledged:
    // the store keeps an unacknowledged event and an operator can replay it.
    if ((event as { version?: unknown }).version !== SUPPORTED_EVENT_VERSION) {
      const context = {
        eventId: event.id ?? null,
        type: event.type ?? null,
        version: (event as { version?: unknown }).version ?? null,
      };
      logger.error(context, 'Store event has a version this server does not read');
      getErrorReporter().captureMessage(
        'Store event has a version this server does not read',
        context
      );
      res.status(422).json({ error: 'Unsupported event version' });
      return;
    }

    // Operator connectivity test: answer 2xx, grant nothing.
    if (event.type === 'store.ping') {
      res.json({ received: true, ping: true });
      return;
    }

    if (event.store !== deps.storeAlias) {
      logger.warn(
        { eventId: event.id, type: event.type, store: event.store ?? null },
        'Store event is for another store alias; nothing changed'
      );
      res.json({ received: true, ignored: 'store' });
      return;
    }
    if (event.mode !== deps.storeMode) {
      logger.warn(
        { eventId: event.id, type: event.type, mode: event.mode ?? null, expected: deps.storeMode },
        'Store event is in the other mode; nothing changed'
      );
      res.json({ received: true, ignored: 'mode' });
      return;
    }

    const eventId = event.id;
    if (eventId) {
      const isNew = await webhookEventWriter.recordIfNew('noctusoft', eventId);
      if (!isNew) {
        res.json({ received: true, deduped: true });
        return;
      }
    }

    try {
      await applyEvent(event);
    } catch (err) {
      // Forget the id so the relay's retry is processed again instead of deduped.
      if (eventId) {
        await webhookEventWriter.forget('noctusoft', eventId).catch((forgetErr: unknown) => {
          logger.error({ err: forgetErr, eventId }, 'Could not forget a failed store event id');
        });
      }
      throw err;
    }

    res.json({ received: true });
  }

  async function applyEvent(event: INoctusoftStoreWebhookEventV1): Promise<void> {
    const eventId = event.id;
    const resolved = resolveWebhookBillingContext(event);
    const subscriptionRef = event.refs?.subscriptionId ?? undefined;

    if (event.type === 'purchase.refunded') {
      // A refund of a subscription's first bill names a payment nothing here holds yet:
      // find its charge first, so the two steps below see it.
      await linkFirstChargeRefund(event);
      // A refund stops the plan (owner's rule), in full or in part. The plan ends before the
      // refund is recorded: if the store fails, the event comes again and the refund is then
      // recorded once.
      await endRefundedPlan(event);
      const matched = await recordStoreRefund(
        { database: deps.database },
        {
          paymentId: event.refs?.paymentId ?? null,
          refundId: event.refs?.refundId ?? null,
          refundedCents: event.money?.refundedCents ?? 0,
        }
      );
      if (!matched && (event.money?.refundedCents ?? 0) > 0) {
        await reportOrphan({ reason: 'refund matches no recorded payment', event });
      }
      return;
    }

    if (!resolved) {
      if (PAID_EVENTS.has(event.type) || event.type === 'purchase.dispute_lost') {
        await reportOrphan({ reason: 'money event names no buyer', event });
      }
      return;
    }

    if (!(await isScholarmancyUser(resolved.userId))) {
      if (PAID_EVENTS.has(event.type)) {
        await reportOrphan({ reason: 'buyer is not a Scholarmancy user', event });
      } else {
        logger.warn(
          { eventId, type: event.type },
          'Store event names a buyer who is not a Scholarmancy user; nothing changed'
        );
      }
      return;
    }

    const storeStatus = event.subscription?.status ?? null;
    const currentPeriodEnd = parseDate(event.subscription?.currentPeriodEnd);
    const trialEnd = parseDate(event.subscription?.trialEnd);

    if (PAID_EVENTS.has(event.type)) {
      if (resolved.plan === null || resolved.billingCycle === null) {
        await reportOrphan({ reason: 'paid item is not a Scholarmancy plan', event });
        return;
      }
      // A subscription whose first payment has not gone through grants nothing yet;
      // it becomes active through subscription.changed or renewed.
      if (storeStatus === 'incomplete' || storeStatus === 'canceled' || storeStatus === 'paused') {
        logger.info(
          { eventId, type: event.type, status: storeStatus },
          'Store subscription is not paid yet; nothing granted'
        );
        return;
      }
      const receiptUrl = receiptUrlFromEvent(event);
      // Money for a subscription the store still counts as behind (an older bill
      // paid while a newer one is open): the payment is kept and the plan stays
      // past due until the store reports it active.
      if (storeStatus === 'past_due') {
        await recordPastDuePayment(
          { database: deps.database },
          {
            userId: resolved.userId,
            amountCents: resolved.amountCents,
            currency: resolved.currency,
            paymentId: resolved.paymentId,
            orderId: resolved.orderId,
            storeSubscriptionId: resolved.subscriptionId,
            ...(currentPeriodEnd ? { currentPeriodEnd } : {}),
            ...(receiptUrl ? { receiptUrl } : {}),
            description: `Noctusoft store ${event.type} — ${resolved.plan} (${resolved.billingCycle})`,
          }
        );
        logger.info(
          { eventId, type: event.type },
          'Store subscription is still past due; payment kept, plan not renewed'
        );
        return;
      }
      const outcome = await activateOrRenewSubscription(
        { database: deps.database },
        {
          userId: resolved.userId,
          plan: resolved.plan,
          billingCycle: resolved.billingCycle,
          amountCents: resolved.amountCents,
          currency: resolved.currency,
          paymentId: resolved.paymentId,
          orderId: resolved.orderId,
          storeSubscriptionId: resolved.subscriptionId,
          status: storeStatus === 'trialing' ? 'trialing' : 'active',
          ...(currentPeriodEnd ? { currentPeriodEnd } : {}),
          ...(trialEnd ? { trialEnd } : {}),
          recordChargeWithoutPaymentRef:
            event.type === 'subscription.started' && storeStatus === 'active',
          ...(receiptUrl ? { receiptUrl } : {}),
          description: `Noctusoft store ${event.type} — ${resolved.plan} (${resolved.billingCycle})`,
        }
      );
      if (outcome === 'revival-refused') {
        logger.warn(
          { eventId, type: event.type },
          'Store event would revive a cancelled subscription; nothing granted'
        );
      }
      return;
    }

    switch (event.type) {
      case 'subscription.changed': {
        // A subscription the store now counts as past due is ended at once (owner's rule).
        if (storeStatus === 'past_due') {
          await endPastDue(resolved.userId, subscriptionRef ?? null, event.occurredAt);
          return;
        }
        const status =
          storeStatus === 'active' || storeStatus === 'trialing' || storeStatus === 'paused'
            ? storeStatus
            : undefined;
        if (storeStatus === 'canceled') {
          await revokeOrMarkPastDue(
            { database: deps.database },
            resolved.userId,
            'cancelled',
            'free',
            subscriptionRef
          );
          return;
        }
        const synced = await syncStoreSubscriptionState(
          { database: deps.database },
          resolved.userId,
          {
            ...(subscriptionRef ? { storeSubscriptionId: subscriptionRef } : {}),
            ...(status ? { status } : {}),
            ...(currentPeriodEnd ? { currentPeriodEnd } : {}),
            ...(trialEnd ? { trialEnd } : {}),
            ...(typeof event.subscription?.cancelScheduled === 'boolean'
              ? { cancelAtPeriodEnd: event.subscription.cancelScheduled }
              : {}),
            ...(resolved.plan &&
            resolved.billingCycle &&
            (status === 'active' || status === 'trialing')
              ? { plan: resolved.plan, billingCycle: resolved.billingCycle }
              : {}),
          }
        );
        // An incomplete subscription that is now paid arrives as changed/active
        // with no prior row: activate it.
        if (
          !synced &&
          (status === 'active' || status === 'trialing') &&
          resolved.plan &&
          resolved.billingCycle
        ) {
          await activateOrRenewSubscription(
            { database: deps.database },
            {
              userId: resolved.userId,
              plan: resolved.plan,
              billingCycle: resolved.billingCycle,
              amountCents: 0,
              currency: resolved.currency,
              storeSubscriptionId: resolved.subscriptionId,
              status,
              ...(currentPeriodEnd ? { currentPeriodEnd } : {}),
              ...(trialEnd ? { trialEnd } : {}),
              description: `Noctusoft store ${event.type} — ${resolved.plan} (${resolved.billingCycle})`,
            }
          );
        }
        return;
      }
      case 'subscription.canceled':
        await revokeOrMarkPastDue(
          { database: deps.database },
          resolved.userId,
          'cancelled',
          'free',
          subscriptionRef
        );
        return;
      case 'subscription.payment_failed':
        // A failed payment ends the plan now and the store stops retrying (owner's rule).
        await endPastDue(resolved.userId, subscriptionRef ?? null, event.occurredAt);
        return;
      case 'subscription.paused':
        await revokeOrMarkPastDue({ database: deps.database }, resolved.userId, 'paused');
        return;
      case 'subscription.resumed':
        await syncStoreSubscriptionState({ database: deps.database }, resolved.userId, {
          ...(subscriptionRef ? { storeSubscriptionId: subscriptionRef } : {}),
          status: 'active',
          ...(currentPeriodEnd ? { currentPeriodEnd } : {}),
        });
        return;
      case 'purchase.dispute_lost':
        await revokeOrMarkPastDue(
          { database: deps.database },
          resolved.userId,
          'cancelled',
          'free',
          subscriptionRef
        );
        await reportOrphan({ reason: 'dispute lost; access revoked', event });
        return;
      default:
        return;
    }
  }

  /**
   * Gives the refunded payment's ref to the first charge it belongs to, when no payment
   * here carries it; throws (so the store resends) if the store could not be read.
   */
  async function linkFirstChargeRefund(event: INoctusoftStoreWebhookEventV1): Promise<void> {
    const paymentRef = event.refs?.paymentId ?? null;
    const refundedCents = event.money?.refundedCents ?? 0;
    const getPurchases = deps.storeClient?.getPurchases?.bind(deps.storeClient);
    if (!paymentRef || refundedCents <= 0 || !getPurchases) return;
    const isKnown =
      (await new PaymentRepository(deps.database).findByStorePaymentId(paymentRef)) !== null;
    if (isKnown) return;
    await linkRefundToFirstCharge(
      { database: deps.database, storeClient: { getPurchases } },
      {
        paymentId: paymentRef,
        refundedCents,
        subscriptionId: event.refs?.subscriptionId ?? null,
        occurredAt: event.occurredAt ?? null,
      }
    );
  }

  /** Ends the plan whose payment was refunded; throws (so the store resends) if the store failed. */
  async function endRefundedPlan(event: INoctusoftStoreWebhookEventV1): Promise<void> {
    const paymentRef = event.refs?.paymentId ?? null;
    if (!paymentRef || (event.money?.refundedCents ?? 0) <= 0) return;
    const payment = await new PaymentRepository(deps.database).findByStorePaymentId(paymentRef);
    if (!payment) return;
    const outcome = await endRefundedStoreSubscription(
      {
        database: deps.database,
        ...(deps.storeClient ? { storeClient: deps.storeClient } : {}),
      },
      {
        userId: payment.userId,
        storeSubscriptionId: payment.storeSubscriptionId ?? event.refs?.subscriptionId ?? null,
      }
    );
    logger.info({ outcome }, 'Refunded store subscription handled');
  }

  /** Ends the plan for a failed payment; throws (so the store resends) if the store failed. */
  async function endPastDue(
    userId: string,
    storeSubscriptionId: string | null,
    occurredAt: string | null | undefined
  ): Promise<void> {
    const failedAt = occurredAt ? new Date(occurredAt) : null;
    const outcome = await endPastDueStoreSubscription(
      {
        database: deps.database,
        ...(deps.storeClient ? { storeClient: deps.storeClient } : {}),
      },
      {
        userId,
        storeSubscriptionId,
        failedAt: failedAt && !Number.isNaN(failedAt.getTime()) ? failedAt : null,
      }
    );
    logger.info({ outcome }, 'Past-due store subscription handled');
  }

  /**
   * Records money the app could not attach, alerts through the error reporter
   * (Sentry when configured), and keeps a row for an admin to settle.
   */
  async function reportOrphan(orphan: IOrphan): Promise<void> {
    const e = orphan.event;
    const context = {
      eventId: e.id,
      type: e.type,
      store: e.store ?? null,
      mode: e.mode ?? null,
      item: e.item?.code ?? e.item?.key ?? null,
      amountCents: e.money?.amountCents ?? null,
      refundedCents: e.money?.refundedCents ?? null,
      paymentRef: e.refs?.paymentId ?? null,
      subscriptionRef: e.refs?.subscriptionId ?? null,
    };
    logger.error({ ...context, reason: orphan.reason }, 'Store money event needs attention');
    getErrorReporter().captureMessage(
      `Store money event needs attention: ${orphan.reason}`,
      context
    );
    await deps.database.collection('billing_orphans').insertOne({
      ...context,
      reason: orphan.reason,
      buyerUserId: e.buyer?.userId ?? null,
      buyerEmail: e.buyer?.email ?? null,
      resolved: false,
      createdAt: new Date(),
    });
  }

  async function isScholarmancyUser(userId: string): Promise<boolean> {
    if (!OBJECT_ID_HEX.test(userId)) return false;
    return (await userRepo.findById(userId)) !== null;
  }

  return router;
}
