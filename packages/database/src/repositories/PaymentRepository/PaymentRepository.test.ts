import { MongoClient, type Db } from 'mongodb';
import { PaymentRepository } from './PaymentRepository';
import { Payment, type IPaymentData } from '../../models/Payment';

describe('PaymentRepository', () => {
  let client: MongoClient;
  let database: Db;
  let repository: PaymentRepository;

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_test');
    repository = new PaymentRepository(database);
  });

  afterAll(async () => {
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('payments').deleteMany({});
  });

  describe('create', () => {
    it('should create payment', async () => {
      const paymentData: IPaymentData = {
        userId: '507f1f77bcf86cd799439011',
        amount: 1900, // $19.00 in cents
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
      };

      const payment = await repository.create(paymentData);

      expect(payment).toBeInstanceOf(Payment);
      expect(payment.amount).toBe(1900);
      expect(payment._id).toBeDefined();
    });
  });

  describe('findByUserId', () => {
    it('should find payments by user id', async () => {
      const userId = '507f1f77bcf86cd799439011';
      await repository.create({
        userId,
        amount: 1900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
      });
      await repository.create({
        userId,
        amount: 2900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
      });

      const payments = await repository.findByUserId(userId);

      expect(payments.length).toBe(2);
    });
  });

  describe('setReceiptUrlIfMissing', () => {
    it('should set receiptUrl when missing', async () => {
      await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 1900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        storePaymentId: 'pay_receipt_backfill',
      });

      const isSuccess = await repository.setReceiptUrlIfMissing(
        'pay_receipt_backfill',
        'https://store.noctusoft.com/receipts/pay_receipt_backfill'
      );

      expect(isSuccess).toBe(true);
      const updated = await repository.findByStorePaymentId('pay_receipt_backfill');
      expect(updated?.receiptUrl).toBe('https://store.noctusoft.com/receipts/pay_receipt_backfill');
    });

    it('should not overwrite an existing receiptUrl', async () => {
      const original = 'https://store.noctusoft.com/receipts/original';
      await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 1900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        storePaymentId: 'pay_receipt_keep',
        receiptUrl: original,
      });

      const isSuccess = await repository.setReceiptUrlIfMissing(
        'pay_receipt_keep',
        'https://store.noctusoft.com/receipts/new'
      );

      expect(isSuccess).toBe(false);
      const unchanged = await repository.findByStorePaymentId('pay_receipt_keep');
      expect(unchanged?.receiptUrl).toBe(original);
    });

    it('should return false when store payment ref is unknown', async () => {
      const isSuccess = await repository.setReceiptUrlIfMissing(
        'pay_missing',
        'https://store.noctusoft.com/receipts/pay_missing'
      );
      expect(isSuccess).toBe(false);
    });
  });

  describe('findByStorePaymentId', () => {
    it('should find payment by store payment ref', async () => {
      await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 1900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        storePaymentId: 'pay_rel_test123',
      });

      const payment = await repository.findByStorePaymentId('pay_rel_test123');

      expect(payment).not.toBeNull();
      expect(payment?.storePaymentId).toBe('pay_rel_test123');
    });
  });

  describe('updateStatus', () => {
    it('should update payment status', async () => {
      const payment = await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 1900,
        currency: 'usd',
        status: 'pending',
        paymentMethod: 'card',
      });

      const isSuccess = await repository.updateStatus(payment._id!.toString(), 'succeeded');

      expect(isSuccess).toBe(true);
      const updated = await repository.findById(payment._id!.toString());
      expect(updated?.status).toBe('succeeded');
    });
  });

  describe('recordRefund', () => {
    it('should record refund', async () => {
      const payment = await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 1900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
      });

      const isSuccess = await repository.recordRefund(
        payment._id!.toString(),
        1900,
        '507f1f77bcf86cd799439012',
        'Customer request'
      );

      expect(isSuccess).toBe(true);
      const updated = await repository.findById(payment._id!.toString());
      expect(updated?.status).toBe('refunded');
      expect(updated?.amountRefunded).toBe(1900);
    });

    it('adds partial refunds together, caps at the charge, and keeps the refund ref', async () => {
      const payment = await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 1900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
      });
      const id = payment._id!.toString();

      await repository.recordRefund(id, 1000, 'admin-1', 'Partial', 'ns_ref_1');
      const afterFirst = await repository.findById(id);
      expect(afterFirst?.status).toBe('partially_refunded');
      expect(afterFirst?.amountRefunded).toBe(1000);
      expect(afterFirst?.refundId).toBe('ns_ref_1');

      await repository.recordRefund(id, 1500, 'admin-1', 'Rest', 'ns_ref_2');
      const afterSecond = await repository.findById(id);
      expect(afterSecond?.status).toBe('refunded');
      expect(afterSecond?.amountRefunded).toBe(1900);
      expect(afterSecond?.refundId).toBe('ns_ref_2');
    });
  });

  describe('charges of a store subscription', () => {
    const USER = '507f1f77bcf86cd799439011';

    async function insertCharge(fields: Record<string, unknown>): Promise<string> {
      const result = await database.collection('payments').insertOne({
        userId: USER,
        amount: 999,
        amountRefunded: 0,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        createdAt: new Date('2026-11-01T00:00:00Z'),
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        ...fields,
      });
      return result.insertedId.toString();
    }

    it('finds every charge of one subscription, newest first', async () => {
      const first = await insertCharge({
        storeSubscriptionId: 'ns_sub_1',
        createdAt: new Date('2026-10-01T00:00:00Z'),
      });
      const renewal = await insertCharge({
        storeSubscriptionId: 'ns_sub_1',
        storePaymentId: 'ns_pay_renewal',
        createdAt: new Date('2026-11-01T00:00:00Z'),
      });
      await insertCharge({ storeSubscriptionId: 'ns_sub_other' });

      const charges = await repository.findByStoreSubscriptionId('ns_sub_1');

      expect(charges.map((charge) => charge._id!.toString())).toEqual([renewal, first]);
    });

    it('lists subscription charges that carry no store payment ref, newest first', async () => {
      const older = await insertCharge({
        storeSubscriptionId: 'ns_sub_1',
        createdAt: new Date('2026-10-01T00:00:00Z'),
      });
      const newer = await insertCharge({
        storeSubscriptionId: 'ns_sub_2',
        status: 'partially_refunded',
        amountRefunded: 100,
        createdAt: new Date('2026-11-01T00:00:00Z'),
      });
      await insertCharge({ storeSubscriptionId: 'ns_sub_3', storePaymentId: 'ns_pay_3' });
      await insertCharge({ storeSubscriptionId: 'ns_sub_4', status: 'refunded' });
      await insertCharge({ storePaymentId: undefined });

      const charges = await repository.findSubscriptionChargesWithoutStorePayment(10);

      expect(charges.map((charge) => charge._id!.toString())).toEqual([newer, older]);
    });

    it('returns no more charges than asked for', async () => {
      await insertCharge({ storeSubscriptionId: 'ns_sub_1' });
      await insertCharge({ storeSubscriptionId: 'ns_sub_2' });

      const charges = await repository.findSubscriptionChargesWithoutStorePayment(1);

      expect(charges).toHaveLength(1);
    });
  });

  describe('setStorePaymentIdIfMissing', () => {
    it('names the store payment of a charge recorded without one', async () => {
      const payment = await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 999,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        storeSubscriptionId: 'ns_sub_1',
      });

      const isSet = await repository.setStorePaymentIdIfMissing(
        payment._id!.toString(),
        'ns_pay_first'
      );

      expect(isSet).toBe(true);
      const found = await repository.findByStorePaymentId('ns_pay_first');
      expect(found?._id?.toString()).toBe(payment._id!.toString());
    });

    it('never replaces a ref the charge already has', async () => {
      const payment = await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 999,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        storePaymentId: 'ns_pay_kept',
      });

      const isSet = await repository.setStorePaymentIdIfMissing(
        payment._id!.toString(),
        'ns_pay_other'
      );

      expect(isSet).toBe(false);
      const stored = await repository.findById(payment._id!.toString());
      expect(stored?.storePaymentId).toBe('ns_pay_kept');
    });
  });

  describe('getLifetimeValueByUserId', () => {
    it('should compute net LTV (amount - refunded) for succeeded/refunded payments', async () => {
      const userId = '507f1f77bcf86cd799439011';
      await repository.create({
        userId,
        amount: 2000,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
      });
      const p2 = await repository.create({
        userId,
        amount: 3000,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
      });
      // Refund 10.00 on second payment
      await repository.recordRefund(
        p2._id!.toString(),
        1000,
        '507f1f77bcf86cd799439099',
        'Partial'
      );

      // Failed payments should not count
      await repository.create({
        userId,
        amount: 9999,
        currency: 'usd',
        status: 'failed',
        paymentMethod: 'card',
      });

      const ltv = await repository.getLifetimeValueByUserId(userId);
      expect(ltv).toBe(2000 + (3000 - 1000));
    });

    it('should return 0 when user has no qualifying payments', async () => {
      const ltv = await repository.getLifetimeValueByUserId('no-such-user');
      expect(ltv).toBe(0);
    });
  });

  describe('getRevenueByPeriod', () => {
    it('should get revenue by period', async () => {
      await repository.create({
        userId: '507f1f77bcf86cd799439011',
        amount: 1900,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        createdAt: new Date('2024-01-15'),
      });

      const revenue = await repository.getRevenueByPeriod(
        new Date('2024-01-01'),
        new Date('2024-01-31')
      );

      expect(revenue).toBeGreaterThanOrEqual(0);
    });
  });
});
