import type { Db, Collection, Filter } from 'mongodb';
import { ObjectId } from 'mongodb';
import { Payment, type IPaymentData, type PaymentStatus } from '../../models/Payment';

type PaymentDocument = IPaymentData & { _id?: ObjectId };

export interface IPaymentReader {
  findById(id: string): Promise<Payment | null>;
  findByUserId(userId: string): Promise<readonly Payment[]>;
  findByStorePaymentId(storePaymentId: string): Promise<Payment | null>;
  /** Every charge recorded for one store subscription, newest first. */
  findByStoreSubscriptionId(storeSubscriptionId: string): Promise<readonly Payment[]>;
  /** Subscription charges with no store payment ref and not refunded in full, newest first. */
  findSubscriptionChargesWithoutStorePayment(limit: number): Promise<readonly Payment[]>;
  getRevenueByPeriod(startDate: Date, endDate: Date): Promise<number>;
  getLifetimeValueByUserId(userId: string): Promise<number>;
}

export interface IPaymentWriter {
  create(paymentData: IPaymentData): Promise<Payment>;
  updateStatus(id: string, status: PaymentStatus, failureReason?: string): Promise<boolean>;
  /**
   * Sets receiptUrl on a store payment when the row has none yet.
   * @returns true when updated, false when not found or receipt already set
   */
  setReceiptUrlIfMissing(storePaymentId: string, receiptUrl: string): Promise<boolean>;
  /** Names the store payment behind a charge recorded without one; never replaces a ref. */
  setStorePaymentIdIfMissing(id: string, storePaymentId: string): Promise<boolean>;
  /** Adds `amount` to what was already refunded, capped at the charge. */
  recordRefund(
    id: string,
    amount: number,
    refundedBy: string,
    reason?: string,
    refundId?: string
  ): Promise<boolean>;
}

export interface IPaymentRepository extends IPaymentReader, IPaymentWriter {}

/**
 * Repository for Payment model operations.
 */
export class PaymentRepository implements IPaymentRepository {
  private readonly _collection: Collection<IPaymentData & { _id?: ObjectId }>;

  constructor(database: Db) {
    this._collection = database.collection<IPaymentData & { _id?: ObjectId }>('payments');
  }

  /**
   * Create a new payment.
   *
   * @param paymentData - Payment data
   * @returns Created payment
   */
  public async create(paymentData: IPaymentData): Promise<Payment> {
    const now = new Date();
    const document = {
      ...paymentData,
      amountRefunded: 0,
      createdAt: now,
      updatedAt: now,
    };

    const result = await this._collection.insertOne(document);
    return new Payment(document, result.insertedId);
  }

  /**
   * Find payment by ID.
   *
   * @param id - Payment ID
   * @returns Payment or null if not found
   */
  public async findById(id: string): Promise<Payment | null> {
    const objectId = new ObjectId(id);
    const document = await this._collection.findOne({ _id: objectId });

    if (!document || !document._id) {
      return null;
    }

    return new Payment(document, document._id);
  }

  /**
   * Find all payments for a user.
   *
   * @param userId - User ID
   * @returns Array of payments
   */
  public async findByUserId(userId: string): Promise<readonly Payment[]> {
    const documents = await this._collection.find({ userId }).sort({ createdAt: -1 }).toArray();

    return documents.map((doc) => new Payment(doc, doc._id));
  }

  /**
   * Find payment by Noctusoft store payment ID.
   */
  public async findByStorePaymentId(storePaymentId: string): Promise<Payment | null> {
    const document = await this._collection.findOne({ storePaymentId });

    if (!document || !document._id) {
      return null;
    }

    return new Payment(document, document._id);
  }

  /**
   * Every charge recorded for one store subscription, newest first.
   */
  public async findByStoreSubscriptionId(storeSubscriptionId: string): Promise<readonly Payment[]> {
    const documents = await this._collection
      .find({ storeSubscriptionId })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    return documents.map((doc) => new Payment(doc, doc._id));
  }

  /**
   * Subscription charges recorded with no store payment ref and not yet refunded in
   * full, newest first. A subscription's first bill is recorded this way: the store's
   * start event names the subscription and no payment.
   */
  public async findSubscriptionChargesWithoutStorePayment(
    limit: number
  ): Promise<readonly Payment[]> {
    const documents = await this._collection
      .find({
        storePaymentId: { $in: [null, ''] },
        storeSubscriptionId: { $type: 'string', $ne: '' },
        status: { $in: ['succeeded', 'partially_refunded'] },
      } as Filter<PaymentDocument>)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();

    return documents.map((doc) => new Payment(doc, doc._id));
  }

  /**
   * Names the store payment behind a charge that was recorded without one, so a later
   * refund of it can be matched. Never replaces a ref the charge already has.
   *
   * @returns True if the ref was set
   */
  public async setStorePaymentIdIfMissing(id: string, storePaymentId: string): Promise<boolean> {
    const result = await this._collection.updateOne(
      { _id: new ObjectId(id), storePaymentId: { $in: [null, ''] } } as Filter<PaymentDocument>,
      { $set: { storePaymentId, updatedAt: new Date() } }
    );

    return result.modifiedCount > 0;
  }

  /**
   * Update payment status.
   *
   * @param id - Payment ID
   * @param status - New status
   * @param failureReason - Optional failure reason
   * @returns True if updated, false if not found
   */
  public async updateStatus(
    id: string,
    status: PaymentStatus,
    failureReason?: string
  ): Promise<boolean> {
    const objectId = new ObjectId(id);
    const updateDoc: Record<string, unknown> = {
      status,
      updatedAt: new Date(),
    };

    if (failureReason) {
      updateDoc['failureReason'] = failureReason;
    }

    const result = await this._collection.updateOne({ _id: objectId }, { $set: updateDoc });

    return result.modifiedCount > 0;
  }

  /**
   * Backfill receipt link from a later Noctusoft event without overwriting an existing URL.
   */
  public async setReceiptUrlIfMissing(
    storePaymentId: string,
    receiptUrl: string
  ): Promise<boolean> {
    if (!storePaymentId || !receiptUrl) {
      return false;
    }

    const payment = await this.findByStorePaymentId(storePaymentId);
    if (!payment?._id) {
      return false;
    }

    if (payment.receiptUrl && payment.receiptUrl.trim() !== '') {
      return false;
    }

    const result = await this._collection.updateOne(
      { _id: payment._id },
      { $set: { receiptUrl, updatedAt: new Date() } }
    );

    return result.modifiedCount > 0;
  }

  /**
   * Record a refund on a payment.
   *
   * @param id - Payment ID
   * @param amount - Refund amount
   * @param refundedBy - Admin user ID
   * @param reason - Refund reason
   * @returns True if recorded, false if not found
   */
  public async recordRefund(
    id: string,
    amount: number,
    refundedBy: string,
    reason?: string,
    refundId?: string
  ): Promise<boolean> {
    const objectId = new ObjectId(id);
    const payment = await this.findById(id);

    if (!payment) {
      return false;
    }

    const totalRefunded = Math.min(payment.amount, payment.amountRefunded + amount);
    const newStatus: PaymentStatus =
      totalRefunded >= payment.amount ? 'refunded' : 'partially_refunded';

    const result = await this._collection.updateOne(
      { _id: objectId },
      {
        $set: {
          status: newStatus,
          amountRefunded: totalRefunded,
          refundedAt: new Date(),
          refundedBy,
          refundReason: reason,
          ...(refundId ? { refundId } : {}),
          updatedAt: new Date(),
        },
      }
    );

    return result.modifiedCount > 0;
  }

  /**
   * Get total revenue for a period.
   *
   * @param startDate - Start date
   * @param endDate - End date
   * @returns Total revenue in cents
   */
  public async getRevenueByPeriod(startDate: Date, endDate: Date): Promise<number> {
    const pipeline = [
      {
        $match: {
          status: 'succeeded',
          createdAt: {
            $gte: startDate,
            $lte: endDate,
          },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$amount' },
        },
      },
    ];

    const results = await this._collection.aggregate(pipeline).toArray();

    if (results.length === 0) {
      return 0;
    }

    return (results[0]?.['total'] as number) ?? 0;
  }

  /**
   * Compute lifetime value (LTV) for a user as net paid amount:
   * sum(amount) - sum(amountRefunded) across successful/partially refunded/refunded payments.
   *
   * @returns Net LTV in cents
   */
  public async getLifetimeValueByUserId(userId: string): Promise<number> {
    const pipeline = [
      {
        $match: {
          userId,
          status: { $in: ['succeeded', 'partially_refunded', 'refunded'] },
        },
      },
      {
        $group: {
          _id: null,
          gross: { $sum: '$amount' },
          refunded: { $sum: '$amountRefunded' },
        },
      },
      {
        $project: {
          _id: 0,
          net: { $max: [0, { $subtract: ['$gross', '$refunded'] }] },
        },
      },
    ];

    const results = await this._collection.aggregate(pipeline).toArray();
    if (results.length === 0) return 0;
    return (results[0]?.['net'] as number) ?? 0;
  }
}
