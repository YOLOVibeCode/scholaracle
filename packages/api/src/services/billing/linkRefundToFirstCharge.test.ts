import { MongoClient, ObjectId, type Db } from 'mongodb';
import { ExternalServiceError } from '@scholaracle/contracts';
import { linkRefundToFirstCharge } from './linkRefundToFirstCharge';
import type { IStorePurchase } from '../noctusoft-store/NoctusoftStoreClient';

describe('linkRefundToFirstCharge (a refund of a first bill names a payment nothing here holds)', () => {
  let client: MongoClient;
  let database: Db;
  const BUYER = new ObjectId().toHexString();
  const OTHER_BUYER = new ObjectId().toHexString();
  const REFUNDED_AT = '2026-12-20T15:00:00.000Z';

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_test_link_refund');
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('payments').deleteMany({});
  });

  async function insertCharge(fields: Record<string, unknown> = {}): Promise<string> {
    const result = await database.collection('payments').insertOne({
      userId: BUYER,
      amount: 999,
      amountRefunded: 0,
      currency: 'usd',
      status: 'succeeded',
      paymentMethod: 'card',
      storeSubscriptionId: 'ns_sub_1',
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-01T00:00:00Z'),
      ...fields,
    });
    return result.insertedId.toString();
  }

  function storeRow(fields: Partial<IStorePurchase> = {}): IStorePurchase {
    return {
      subscriptionRef: 'ns_sub_1',
      paymentRef: null,
      status: 'refunded',
      refundedCents: 999,
      lastRefundStatus: 'succeeded',
      lastRefundCents: 999,
      updatedAt: '2026-12-20T15:00:02.000Z',
      ...fields,
    };
  }

  /** A store whose purchases are given per buyer. */
  function storeWith(rows: Record<string, readonly IStorePurchase[]>): {
    getPurchases: jest.Mock<Promise<readonly IStorePurchase[]>, [string]>;
  } {
    return {
      getPurchases: jest.fn((userId: string) => Promise.resolve(rows[userId] ?? [])),
    };
  }

  function refund(
    fields: Partial<Parameters<typeof linkRefundToFirstCharge>[1]> = {}
  ): Parameters<typeof linkRefundToFirstCharge>[1] {
    return { paymentId: 'ns_pay_first', refundedCents: 999, occurredAt: REFUNDED_AT, ...fields };
  }

  async function storedRef(id: string): Promise<unknown> {
    const stored = await database.collection('payments').findOne({ _id: new ObjectId(id) });
    return stored?.['storePaymentId'];
  }

  it('gives the payment ref to the first charge whose subscription the store shows refunded', async () => {
    const id = await insertCharge();
    const storeClient = storeWith({ [BUYER]: [storeRow()] });

    const linked = await linkRefundToFirstCharge({ database, storeClient }, refund());

    expect(linked?._id?.toString()).toBe(id);
    expect(linked?.storePaymentId).toBe('ns_pay_first');
    expect(await storedRef(id)).toBe('ns_pay_first');
    expect(storeClient.getPurchases).toHaveBeenCalledWith(BUYER);
  });

  it('links a partial refund too', async () => {
    const id = await insertCharge();
    const storeClient = storeWith({
      [BUYER]: [
        storeRow({ status: 'partially_refunded', refundedCents: 400, lastRefundCents: 400 }),
      ],
    });

    const linked = await linkRefundToFirstCharge(
      { database, storeClient },
      refund({ refundedCents: 400 })
    );

    expect(linked?._id?.toString()).toBe(id);
  });

  it('links a row the store marks refunded without an amount', async () => {
    const id = await insertCharge();
    const storeClient = storeWith({
      [BUYER]: [storeRow({ refundedCents: null, lastRefundStatus: null, lastRefundCents: null })],
    });

    const linked = await linkRefundToFirstCharge({ database, storeClient }, refund());

    expect(linked?._id?.toString()).toBe(id);
  });

  it('links nothing when the store shows no refund for any such charge', async () => {
    const id = await insertCharge();
    const storeClient = storeWith({
      [BUYER]: [
        storeRow({
          status: 'paid',
          refundedCents: 0,
          lastRefundStatus: null,
          lastRefundCents: null,
        }),
      ],
    });

    const linked = await linkRefundToFirstCharge({ database, storeClient }, refund());

    expect(linked).toBeNull();
    expect(await storedRef(id)).toBeUndefined();
  });

  it('links nothing when the store has no row for the subscription', async () => {
    await insertCharge();
    const storeClient = storeWith({ [BUYER]: [storeRow({ subscriptionRef: 'ns_sub_elsewhere' })] });

    await expect(linkRefundToFirstCharge({ database, storeClient }, refund())).resolves.toBeNull();
  });

  it('takes off what is already recorded for the subscription (a refunded renewal)', async () => {
    const first = await insertCharge({ createdAt: new Date('2026-11-01T00:00:00Z') });
    await insertCharge({
      storePaymentId: 'ns_pay_renewal',
      amountRefunded: 999,
      status: 'refunded',
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    const storeClient = storeWith({
      [BUYER]: [storeRow({ status: 'partially_refunded', refundedCents: 999 })],
    });

    const linked = await linkRefundToFirstCharge({ database, storeClient }, refund());

    expect(linked).toBeNull();
    expect(await storedRef(first)).toBeUndefined();
  });

  it('leaves alone a charge whose store row last moved long before the refund', async () => {
    const stale = await insertCharge();
    const storeClient = storeWith({
      [BUYER]: [storeRow({ updatedAt: '2026-11-13T09:00:00.000Z' })],
    });

    const linked = await linkRefundToFirstCharge({ database, storeClient }, refund());

    expect(linked).toBeNull();
    expect(await storedRef(stale)).toBeUndefined();
  });

  it('picks the charge whose outstanding amount is the refund when two could be it', async () => {
    const full = await insertCharge();
    const partial = await insertCharge({ userId: OTHER_BUYER, storeSubscriptionId: 'ns_sub_2' });
    const storeClient = storeWith({
      [BUYER]: [storeRow()],
      [OTHER_BUYER]: [
        storeRow({
          subscriptionRef: 'ns_sub_2',
          status: 'partially_refunded',
          refundedCents: 300,
          lastRefundCents: 300,
        }),
      ],
    });

    const linked = await linkRefundToFirstCharge(
      { database, storeClient },
      refund({ refundedCents: 300 })
    );

    expect(linked?._id?.toString()).toBe(partial);
    expect(await storedRef(full)).toBeUndefined();
  });

  it('links nothing when two charges could equally be the refunded one', async () => {
    const one = await insertCharge();
    const two = await insertCharge({ userId: OTHER_BUYER, storeSubscriptionId: 'ns_sub_2' });
    const storeClient = storeWith({
      [BUYER]: [storeRow()],
      [OTHER_BUYER]: [storeRow({ subscriptionRef: 'ns_sub_2' })],
    });

    const linked = await linkRefundToFirstCharge({ database, storeClient }, refund());

    expect(linked).toBeNull();
    expect(await storedRef(one)).toBeUndefined();
    expect(await storedRef(two)).toBeUndefined();
  });

  it('reads the store once for a buyer with two subscriptions', async () => {
    await insertCharge({ storeSubscriptionId: 'ns_sub_old', status: 'succeeded' });
    const current = await insertCharge({ storeSubscriptionId: 'ns_sub_1' });
    const storeClient = storeWith({
      [BUYER]: [
        storeRow(),
        storeRow({ subscriptionRef: 'ns_sub_old', status: 'ended', refundedCents: 0 }),
      ],
    });

    const linked = await linkRefundToFirstCharge({ database, storeClient }, refund());

    expect(linked?._id?.toString()).toBe(current);
    expect(storeClient.getPurchases).toHaveBeenCalledTimes(1);
  });

  it('uses the subscription the event names, without asking the store', async () => {
    await insertCharge({ userId: OTHER_BUYER, storeSubscriptionId: 'ns_sub_2' });
    const named = await insertCharge();
    const storeClient = storeWith({});

    const linked = await linkRefundToFirstCharge(
      { database, storeClient },
      refund({ subscriptionId: 'ns_sub_1' })
    );

    expect(linked?._id?.toString()).toBe(named);
    expect(storeClient.getPurchases).not.toHaveBeenCalled();
  });

  it('throws when the store cannot be read, so the event is sent again', async () => {
    const id = await insertCharge();
    const storeClient = {
      getPurchases: jest
        .fn()
        .mockRejectedValue(new ExternalServiceError('Store 503 ERROR: down', { status: 503 })),
    };

    await expect(linkRefundToFirstCharge({ database, storeClient }, refund())).rejects.toThrow(
      ExternalServiceError
    );
    expect(await storedRef(id)).toBeUndefined();
  });
});
