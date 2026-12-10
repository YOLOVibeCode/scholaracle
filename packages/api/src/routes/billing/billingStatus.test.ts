import request from 'supertest';
import express from 'express';
import { billingStatusRouter } from './billingStatus';

function appWith(checkoutOpen: boolean): express.Express {
  const app = express();
  app.use('/api/billing/status', billingStatusRouter({ checkoutOpen }));
  // Stands in for the signed-in billing routes mounted after it.
  app.use('/api/billing', (_req, res) => {
    res.status(401).json({ success: false, code: 'UNAUTHENTICATED' });
  });
  return app;
}

describe('GET /api/billing/status', () => {
  it('tells a visitor with no sign-in that plans can be bought here', async () => {
    const res = await request(appWith(true)).get('/api/billing/status');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, checkoutOpen: true });
  });

  it('tells a visitor that plans are not open yet', async () => {
    const res = await request(appWith(false)).get('/api/billing/status');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, checkoutOpen: false });
  });

  it('leaves the other billing routes behind the sign-in', async () => {
    const res = await request(appWith(true)).get('/api/billing/subscription');

    expect(res.status).toBe(401);
  });
});
