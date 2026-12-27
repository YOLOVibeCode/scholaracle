import { ExternalServiceError } from '@scholaracle/contracts';
import type { BillingCycle, SubscriptionPlan } from '@scholaracle/database';
import { createHmac, randomBytes } from 'node:crypto';
import type { INoctusoftStoreConfig } from './resolveNoctusoftStoreConfig';
import { resolveStoreSku } from './planStoreSkus';
import type { INoctusoftStoreCheckoutResult } from './types';

export interface ICreateNoctusoftCheckoutParams {
  readonly userId: string;
  readonly email: string;
  readonly plan: SubscriptionPlan;
  readonly billingCycle: BillingCycle;
  /**
   * The one page the store sends the buyer back to, paid or not: a buy link carries no
   * separate address for a buyer who backs out. So the address proves nothing about payment.
   */
  readonly returnUrl: string;
}

/** What the store holds for one buyer in this store row and mode (GET /entitlements). */
export interface IStoreEntitlements {
  /** True while the store holds a subscription for the buyer that has not ended. */
  readonly active: boolean;
  /** The store's subscription state (`active`, `trialing`, `past_due`, …), or null. */
  readonly status: string | null;
  /** The catalog key of the plan the buyer holds (`family-monthly`), or null. */
  readonly planKey: string | null;
  readonly subscriptionRef: string | null;
}

export interface IStoreCancelOptions {
  /** False ends the subscription now instead of at the end of the paid period. */
  readonly atPeriodEnd?: boolean;
}

export interface IStoreCancelResult {
  readonly cancelAtPeriodEnd: boolean;
  readonly currentPeriodEnd: string | null;
}

export interface IStoreRefundParams {
  readonly amountCents?: number;
  readonly reason?: string;
  readonly idempotencyKey: string;
}

export interface IStoreRefundResult {
  readonly refundRef: string;
  readonly status: string;
  readonly amountCents: number;
}

/** The store's answer to a refund asked by subscription (POST /subscriptions/:ref/refund). */
export interface IStoreSubscriptionRefundResult extends IStoreRefundResult {
  /**
   * The payment the store refunded: the one the subscription last took. The store's
   * purchase.refunded event names the same payment. Null when the store named none.
   */
  readonly paymentRef: string | null;
}

/** One thing a buyer bought in this store row and mode (a row of GET /purchases). */
export interface IStorePurchase {
  /** Set on a subscription's row; such a row names no payment. */
  readonly subscriptionRef: string | null;
  readonly paymentRef: string | null;
  /** The store's state: pending, paid, partially_refunded, refunded, disputed, failed or ended. */
  readonly status: string | null;
  /**
   * A subscription's lifecycle (active, trialing, past_due, paused, canceled, …). `status`
   * hides it once the row is refunded or disputed, and such a subscription can still bill.
   */
  readonly subscriptionStatus?: string | null;
  /** The catalog key of the plan a subscription's row is for. */
  readonly planKey?: string | null;
  /** What has gone back so far, over every payment of the row; null when an amount is unknown. */
  readonly refundedCents: number | null;
  /** State of the row's latest refund: pending, succeeded or failed; null when there is none. */
  readonly lastRefundStatus: string | null;
  readonly lastRefundCents: number | null;
  /** Moves with every later event of the purchase, a refund included. */
  readonly updatedAt: string | null;
}

export type StorePlanChangeEffective = 'now' | 'next_period';

export interface IStoreChangePlanParams {
  readonly plan: string;
  /**
   * Leave unset to let the store apply what its provider offers (a Stripe store
   * offers only `now`; the store answers 422 CAPABILITY_UNSUPPORTED for anything else).
   */
  readonly effective?: StorePlanChangeEffective;
}

/** The store's swap-plan answer: its subscription view plus when the change applies. */
export interface IStoreChangePlanResult {
  readonly status?: string | null;
  /** The plan the subscription is on right now. */
  readonly planKey?: string | null;
  /** Set when the change is scheduled for the next period instead of applied. */
  readonly pendingPlanKey?: string | null;
  readonly currentPeriodEnd?: string | null;
  readonly effective?: StorePlanChangeEffective | null;
}

export interface INoctusoftStoreClient {
  createCheckout(params: ICreateNoctusoftCheckoutParams): Promise<INoctusoftStoreCheckoutResult>;
  /**
   * What the store holds for this buyer. The store learns of a payment before its event
   * reaches this server, so this answers "did they pay?" in the gap between the two.
   */
  getEntitlements(userId: string): Promise<IStoreEntitlements>;
  /**
   * Cancels at the end of the paid period (the default), or at once with
   * `atPeriodEnd: false`. The store sends subscription.canceled when it ends.
   */
  cancelSubscription(
    subscriptionRef: string,
    options?: IStoreCancelOptions
  ): Promise<IStoreCancelResult>;
  /** The store-hosted page where the buyer replaces their card. */
  updatePaymentMethod(subscriptionRef: string, returnUrl: string): Promise<string>;
  changePlan(
    subscriptionRef: string,
    params: IStoreChangePlanParams
  ): Promise<IStoreChangePlanResult>;
  refundPayment(paymentRef: string, params: IStoreRefundParams): Promise<IStoreRefundResult>;
  /**
   * Refunds the payment a subscription last took. A subscription's first bill reaches this
   * server with no payment ref (the store never forwards that invoice), so it can only be
   * refunded by its subscription. The store does not cancel the subscription.
   */
  refundSubscription(
    subscriptionRef: string,
    params: IStoreRefundParams
  ): Promise<IStoreSubscriptionRefundResult>;
  /** What the buyer has bought in this store row and mode, refunds included. */
  getPurchases(userId: string): Promise<readonly IStorePurchase[]>;
}

/** How many of one buyer's purchases are read; a buyer has a handful. */
const PURCHASES_PAGE = 200;

function signBuyLink(args: {
  secret: string;
  store: string;
  code: string;
  user: string;
  email: string;
  returnUrl: string;
  baseUrl: string;
}): { url: string; sessionId: string } {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const nonce = randomBytes(12).toString('hex');
  const qty = 1;
  const mac = [
    'buy-link-v1',
    args.store,
    args.code,
    args.user,
    args.email,
    args.returnUrl,
    qty,
    exp,
    nonce,
  ]
    .map((p) => (p == null ? '' : String(p)))
    .join('|');
  const sig = createHmac('sha256', args.secret).update(mac).digest('hex');
  const q = new URLSearchParams({
    user: args.user,
    email: args.email,
    return: args.returnUrl,
    qty: String(qty),
    exp: String(exp),
    nonce,
    sig,
  });
  const base = args.baseUrl.replace(/\/$/, '');
  return {
    url: `${base}/buy/${encodeURIComponent(args.store)}/${encodeURIComponent(args.code)}?${q}`,
    sessionId: `buy:${nonce}`,
  };
}

/**
 * Talks to the Noctusoft store (noctusoft-relay docs/api/store/README.md).
 * Checkout is a signed buy link; subscription and refund calls use the
 * product's relay key. Every ref is the store's opaque ref.
 */
export class NoctusoftStoreClient implements INoctusoftStoreClient {
  private readonly _config: INoctusoftStoreConfig;
  private readonly _fetch: typeof fetch;

  public constructor(config: INoctusoftStoreConfig, fetchImpl: typeof fetch = globalThis.fetch) {
    this._config = config;
    this._fetch = fetchImpl;
  }

  public async createCheckout(
    params: ICreateNoctusoftCheckoutParams
  ): Promise<INoctusoftStoreCheckoutResult> {
    const sku = resolveStoreSku(params.plan, params.billingCycle);
    if (!this._config.webhookSecret) {
      throw new ExternalServiceError('RELAY_WEBHOOK_SECRET is required to mint store buy links');
    }
    try {
      const link = signBuyLink({
        secret: this._config.webhookSecret,
        store: this._config.storeAlias,
        code: sku,
        user: params.userId,
        email: params.email,
        returnUrl: params.returnUrl,
        baseUrl: this._config.baseUrl,
      });
      return { url: link.url, sessionId: link.sessionId };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new ExternalServiceError(`Store checkout failed: ${detail}`);
    }
  }

  public async getEntitlements(userId: string): Promise<IStoreEntitlements> {
    const body = await this._request<{
      active?: boolean;
      plan?: string | null;
      subscription?: {
        ref?: string | null;
        status?: string | null;
        planKey?: string | null;
      } | null;
    }>('GET', `/entitlements?userId=${encodeURIComponent(userId)}`);
    const subscription = body.subscription ?? null;
    return {
      active: body.active === true,
      status: subscription?.status ?? null,
      planKey: subscription?.planKey ?? body.plan ?? null,
      subscriptionRef: subscription?.ref ?? null,
    };
  }

  public async cancelSubscription(
    subscriptionRef: string,
    options: IStoreCancelOptions = {}
  ): Promise<IStoreCancelResult> {
    const body = await this._post<{
      cancelAtPeriodEnd?: boolean;
      currentPeriodEnd?: string | null;
    }>(`/subscriptions/${encodeURIComponent(subscriptionRef)}/cancel`, {
      atPeriodEnd: options.atPeriodEnd !== false,
    });
    return {
      cancelAtPeriodEnd: body.cancelAtPeriodEnd === true,
      currentPeriodEnd: body.currentPeriodEnd ?? null,
    };
  }

  public async updatePaymentMethod(subscriptionRef: string, returnUrl: string): Promise<string> {
    const body = await this._post<{ step?: { kind?: string; url?: string } }>(
      `/subscriptions/${encodeURIComponent(subscriptionRef)}/update-payment-method`,
      { returnUrl }
    );
    if (body.step?.kind !== 'redirect' || !body.step.url) {
      throw new ExternalServiceError('Store did not return a card update page');
    }
    return body.step.url;
  }

  public async changePlan(
    subscriptionRef: string,
    params: IStoreChangePlanParams
  ): Promise<IStoreChangePlanResult> {
    const body = await this._post<{
      status?: string | null;
      planKey?: string | null;
      pendingPlanKey?: string | null;
      currentPeriodEnd?: string | null;
      effective?: StorePlanChangeEffective | null;
    }>(`/subscriptions/${encodeURIComponent(subscriptionRef)}/change-plan`, {
      plan: params.plan,
      ...(params.effective ? { effective: params.effective } : {}),
    });
    return {
      status: body.status ?? null,
      planKey: body.planKey ?? null,
      pendingPlanKey: body.pendingPlanKey ?? null,
      currentPeriodEnd: body.currentPeriodEnd ?? null,
      effective: body.effective ?? null,
    };
  }

  public async refundPayment(
    paymentRef: string,
    params: IStoreRefundParams
  ): Promise<IStoreRefundResult> {
    const body = await this._post<{ refundRef: string; status: string; amountCents: number }>(
      `/payments/${encodeURIComponent(paymentRef)}/refund`,
      {
        ...(params.amountCents !== undefined ? { amountCents: params.amountCents } : {}),
        ...(params.reason !== undefined ? { reason: params.reason } : {}),
        idempotencyKey: params.idempotencyKey,
      }
    );
    return { refundRef: body.refundRef, status: body.status, amountCents: body.amountCents };
  }

  public async refundSubscription(
    subscriptionRef: string,
    params: IStoreRefundParams
  ): Promise<IStoreSubscriptionRefundResult> {
    const body = await this._post<{
      refundRef: string;
      paymentRef?: string | null;
      status: string;
      amountCents: number;
    }>(`/subscriptions/${encodeURIComponent(subscriptionRef)}/refund`, {
      ...(params.amountCents !== undefined ? { amountCents: params.amountCents } : {}),
      ...(params.reason !== undefined ? { reason: params.reason } : {}),
      idempotencyKey: params.idempotencyKey,
    });
    return {
      refundRef: body.refundRef,
      paymentRef: body.paymentRef ?? null,
      status: body.status,
      amountCents: body.amountCents,
    };
  }

  public async getPurchases(userId: string): Promise<readonly IStorePurchase[]> {
    const body = await this._request<{
      purchases?: ReadonlyArray<{
        subscriptionRef?: string | null;
        paymentRef?: string | null;
        status?: string | null;
        subscriptionStatus?: string | null;
        plan?: string | null;
        refundedCents?: number | null;
        lastRefundStatus?: string | null;
        lastRefundCents?: number | null;
        updatedAt?: string | null;
      }> | null;
    }>('GET', `/purchases?userId=${encodeURIComponent(userId)}&limit=${PURCHASES_PAGE}`);
    return (body.purchases ?? []).map((row) => ({
      subscriptionRef: row.subscriptionRef ?? null,
      paymentRef: row.paymentRef ?? null,
      status: row.status ?? null,
      subscriptionStatus: row.subscriptionStatus ?? null,
      planKey: row.plan ?? null,
      refundedCents: typeof row.refundedCents === 'number' ? row.refundedCents : null,
      lastRefundStatus: row.lastRefundStatus ?? null,
      lastRefundCents: typeof row.lastRefundCents === 'number' ? row.lastRefundCents : null,
      updatedAt: row.updatedAt ?? null,
    }));
  }

  private _post<T>(path: string, payload: Record<string, unknown>): Promise<T> {
    return this._request<T>('POST', path, payload);
  }

  private async _request<T>(
    method: 'GET' | 'POST',
    path: string,
    payload?: Record<string, unknown>
  ): Promise<T> {
    const url = `${this._config.baseUrl.replace(/\/$/, '')}${path}`;
    let res: Response;
    try {
      res = await this._fetch(url, {
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
          'X-Api-Key': this._config.apiKey,
          'X-Test-Store': this._config.storeAlias,
          'X-Store-Mode': this._config.storeMode,
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new ExternalServiceError(`Store request failed: ${detail}`);
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const err = (parsed ?? {}) as { error?: string; code?: string };
      throw new ExternalServiceError(
        `Store ${res.status} ${err.code ?? 'ERROR'}: ${err.error ?? 'request failed'}`,
        { status: res.status, code: err.code ?? null }
      );
    }
    return (parsed ?? {}) as T;
  }
}
