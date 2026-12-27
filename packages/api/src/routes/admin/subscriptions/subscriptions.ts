import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import { SubscriptionRepository, AuditLogRepository } from '@scholaracle/database';
import { AdminAuthService } from '@scholaracle/auth';
import { ExternalServiceError, NotFoundError, ValidationError } from '@scholaracle/contracts';
import {
  adminAuthMiddleware,
  type IAdminAuthenticatedRequest,
} from '../../../middleware/adminAuth';
import { asyncHandler } from '../../../middleware/asyncHandler';
import type { INoctusoftStoreClient } from '../../../services/noctusoft-store/NoctusoftStoreClient';
import { cancelAtStoreNow } from '../../../services/billing/endStoreSubscriptionNow';
import {
  changePlanAsAdmin,
  reactivateAsAdmin,
  type AdminStoreClient,
  type IAdminStoreDeps,
} from '../../../services/billing/adminStoreSubscription';

export interface ISubscriptionsRouterConfig {
  readonly database: Db;
  readonly jwtSecret: string;
  /**
   * Carries an admin's cancel, plan change and reactivate to the store. Absent when store
   * billing is not configured: a subscription the store holds is then not changed at all.
   */
  readonly storeClient?: Pick<INoctusoftStoreClient, 'cancelSubscription'> & AdminStoreClient;
}

/**
 * What cancelling did at the store: `cancelled` (the store ended it now), `already-ended`
 * (the store answered it has no such running subscription), or `none` (the plan was never
 * the store's: a coupon trial or a plan granted here).
 */
type AdminCancelStoreEffect = 'cancelled' | 'already-ended' | 'none';

async function handleGetSubscriptions(
  req: Request,
  res: Response,
  subscriptionRepository: SubscriptionRepository
): Promise<void> {
  const status = req.query['status'] as string | undefined;
  const plan = req.query['plan'] as string | undefined;
  const userId = req.query['userId'] as string | undefined;

  const filter: Record<string, unknown> = {};

  if (status) {
    filter['status'] = status;
  }
  if (plan) {
    filter['plan'] = plan;
  }
  if (userId) {
    filter['userId'] = userId;
  }

  const subscriptions = await subscriptionRepository.findAll(filter);

  res.status(200).json({
    success: true,
    data: subscriptions.map((sub) => ({
      id: sub._id?.toString(),
      userId: sub.userId,
      plan: sub.plan,
      status: sub.status,
      billingCycle: sub.billingCycle,
      currentPeriodStart: sub.currentPeriodStart.toISOString(),
      currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      canceledAt: sub.cancelledAt?.toISOString(),
      createdAt: sub.createdAt.toISOString(),
      updatedAt: sub.updatedAt.toISOString(),
    })),
  });
}

async function handleGetSubscription(
  req: Request,
  res: Response,
  subscriptionRepository: SubscriptionRepository
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('Subscription ID is required');
  }

  const subscription = await subscriptionRepository.findById(id);

  if (!subscription) {
    throw new NotFoundError('Subscription not found');
  }

  res.status(200).json({
    success: true,
    data: {
      id: subscription._id?.toString(),
      userId: subscription.userId,
      plan: subscription.plan,
      status: subscription.status,
      billingCycle: subscription.billingCycle,
      currentPeriodStart: subscription.currentPeriodStart.toISOString(),
      currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
      events: subscription.events,
      createdAt: subscription.createdAt.toISOString(),
    },
  });
}

async function handleChangePlan(
  req: Request,
  res: Response,
  storeDeps: IAdminStoreDeps,
  auditLogRepository: AuditLogRepository,
  adminId: string,
  adminEmail: string
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('User ID is required');
  }

  const { plan } = req.body;
  if (!plan) {
    throw new ValidationError('Plan is required');
  }

  const {
    subscription: updated,
    previousPlan,
    store,
  } = await changePlanAsAdmin(storeDeps, { userId: id, plan: String(plan), adminId });

  // Create audit log
  await auditLogRepository.create({
    adminUserId: adminId,
    adminEmail,
    action: 'subscription:upgrade',
    entityType: 'subscription',
    entityId: id,
    changes: [{ field: 'plan', oldValue: previousPlan, newValue: plan }],
    metadata: { store },
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? 'unknown',
  });

  res.status(200).json({
    success: true,
    store,
    data: {
      id: updated._id?.toString(),
      plan: updated.plan,
      status: updated.status,
    },
  });
}

async function handleCancelSubscription(
  req: Request,
  res: Response,
  subscriptionRepository: SubscriptionRepository,
  auditLogRepository: AuditLogRepository,
  adminId: string,
  adminEmail: string,
  storeClient: ISubscriptionsRouterConfig['storeClient']
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('User ID is required');
  }

  const { reason } = req.body;
  const subscription = await subscriptionRepository.findByUserId(id);
  if (!subscription) {
    throw new NotFoundError('Subscription not found');
  }

  // The store goes first. A plan cancelled here while the store still held the
  // subscription kept being billed, and each renewal was then refused as a revival.
  // When the store fails this throws and nothing changes here.
  let store: AdminCancelStoreEffect = 'none';
  if (subscription.storeSubscriptionId) {
    if (!storeClient) {
      throw new ExternalServiceError(
        'Store billing is not configured on this API, so the store subscription cannot be cancelled. Nothing was changed.'
      );
    }
    const isCancelled = await cancelAtStoreNow(storeClient, subscription.storeSubscriptionId, id);
    store = isCancelled ? 'cancelled' : 'already-ended';
  }

  const success = await subscriptionRepository.cancel(id, reason);

  if (!success) {
    throw new NotFoundError('Subscription not found');
  }

  // Create audit log
  await auditLogRepository.create({
    adminUserId: adminId,
    adminEmail,
    action: 'subscription:cancel',
    entityType: 'subscription',
    entityId: id,
    reason,
    metadata: { store },
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? 'unknown',
  });

  res.status(200).json({
    success: true,
    store,
  });
}

async function handleReactivateSubscription(
  req: Request,
  res: Response,
  storeDeps: IAdminStoreDeps,
  auditLogRepository: AuditLogRepository,
  adminId: string,
  adminEmail: string
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('User ID is required');
  }

  const store = await reactivateAsAdmin(storeDeps, id);

  // Create audit log
  await auditLogRepository.create({
    adminUserId: adminId,
    adminEmail,
    action: 'subscription:reactivate',
    entityType: 'subscription',
    entityId: id,
    metadata: { store },
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? 'unknown',
  });

  res.status(200).json({
    success: true,
    store,
  });
}

async function handleExtendTrial(
  req: Request,
  res: Response,
  subscriptionRepository: SubscriptionRepository,
  auditLogRepository: AuditLogRepository,
  adminId: string,
  adminEmail: string
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('User ID is required');
  }

  const { days, reason } = req.body as { days?: number; reason?: string };
  if (!reason) {
    throw new ValidationError('reason is required');
  }
  const nDays = Number(days);
  if (!Number.isFinite(nDays) || nDays <= 0) {
    throw new ValidationError('days must be a positive number');
  }

  const updated = await subscriptionRepository.extendTrial(id, nDays, adminId, reason);
  if (!updated) {
    throw new NotFoundError('Subscription not found or not trialing');
  }

  await auditLogRepository.create({
    adminUserId: adminId,
    adminEmail,
    action: 'subscription:extend_trial',
    entityType: 'subscription',
    entityId: updated._id?.toString() ?? id,
    reason,
    metadata: { days: nDays },
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? 'unknown',
  });

  res.status(200).json({ success: true });
}

export function subscriptionsRouter(config: ISubscriptionsRouterConfig): Router {
  const router = Router();
  const subscriptionRepository = new SubscriptionRepository(config.database);
  const auditLogRepository = new AuditLogRepository(config.database);
  const adminAuthService = new AdminAuthService(config.database, config.jwtSecret);
  const storeDeps: IAdminStoreDeps = {
    database: config.database,
    ...(config.storeClient ? { storeClient: config.storeClient } : {}),
  };

  // Apply admin auth middleware to all routes
  router.use(adminAuthMiddleware(adminAuthService));

  router.get(
    '/',
    asyncHandler((req: Request, res: Response) =>
      handleGetSubscriptions(req, res, subscriptionRepository)
    )
  );

  router.get(
    '/:id',
    asyncHandler((req: Request, res: Response) =>
      handleGetSubscription(req, res, subscriptionRepository)
    )
  );

  router.put(
    '/:id/plan',
    asyncHandler((req: Request, res: Response) => {
      const authReq = req as IAdminAuthenticatedRequest;
      return handleChangePlan(
        req,
        res,
        storeDeps,
        auditLogRepository,
        authReq.adminId!,
        authReq.adminEmail!
      );
    })
  );

  router.post(
    '/:id/cancel',
    asyncHandler((req: Request, res: Response) => {
      const authReq = req as IAdminAuthenticatedRequest;
      return handleCancelSubscription(
        req,
        res,
        subscriptionRepository,
        auditLogRepository,
        authReq.adminId!,
        authReq.adminEmail!,
        config.storeClient
      );
    })
  );

  router.post(
    '/:id/reactivate',
    asyncHandler((req: Request, res: Response) => {
      const authReq = req as IAdminAuthenticatedRequest;
      return handleReactivateSubscription(
        req,
        res,
        storeDeps,
        auditLogRepository,
        authReq.adminId!,
        authReq.adminEmail!
      );
    })
  );

  router.post(
    '/:id/extend-trial',
    asyncHandler((req: Request, res: Response) => {
      const authReq = req as IAdminAuthenticatedRequest;
      return handleExtendTrial(
        req,
        res,
        subscriptionRepository,
        auditLogRepository,
        authReq.adminId!,
        authReq.adminEmail!
      );
    })
  );

  return router;
}
