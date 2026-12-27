/**
 * Admin plan change and Reactivate, kept in step with the store.
 *
 * Both once changed only the row here. A plan changed here kept being billed at the old
 * price, and a plan reactivated here was given away: the store had ended the subscription
 * and never billed it again.
 *
 * The store is asked first what it holds for the customer, because the ref recorded here
 * can be an old one (a coupon trial is written over an ended store plan and keeps its
 * ref). Every function throws when the store failed or refused, and then nothing here
 * has changed.
 */

import type { Db } from 'mongodb';
import {
  PLAN_FEATURES,
  SubscriptionRepository,
  UserRepository,
  type Subscription,
  type SubscriptionPlan,
} from '@scholaracle/database';
import {
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '@scholaracle/contracts';
import type { INoctusoftStoreClient } from '../noctusoft-store/NoctusoftStoreClient';
import { countOwnedStudents, planLimitBlocksDowngrade } from './planChange';
import { planFromStoreSku, resolveStoreSku } from '../noctusoft-store/planStoreSkus';

export type AdminStoreClient = Pick<INoctusoftStoreClient, 'getPurchases' | 'changePlan'>;

export interface IAdminStoreDeps {
  readonly database: Db;
  /** Absent when this server has no store keys; a plan with a store ref is then not touched. */
  readonly storeClient?: AdminStoreClient;
}

const PLANS = new Set<string>(['free', 'starter', 'premium', 'family', 'enterprise']);

const PAID_UP = new Set(['active', 'trialing']);

/** Subscription states in which the store can still bill. */
const RUNNING_AT_STORE = new Set(['active', 'trialing', 'past_due', 'paused']);

/** Purchase states that take access away while the subscription itself may still bill. */
const MONEY_WENT_BACK = new Set(['refunded', 'disputed']);

interface IHeldPlan {
  /** The store's word for the state: a lifecycle state, `refunded` or `disputed`. */
  readonly status: string;
  readonly planKey: string | null;
}

/**
 * The recorded subscription as the store holds it, or null when the store has ended it.
 * Read from the buyer's purchases, not their entitlements: those leave out a refunded or
 * disputed subscription, which can still be running.
 */
async function heldAtStore(
  deps: IAdminStoreDeps,
  userId: string,
  recordedRef: string
): Promise<IHeldPlan | null> {
  if (!deps.storeClient) {
    throw new ExternalServiceError(
      'Store billing is not configured on this API, so the store subscription cannot be checked. Nothing was changed.'
    );
  }
  const purchases = await deps.storeClient.getPurchases(userId);
  const row = purchases.find((purchase) => purchase.subscriptionRef === recordedRef);
  if (!row) {
    throw new ConflictError(
      'The store does not know the subscription recorded for this customer. Check the store console. Nothing was changed.'
    );
  }
  const isOtherRunning = purchases.some(
    (purchase) =>
      purchase.subscriptionRef !== null &&
      purchase.subscriptionRef !== recordedRef &&
      RUNNING_AT_STORE.has(purchase.subscriptionStatus ?? '')
  );
  if (isOtherRunning) {
    throw new ConflictError(
      'The store is billing a different subscription for this customer than the one recorded here. Check the store console. Nothing was changed.'
    );
  }
  if (row.subscriptionStatus === 'canceled' || row.status === 'ended') return null;
  const status =
    row.status !== null && MONEY_WENT_BACK.has(row.status)
      ? row.status
      : (row.subscriptionStatus ?? 'unknown');
  return { status, planKey: row.planKey ?? null };
}

/** Keeps the copy of the plan on the user in step; the subscriptions collection decides. */
async function copyToUser(database: Db, subscription: Subscription): Promise<void> {
  try {
    await new UserRepository(database).updateSubscription(subscription.userId, {
      plan: subscription.plan,
      status: subscription.status,
    });
  } catch {
    // Best-effort: the subscriptions collection is authoritative
  }
}

/** The limit a customer meets on the billing page: a plan must have room for their students. */
async function assertRoomForStudents(
  database: Db,
  userId: string,
  plan: SubscriptionPlan
): Promise<void> {
  const count = await countOwnedStudents(database, userId);
  if (!planLimitBlocksDowngrade(plan, count)) return;
  throw new ConflictError(
    `This customer has ${count} students and the ${plan} plan allows ${PLAN_FEATURES[plan].maxStudents}. Nothing was changed.`
  );
}

/** `none`: not a store plan. `next_period`: the store will change it later; unchanged here. */
export type AdminPlanChangeStoreEffect = 'now' | 'next_period' | 'none';

export interface IAdminPlanChangeResult {
  readonly subscription: Subscription;
  readonly previousPlan: SubscriptionPlan;
  readonly store: AdminPlanChangeStoreEffect;
}

/** Changes a customer's plan, at the store first when the store bills it. */
export async function changePlanAsAdmin(
  deps: IAdminStoreDeps,
  params: { readonly userId: string; readonly plan: string; readonly adminId: string }
): Promise<IAdminPlanChangeResult> {
  if (!PLANS.has(params.plan)) {
    throw new ValidationError('Invalid plan');
  }
  const plan = params.plan as SubscriptionPlan;
  const subscriptions = new SubscriptionRepository(deps.database);
  const current = await subscriptions.findByUserId(params.userId);
  if (!current) {
    throw new NotFoundError('Subscription not found');
  }

  let store: AdminPlanChangeStoreEffect = 'none';
  let currentPeriodEnd: Date | null = null;
  const ref = current.storeSubscriptionId;
  const held = ref ? await heldAtStore(deps, params.userId, ref) : null;
  if (ref && held && deps.storeClient) {
    if (plan === 'free') {
      throw new ConflictError(
        'The store bills this plan, so it cannot be changed to free. Cancel the subscription instead.'
      );
    }
    if (!PAID_UP.has(held.status) || !current.isActive()) {
      throw new ConflictError(
        `This subscription is ${current.status} here and ${held.status} at the store, so its plan cannot be changed. Nothing was changed.`
      );
    }
    if (current.cancelAtPeriodEnd) {
      throw new ConflictError(
        'This subscription is set to cancel at the end of its period, so its plan cannot be changed.'
      );
    }
    const cycle = current.billingCycle ?? 'monthly';
    const wanted = resolveStoreSku(plan, cycle);
    // Already so at the store (an earlier change made here only, or a retry): only the
    // row here is behind. No student limit then: the customer already pays for this plan.
    const atStore = planFromStoreSku(held.planKey);
    if (atStore?.plan === plan && atStore.billingCycle === cycle) {
      store = 'now';
    } else {
      await assertRoomForStudents(deps.database, params.userId, plan);
      const result = await deps.storeClient.changePlan(ref, { plan: wanted });
      store = result.pendingPlanKey || result.effective === 'next_period' ? 'next_period' : 'now';
      const end = result.currentPeriodEnd ? new Date(result.currentPeriodEnd) : null;
      currentPeriodEnd = end && !Number.isNaN(end.getTime()) ? end : null;
    }
  }

  if (store === 'none') {
    await assertRoomForStudents(deps.database, params.userId, plan);
  }

  // A change the store makes later is written here by its subscription.changed event.
  if (store === 'next_period') {
    return { subscription: current, previousPlan: current.plan, store };
  }

  let updated = await subscriptions.changePlan(params.userId, plan, params.adminId);
  if (updated && currentPeriodEnd) {
    updated = await subscriptions.update(params.userId, { currentPeriodEnd });
  }
  if (!updated) {
    throw new NotFoundError('Subscription not found');
  }
  await copyToUser(deps.database, updated);
  return { subscription: updated, previousPlan: current.plan, store };
}

/** `running`: the store still bills it. `none`: the plan was never the store's. */
export type AdminReactivateStoreEffect = 'running' | 'none';

/**
 * Makes a cancelled plan active again. The store cannot restart a subscription it has
 * ended, so a store plan comes back only while the store is still billing it (it was once
 * cancelled here only). Otherwise the customer has to buy again.
 */
export async function reactivateAsAdmin(
  deps: IAdminStoreDeps,
  userId: string
): Promise<AdminReactivateStoreEffect> {
  const subscriptions = new SubscriptionRepository(deps.database);
  const current = await subscriptions.findByUserId(userId);
  if (!current) {
    throw new NotFoundError('Subscription not found');
  }

  const ref = current.storeSubscriptionId;
  if (ref) {
    if (current.status !== 'cancelled') {
      throw new ConflictError('This subscription is not cancelled. Nothing was changed.');
    }
    const held = await heldAtStore(deps, userId, ref);
    if (!held) {
      throw new ConflictError(
        'The store has ended this subscription and cannot restart it. The customer can buy a plan again from their billing page. Nothing was changed.'
      );
    }
    if (!PAID_UP.has(held.status)) {
      throw new ConflictError(
        `The store shows this subscription as ${held.status}, so it cannot be reactivated. Nothing was changed.`
      );
    }
    // The plan that comes back is the one being paid for.
    const paidFor = planFromStoreSku(held.planKey);
    if (paidFor) {
      await subscriptions.update(userId, paidFor);
    }
  }

  if (!(await subscriptions.reactivate(userId))) {
    throw new NotFoundError('Subscription not found');
  }
  const updated = await subscriptions.findByUserId(userId);
  if (updated) await copyToUser(deps.database, updated);
  return ref ? 'running' : 'none';
}
