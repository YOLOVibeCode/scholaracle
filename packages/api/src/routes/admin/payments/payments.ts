import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import { PaymentRepository, AuditLogRepository } from '@scholaracle/database';
import { AdminAuthService } from '@scholaracle/auth';
import {
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '@scholaracle/contracts';
import {
  adminAuthMiddleware,
  type IAdminAuthenticatedRequest,
} from '../../../middleware/adminAuth';
import { requireAdminStepUp } from '../../../middleware/adminStepUp';
import { asyncHandler } from '../../../middleware/asyncHandler';
import type { INoctusoftStoreClient } from '../../../services/noctusoft-store/NoctusoftStoreClient';
import { endRefundedStoreSubscription } from '../../../services/billing/endStoreSubscriptionNow';
import { logger } from '../../../logger';

/**
 * What the refund did to the customer's plan: `ended` (it stopped now), `unchanged` (the
 * payment belongs to no plan here, an older subscription or a plan granted here), or
 * `pending` (the store could not cancel yet; its refund event retries it).
 */
type RefundPlanEffect = 'ended' | 'unchanged' | 'pending';
export interface IPaymentsRouterConfig {
  readonly database: Db;
  readonly jwtSecret: string;
  /** Refunds move money through the store; absent when store billing is not configured. */
  readonly storeClient?: INoctusoftStoreClient;
}

async function handleGetPayments(
  req: Request,
  res: Response,
  paymentRepository: PaymentRepository
): Promise<void> {
  const status = req.query['status'] as string | undefined;
  const userId = req.query['userId'] as string | undefined;

  let payments;
  if (userId) {
    payments = await paymentRepository.findByUserId(userId);
  } else {
    // Get all payments (limited)
    const collection = paymentRepository['_collection'];
    const filter: Record<string, unknown> = {};

    if (status) {
      filter['status'] = status;
    }

    const docs = await collection.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    payments = docs.map((doc: unknown) => doc);
  }

  res.status(200).json({
    success: true,
    data: Array.isArray(payments)
      ? payments.map(
          (payment: {
            _id?: { toString: () => string };
            userId: string;
            amount: number;
            currency: string;
            status: string;
            paymentMethod: string;
            createdAt?: Date;
          }) => ({
            id: payment._id?.toString(),
            userId: payment.userId,
            amount: payment.amount / 100, // Convert to dollars
            currency: payment.currency,
            status: payment.status,
            paymentMethod: payment.paymentMethod,
            createdAt: payment.createdAt?.toISOString(),
          })
        )
      : [],
  });
}

async function handleGetPayment(
  req: Request,
  res: Response,
  paymentRepository: PaymentRepository
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('Payment ID is required');
  }

  const payment = await paymentRepository.findById(id);

  if (!payment) {
    throw new NotFoundError('Payment not found');
  }

  res.status(200).json({
    success: true,
    data: {
      id: payment._id?.toString(),
      userId: payment.userId,
      amount: payment.amount / 100,
      currency: payment.currency,
      status: payment.status,
      paymentMethod: payment.paymentMethod,
      amountRefunded: payment.amountRefunded / 100,
      createdAt: payment.createdAt.toISOString(),
    },
  });
}

async function handleRefundPayment(
  req: Request,
  res: Response,
  paymentRepository: PaymentRepository,
  auditLogRepository: AuditLogRepository,
  adminId: string,
  adminEmail: string,
  config: IPaymentsRouterConfig
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('Payment ID is required');
  }

  const { amount, reason, recordOnly } = req.body as {
    amount?: number;
    reason?: string;
    recordOnly?: boolean;
  };

  if (!amount || !reason) {
    throw new ValidationError('Amount and reason are required');
  }

  const amountInCents = Math.round(amount * 100);

  const payment = await paymentRepository.findById(id);
  if (!payment) {
    throw new NotFoundError('Payment not found');
  }

  let refundRef: string | null = null;
  if (recordOnly !== true) {
    const idempotencyKey = `admin-refund:${id}:${payment.amountRefunded}:${amountInCents}`;
    if (payment.storePaymentId) {
      if (!config.storeClient) {
        throw new ExternalServiceError('Store billing is not configured on this API');
      }
      const refund = await config.storeClient.refundPayment(payment.storePaymentId, {
        amountCents: amountInCents,
        reason,
        idempotencyKey,
      });
      refundRef = refund.refundRef;
    } else {
      // A subscription's first bill is recorded with no payment ref (the store's start
      // event names none), so it is refunded by its subscription: the store refunds the
      // payment the subscription last took. That is this charge only while no later charge
      // of the subscription is recorded.
      const subscriptionRef = payment.storeSubscriptionId;
      const latest = subscriptionRef
        ? (await paymentRepository.findByStoreSubscriptionId(subscriptionRef))[0]
        : undefined;
      if (!subscriptionRef || latest?._id?.toString() !== id) {
        throw new ConflictError(
          'The store holds no payment ref for this charge. Refund it in the store console, then record it with recordOnly.'
        );
      }
      if (!config.storeClient) {
        throw new ExternalServiceError('Store billing is not configured on this API');
      }
      const refund = await config.storeClient.refundSubscription(subscriptionRef, {
        amountCents: amountInCents,
        reason,
        idempotencyKey,
      });
      refundRef = refund.refundRef;
      // The store's refund event names this payment; with the ref on the charge the event
      // is matched and the refund is not recorded twice.
      if (
        refund.paymentRef &&
        (await paymentRepository.findByStorePaymentId(refund.paymentRef)) === null
      ) {
        await paymentRepository.setStorePaymentIdIfMissing(id, refund.paymentRef);
      }
    }
  }

  const success = await paymentRepository.recordRefund(
    id,
    amountInCents,
    adminId,
    reason,
    refundRef ?? undefined
  );

  if (!success) {
    throw new NotFoundError('Payment not found');
  }

  // A refund stops the plan (owner's rule), in full or in part. The money has already
  // gone back, so a store failure here does not fail the request: the store's
  // purchase.refunded event ends the plan when it arrives.
  let planEffect: RefundPlanEffect = 'unchanged';
  try {
    const outcome = await endRefundedStoreSubscription(
      {
        database: config.database,
        ...(config.storeClient ? { storeClient: config.storeClient } : {}),
      },
      { userId: payment.userId, storeSubscriptionId: payment.storeSubscriptionId ?? null }
    );
    planEffect =
      outcome === 'ended' || outcome === 'ended-store-refused' || outcome === 'ended-without-store'
        ? 'ended'
        : 'unchanged';
  } catch (err) {
    planEffect = 'pending';
    logger.error(
      { err, paymentId: id },
      'Refund recorded; the plan could not be ended yet (the store will send the refund event)'
    );
  }

  // Create audit log
  await auditLogRepository.create({
    adminUserId: adminId,
    adminEmail,
    action: 'payment:refund',
    entityType: 'payment',
    entityId: id,
    reason,
    metadata: { amount: amountInCents, refundRef, recordOnly: recordOnly === true, planEffect },
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? 'unknown',
  });

  res.status(200).json({
    success: true,
    plan: planEffect,
  });
}

async function handleRetryPayment(
  req: Request,
  res: Response,
  paymentRepository: PaymentRepository,
  auditLogRepository: AuditLogRepository,
  adminId: string,
  adminEmail: string
): Promise<void> {
  const { id } = req.params;
  if (!id) {
    throw new ValidationError('Payment ID is required');
  }

  const payment = await paymentRepository.findById(id);
  if (!payment) {
    throw new NotFoundError('Payment not found');
  }

  if (payment.status === 'succeeded') {
    throw new ValidationError('Payment already succeeded — cannot retry');
  }

  await paymentRepository.updateStatus(id, 'retry_pending');

  // Create audit log
  await auditLogRepository.create({
    adminUserId: adminId,
    adminEmail,
    action: 'payment:retry',
    entityType: 'payment',
    entityId: id,
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? 'unknown',
  });

  res.status(200).json({
    success: true,
    message: 'Payment marked for retry. Customer will need to complete a new checkout.',
  });
}

export function paymentsRouter(config: IPaymentsRouterConfig): Router {
  const router = Router();
  const paymentRepository = new PaymentRepository(config.database);
  const auditLogRepository = new AuditLogRepository(config.database);
  const adminAuthService = new AdminAuthService(config.database, config.jwtSecret);

  // Apply admin auth middleware to all routes
  router.use(adminAuthMiddleware(adminAuthService));

  router.get(
    '/',
    asyncHandler((req: Request, res: Response) => handleGetPayments(req, res, paymentRepository))
  );

  router.get(
    '/:id',
    asyncHandler((req: Request, res: Response) => handleGetPayment(req, res, paymentRepository))
  );

  router.post(
    '/:id/refund',
    requireAdminStepUp({ database: config.database, jwtSecret: config.jwtSecret }),
    asyncHandler((req: Request, res: Response) => {
      const authReq = req as IAdminAuthenticatedRequest;
      return handleRefundPayment(
        req,
        res,
        paymentRepository,
        auditLogRepository,
        authReq.adminId!,
        authReq.adminEmail!,
        config
      );
    })
  );

  router.post(
    '/:id/retry',
    asyncHandler((req: Request, res: Response) => {
      const authReq = req as IAdminAuthenticatedRequest;
      return handleRetryPayment(
        req,
        res,
        paymentRepository,
        auditLogRepository,
        authReq.adminId!,
        authReq.adminEmail!
      );
    })
  );

  return router;
}
