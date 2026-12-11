import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import {
  SubscriptionRepository,
  PaymentRepository,
  CouponRepository,
  UserRepository,
  PLAN_FEATURES,
} from '@scholaracle/database';
import {
  AppError,
  AuthenticationError,
  ConflictError,
  ExternalServiceError,
  ValidationError,
} from '@scholaracle/contracts';
import { logger } from '../../logger';
import {
  endPastDueStoreSubscription,
  PAYMENT_FAILED_REASON,
  REFUNDED_REASON,
} from '../../services/billing/endStoreSubscriptionNow';
import { asyncHandler } from '../../middleware/asyncHandler';
import type {
  INoctusoftStoreClient,
  IStoreEntitlements,
} from '../../services/noctusoft-store/NoctusoftStoreClient';
import type { IAuthenticatedRequest } from '../../middleware/auth';
import type { SubscriptionPlan } from '@scholaracle/database';
import {
  planFeatureLines,
  planFeaturesForApi,
  type IPlanFeaturesPayload,
} from '../../services/billing/planFeatureLines';
import { resolveStoreSku } from '../../services/noctusoft-store/planStoreSkus';
import {
  canChangeStorePlan,
  countOwnedStudents,
  isSelfServePurchasablePlan,
  parseBillingCycle,
  planLimitBlocksDowngrade,
} from '../../services/billing/planChange';

export interface IBillingRouterDeps {
  readonly database: Db;
  readonly storeClient: INoctusoftStoreClient;
  /**
   * The web app's origin, used for store return URLs when a request carries no
   * Origin header (native apps, server callers). The store refuses localhost in live mode.
   */
  readonly webBaseUrl?: string;
  /**
   * The web origins this server serves (its CORS list). A checkout returns the buyer to
   * the caller's Origin only when it is one of these; any other caller gets `webBaseUrl`.
   */
  readonly returnOrigins?: readonly string[];
  /**
   * Whether this server sells plans (`isCheckoutOpen`). Left out means closed: checkout is
   * refused, and everything else on this router (reading the plan, cancel, card) still works.
   */
  readonly checkoutOpen?: boolean;
}

/** The code a refused checkout carries, so a client can say "not open yet" instead of "failed". */
export const CHECKOUT_CLOSED_CODE = 'CHECKOUT_CLOSED';

/** Store subscription states in which a second checkout would double-bill the buyer. */
const RUNNING_STATUSES = new Set(['active', 'trialing', 'past_due', 'paused']);

/** A checkout refused because the store already holds a subscription this server has not recorded yet. */
export const CHECKOUT_ALREADY_PAID_CODE = 'CHECKOUT_ALREADY_PAID';

/** A checkout refused because the store could not be asked what the buyer already holds. */
export const CHECKOUT_UNAVAILABLE_CODE = 'CHECKOUT_UNAVAILABLE';

/** Where the store sends every buyer back to, paid or not (see `checkoutState`). */
export const CHECKOUT_RETURN_PATH = '/dashboard/billing?checkout=return';

/**
 * Where a buyer who came back from the store stands:
 * - `active`: this server has recorded a running paid subscription.
 * - `confirming`: the store holds one, and its event has not been applied here yet.
 * - `none`: neither does. The buyer backed out, or the payment has not reached the store.
 * - `unknown`: the store could not be asked.
 */
export type CheckoutState = 'active' | 'confirming' | 'none' | 'unknown';

type SubscriptionRecord = NonNullable<Awaited<ReturnType<SubscriptionRepository['findByUserId']>>>;

/** The subscription as the web and phone apps read it (GET and change-plan share it). */
interface ISubscriptionView {
  readonly plan: SubscriptionRecord['plan'];
  readonly status: SubscriptionRecord['status'];
  readonly effectivePlan: SubscriptionPlan;
  readonly maxStudents: number;
  readonly features: IPlanFeaturesPayload;
  readonly featureLines: string[];
  readonly currentPeriodStart: SubscriptionRecord['currentPeriodStart'];
  readonly currentPeriodEnd: SubscriptionRecord['currentPeriodEnd'];
  readonly billingCycle: SubscriptionRecord['billingCycle'];
  readonly cancelAtPeriodEnd: SubscriptionRecord['cancelAtPeriodEnd'];
  readonly trialEnd: SubscriptionRecord['trialEnd'];
  readonly canChangePlan: boolean;
  readonly hasStoreSubscription: boolean;
  readonly canCancel: boolean;
  /** The paid plan ended because a payment did not go through (owner's rule, 2026-12-11). */
  readonly endedForMissedPayment: boolean;
  /** The paid plan ended because its payment was refunded (owner's rule, 2026-12-11). */
  readonly endedForRefund: boolean;
}

/** A subscription the store still holds: bought there and not ended. */
function hasRunningStoreSubscription(subscription: SubscriptionRecord | null): boolean {
  if (!subscription?.storeSubscriptionId) return false;
  return RUNNING_STATUSES.has(subscription.status);
}

/**
 * Whether the buyer can cancel from the billing page: a store subscription that is
 * active, on a store trial, paused or past due, and not already set to cancel. A past-due
 * one ends at once (the unpaid bill is not retried); the others at the end of the period.
 */
function canCancelStoreSubscription(subscription: SubscriptionRecord | null): boolean {
  if (!subscription?.storeSubscriptionId) return false;
  return (
    subscription.isActive() ||
    subscription.status === 'paused' ||
    subscription.status === 'past_due'
  );
}

function subscriptionView(subscription: SubscriptionRecord): ISubscriptionView {
  const effectivePlan = subscription.effectivePlan();
  return {
    plan: subscription.plan,
    status: subscription.status,
    /** The plan whose limits apply now (free once cancelled, paused or lapsed). */
    effectivePlan,
    /** Student cap of effectivePlan; -1 means unlimited. */
    maxStudents: PLAN_FEATURES[effectivePlan].maxStudents,
    features: planFeaturesForApi(effectivePlan),
    featureLines: [...planFeatureLines(effectivePlan)],
    currentPeriodStart: subscription.currentPeriodStart,
    currentPeriodEnd: subscription.currentPeriodEnd,
    billingCycle: subscription.billingCycle,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    trialEnd: subscription.trialEnd,
    /** True only for a running paid store subscription (not a coupon trial or a past-due card). */
    canChangePlan: canChangeStorePlan(subscription),
    /** True while the store holds a subscription for this buyer, paused and past-due ones included. */
    hasStoreSubscription: hasRunningStoreSubscription(subscription),
    canCancel: canCancelStoreSubscription(subscription) && subscription.cancelAtPeriodEnd !== true,
    endedForMissedPayment:
      subscription.status === 'cancelled' &&
      subscription.cancellationReason === PAYMENT_FAILED_REASON,
    endedForRefund:
      subscription.status === 'cancelled' && subscription.cancellationReason === REFUNDED_REASON,
  };
}

export function billingRouter(deps: IBillingRouterDeps): Router {
  const router = Router();
  const subscriptionRepo = new SubscriptionRepository(deps.database);
  const paymentRepo = new PaymentRepository(deps.database);
  const couponRepo = new CouponRepository(deps.database);

  /**
   * POST /api/billing/checkout
   * Create a Noctusoft store checkout session for subscription purchase.
   */
  router.post(
    '/checkout',
    asyncHandler((req: Request, res: Response) => handleCheckout(req as IAuthenticatedRequest, res))
  );

  /**
   * GET /api/billing/checkout/status
   * Where a buyer who came back from the store stands. The store returns a buyer who
   * paid and one who backed out to the same address, so the page asks here.
   */
  router.get(
    '/checkout/status',
    asyncHandler((req: Request, res: Response) =>
      handleCheckoutStatus(req as IAuthenticatedRequest, res)
    )
  );

  /**
   * POST /api/billing/portal
   * With a store subscription: the store's page to update the card.
   * Otherwise the in-app billing page.
   */
  router.post(
    '/portal',
    asyncHandler((req: Request, res: Response) => handlePortal(req as IAuthenticatedRequest, res))
  );

  /**
   * POST /api/billing/cancel
   * Cancel the store subscription at the end of the paid period.
   */
  router.post(
    '/cancel',
    asyncHandler((req: Request, res: Response) => handleCancel(req as IAuthenticatedRequest, res))
  );

  /**
   * POST /api/billing/change-plan
   * Switch an active store subscription to another self-serve plan.
   */
  router.post(
    '/change-plan',
    asyncHandler((req: Request, res: Response) =>
      handleChangePlan(req as IAuthenticatedRequest, res)
    )
  );

  /**
   * GET /api/billing/subscription
   * Get current user's subscription details.
   */
  router.get(
    '/subscription',
    asyncHandler((req: Request, res: Response) =>
      handleGetSubscription(req as IAuthenticatedRequest, res)
    )
  );

  /**
   * POST /api/billing/validate-coupon
   * Validate a coupon code and return discount details.
   */
  router.post(
    '/validate-coupon',
    asyncHandler(async (req: Request, res: Response) => {
      const { code } = req.body as { code?: string };
      if (!code) {
        throw new ValidationError('code is required');
      }
      const result = await couponRepo.validateCode(code);
      if (!result.valid || !result.coupon) {
        res.json({ success: true, valid: false, error: result.error });
        return;
      }
      res.json({
        success: true,
        valid: true,
        coupon: {
          code: result.coupon.code,
          type: result.coupon.type,
          value: result.coupon.value,
          plan: result.coupon.plan ?? null,
          duration: result.coupon.duration,
          durationMonths: result.coupon.durationMonths ?? null,
          discountLabel: result.coupon.discountLabel(),
        },
      });
    })
  );

  /**
   * POST /api/billing/redeem-coupon
   * Redeem a free-time coupon (trial_extension or free_plan) to start a trial subscription
   * without going through store checkout.
   */
  router.post(
    '/redeem-coupon',
    asyncHandler((req: Request, res: Response) =>
      handleRedeemCoupon(req as IAuthenticatedRequest, res)
    )
  );

  /**
   * GET /api/billing/invoices
   * Get current user's payment/invoice history (from our DB).
   */
  router.get(
    '/invoices',
    asyncHandler((req: Request, res: Response) =>
      handleGetInvoices(req as IAuthenticatedRequest, res)
    )
  );

  async function handleCheckout(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;
    const email = req.userEmail;

    if (!userId || !email) {
      throw new AuthenticationError('Authentication required');
    }

    if (deps.checkoutOpen !== true) {
      throw new AppError('Paid plans are not open yet.', {
        status: 403,
        code: CHECKOUT_CLOSED_CODE,
      });
    }

    const { plan, billingCycle } = req.body as { plan?: string; billingCycle?: unknown };

    // Free is not bought, and enterprise is arranged by hand: neither has a checkout.
    if (!isSelfServePurchasablePlan(plan)) {
      throw new ValidationError('Invalid plan');
    }
    const validCycle = parseBillingCycle(billingCycle, 'monthly');
    if (!validCycle) {
      throw new ValidationError('Invalid billing cycle');
    }

    const existing = await subscriptionRepo.findByUserId(userId);
    if (hasRunningStoreSubscription(existing)) {
      throw new ConflictError(
        'You already have a subscription. Manage it from the billing page instead of buying again.'
      );
    }

    // The store hears of a payment before its event reaches this server. A buyer who
    // paid a moment ago looks unsubscribed here, and a second link would bill them twice.
    let held: IStoreEntitlements;
    try {
      held = await deps.storeClient.getEntitlements(userId);
    } catch (err) {
      logger.warn({ err }, 'Could not ask the store what the buyer holds; checkout refused');
      throw new AppError('Checkout is not available right now. Try again in a few minutes.', {
        status: 502,
        code: CHECKOUT_UNAVAILABLE_CODE,
      });
    }
    if (held.active) {
      throw new AppError(
        'Your payment went through and your plan is being activated. You do not need to buy again.',
        { status: 409, code: CHECKOUT_ALREADY_PAID_CODE }
      );
    }

    // The return address is this site's billing page and nothing a caller names: the
    // store sends every buyer there, and the page then asks GET /checkout/status.
    const checkout = await deps.storeClient.createCheckout({
      userId,
      email,
      plan,
      billingCycle: validCycle,
      returnUrl: `${webOrigin(req)}${CHECKOUT_RETURN_PATH}`,
    });

    res.json({ success: true, sessionId: checkout.sessionId, url: checkout.url });
  }

  async function checkoutState(
    userId: string,
    subscription: SubscriptionRecord | null
  ): Promise<CheckoutState> {
    if (subscription?.storeSubscriptionId && subscription.isActive()) return 'active';
    try {
      const held = await deps.storeClient.getEntitlements(userId);
      return held.active ? 'confirming' : 'none';
    } catch (err) {
      logger.warn({ err }, 'Could not ask the store what the buyer holds');
      return 'unknown';
    }
  }

  async function handleCheckoutStatus(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;
    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }
    const subscription = await subscriptionRepo.findByUserId(userId);
    res.json({ success: true, state: await checkoutState(userId, subscription) });
  }

  async function handlePortal(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;

    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }

    const billingUrl = `${webOrigin(req)}/dashboard/billing`;

    // Past-due customers need this page most: it is where they fix the card.
    const subscription = await subscriptionRepo.findByUserId(userId);
    if (subscription?.storeSubscriptionId && hasRunningStoreSubscription(subscription)) {
      const url = await deps.storeClient.updatePaymentMethod(
        subscription.storeSubscriptionId,
        billingUrl
      );
      res.json({ success: true, hasPortal: true, manageUrl: url, url });
      return;
    }

    res.json({
      success: true,
      hasPortal: false,
      manageUrl: billingUrl,
      url: billingUrl,
      message: 'Manage your subscription from the billing page.',
    });
  }

  /** What the buyer sees when the store refuses a plan change: no raw store text. */
  function planChangeFailure(err: unknown): unknown {
    if (!(err instanceof ExternalServiceError)) return err;
    const details = (err.details ?? {}) as { status?: number; code?: string | null };
    logger.warn(
      { storeStatus: details.status, storeCode: details.code },
      'Store refused or failed a plan change'
    );
    if (details.status === 402) {
      return new AppError(
        'Your card could not be charged for this change. Update your card and try again.',
        { status: 402, code: 'PLAN_CHANGE_PAYMENT_FAILED' }
      );
    }
    return new AppError(
      'We could not change your plan right now. Nothing was changed. Try again later or contact support.',
      { status: 502, code: 'PLAN_CHANGE_FAILED' }
    );
  }

  async function handleChangePlan(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;
    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }

    const { plan, billingCycle, confirmed } = req.body as {
      plan?: string;
      billingCycle?: unknown;
      confirmed?: boolean;
    };

    if (confirmed !== true) {
      throw new AppError('Plan change requires confirmation', {
        status: 400,
        code: 'CONFIRMATION_REQUIRED',
      });
    }

    if (!isSelfServePurchasablePlan(plan)) {
      throw new ValidationError('Invalid plan');
    }

    const subscription = await subscriptionRepo.findByUserId(userId);
    const storeSubscriptionId = subscription?.storeSubscriptionId;
    if (!subscription || !storeSubscriptionId || !canChangeStorePlan(subscription)) {
      throw new ConflictError('There is no paid subscription to change');
    }

    if (subscription.cancelAtPeriodEnd) {
      throw new AppError(
        'Cannot change plan while your subscription is set to cancel at period end',
        { status: 409, code: 'SUBSCRIPTION_CANCELING' }
      );
    }

    const currentCycle = subscription.billingCycle ?? 'monthly';
    const validCycle = parseBillingCycle(billingCycle, currentCycle);
    if (!validCycle) {
      throw new ValidationError('Invalid billing cycle');
    }

    if (subscription.plan === plan && currentCycle === validCycle) {
      throw new ValidationError('You are already on this plan and billing cycle');
    }

    const ownedCount = await countOwnedStudents(deps.database, userId);
    if (planLimitBlocksDowngrade(plan, ownedCount)) {
      const maxStudents = PLAN_FEATURES[plan].maxStudents;
      throw new AppError(
        `Your household has ${ownedCount} student${ownedCount === 1 ? '' : 's'}. Remove students down to ${maxStudents} or fewer before switching to ${plan}.`,
        {
          status: 409,
          code: 'PLAN_LIMIT',
          details: { currentCount: ownedCount, maxStudents, targetPlan: plan },
        }
      );
    }

    // The store decides when the change applies (its provider may offer only
    // "now"), so no `effective` is sent; its answer says what happened.
    let storeResult;
    try {
      storeResult = await deps.storeClient.changePlan(storeSubscriptionId, {
        plan: resolveStoreSku(plan, validCycle),
      });
    } catch (err) {
      throw planChangeFailure(err);
    }

    const deferred = Boolean(storeResult.pendingPlanKey) || storeResult.effective === 'next_period';

    if (!deferred) {
      const storePeriodEnd = storeResult.currentPeriodEnd
        ? new Date(storeResult.currentPeriodEnd)
        : null;
      const currentPeriodEnd =
        storePeriodEnd && !Number.isNaN(storePeriodEnd.getTime())
          ? storePeriodEnd
          : subscription.currentPeriodEnd;
      await subscriptionRepo.update(userId, {
        plan,
        billingCycle: validCycle,
        ...(currentPeriodEnd ? { currentPeriodEnd } : {}),
      });
      try {
        await new UserRepository(deps.database).updateSubscription(userId, {
          plan,
          status: subscription.status,
        });
      } catch {
        // Best-effort: the subscriptions collection is authoritative
      }
    }
    // A change scheduled for the next period leaves the plan alone until the
    // store's subscription.changed webhook reports it, so the buyer keeps what
    // they paid for until then.

    const current = (await subscriptionRepo.findByUserId(userId)) ?? subscription;
    res.json({
      success: true,
      effective: deferred ? 'next_period' : 'now',
      ...(deferred ? { pendingPlan: { plan, billingCycle: validCycle } } : {}),
      subscription: subscriptionView(current),
    });
  }

  async function handleCancel(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;

    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }

    const subscription = await subscriptionRepo.findByUserId(userId);
    if (!subscription?.storeSubscriptionId || !canCancelStoreSubscription(subscription)) {
      throw new ConflictError('There is no paid subscription to cancel');
    }

    // Past due: nothing is paid for this period, so it ends now and the bill is not retried.
    if (subscription.status === 'past_due') {
      await endPastDueStoreSubscription(
        { database: deps.database, storeClient: deps.storeClient },
        { userId, storeSubscriptionId: subscription.storeSubscriptionId }
      );
      const ended = await subscriptionRepo.findByUserId(userId);
      res.json({ success: true, subscription: subscriptionView(ended ?? subscription) });
      return;
    }

    const result = await deps.storeClient.cancelSubscription(subscription.storeSubscriptionId);
    const currentPeriodEnd = result.currentPeriodEnd
      ? new Date(result.currentPeriodEnd)
      : subscription.currentPeriodEnd;
    await subscriptionRepo.update(userId, { cancelAtPeriodEnd: true, currentPeriodEnd });

    // The whole view, as GET /subscription gives it: the page replaces what it holds with this.
    res.json({
      success: true,
      subscription: {
        ...subscriptionView(subscription),
        currentPeriodEnd,
        cancelAtPeriodEnd: true,
        canCancel: false,
      },
    });
  }

  async function handleGetSubscription(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;

    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }

    const subscription = await subscriptionRepo.findByUserId(userId);
    if (!subscription) {
      const effectivePlan = 'free' as SubscriptionPlan;
      res.json({
        success: true,
        subscription: {
          plan: 'free',
          status: 'active',
          effectivePlan,
          maxStudents: PLAN_FEATURES.free.maxStudents,
          features: planFeaturesForApi(effectivePlan),
          featureLines: [...planFeatureLines(effectivePlan)],
          canChangePlan: false,
          hasStoreSubscription: false,
          canCancel: false,
          endedForMissedPayment: false,
          endedForRefund: false,
        },
      });
      return;
    }

    res.json({ success: true, subscription: subscriptionView(subscription) });
  }

  async function handleRedeemCoupon(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;
    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }

    const { code, plan } = req.body as { code?: string; plan?: SubscriptionPlan };
    if (!code) {
      throw new ValidationError('code is required');
    }

    const validation = await couponRepo.validateCode(code);
    if (!validation.valid || !validation.coupon) {
      throw new ValidationError(validation.error ?? 'Invalid coupon');
    }

    const coupon = validation.coupon;

    if (coupon.type !== 'trial_extension' && coupon.type !== 'free_plan') {
      throw new ValidationError('This coupon must be applied at checkout, not redeemed directly');
    }

    if (coupon.plan && plan && coupon.plan !== plan) {
      throw new ValidationError(`This coupon is only valid for the ${coupon.plan} plan`);
    }

    const existing = await subscriptionRepo.findByUserId(userId);
    if (existing && existing.effectivePlan() !== 'free') {
      throw new ConflictError('You already have an active subscription');
    }
    // A paused or lapsed store subscription has free limits and is still the store's:
    // a coupon trial written over it would hide a subscription that can bill again.
    if (hasRunningStoreSubscription(existing)) {
      throw new ConflictError(
        'You already have a subscription. Manage it from the billing page before using a coupon.'
      );
    }

    const targetPlan: SubscriptionPlan = coupon.plan ?? plan ?? 'starter';
    const now = new Date();
    const trialEnd = new Date(now);

    if (coupon.type === 'trial_extension') {
      trialEnd.setDate(trialEnd.getDate() + coupon.value);
    } else {
      const months = coupon.value === 0 ? 12 : coupon.value;
      trialEnd.setMonth(trialEnd.getMonth() + months);
    }

    if (existing) {
      await subscriptionRepo.update(userId, {
        plan: targetPlan,
        status: 'trialing',
        currentPeriodStart: now,
        currentPeriodEnd: trialEnd,
        billingCycle: 'monthly',
        trialStart: now,
        trialEnd,
      } as Parameters<typeof subscriptionRepo.update>[1]);
    } else {
      await subscriptionRepo.create({
        userId,
        plan: targetPlan,
        status: 'trialing',
        currentPeriodStart: now,
        currentPeriodEnd: trialEnd,
        billingCycle: 'monthly',
        trialStart: now,
        trialEnd,
      });
    }

    await couponRepo.recordRedemption(code, userId);

    res.json({
      success: true,
      subscription: {
        plan: targetPlan,
        status: 'trialing',
        trialEnd: trialEnd.toISOString(),
      },
      message: coupon.discountLabel(),
    });
  }

  async function handleGetInvoices(req: IAuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.userId;

    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }

    const limit = parseInt(req.query['limit'] as string) || 10;
    const payments = await paymentRepo.findByUserId(userId);

    const invoices = payments.slice(0, limit).map((p) => ({
      id: p.storePaymentId ?? p._id?.toString(),
      amount: p.amount / 100,
      currency: p.currency,
      status: p.status,
      date: p.createdAt instanceof Date ? p.createdAt.toISOString() : String(p.createdAt),
      pdfUrl: p.receiptUrl,
      hostedUrl: p.receiptUrl,
    }));

    res.json({
      success: true,
      invoices,
    });
  }

  /**
   * Origin for store return URLs: the caller's Origin when it is one of this server's
   * own web origins, else the configured web app. A caller cannot name anywhere else.
   */
  function webOrigin(req: IAuthenticatedRequest): string {
    const trim = (value: string): string => value.trim().replace(/\/$/, '');
    const fallback = trim(deps.webBaseUrl ?? 'http://localhost:2800');
    const origin = req.headers.origin;
    if (!origin) return fallback;
    const own = [fallback, ...(deps.returnOrigins ?? []).map(trim)];
    return own.includes(trim(origin)) ? trim(origin) : fallback;
  }

  return router;
}
