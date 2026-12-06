import request from 'supertest';
import express from 'express';
import { rateLimitMiddleware, MemoryRateLimiter } from './rateLimit';

describe('rateLimitMiddleware', () => {
  it('should return 429 after exceeding limit within window', async () => {
    const app = express();
    const limiter = new MemoryRateLimiter();

    app.get(
      '/limited',
      rateLimitMiddleware({
        limiter,
        windowMs: 10_000,
        max: 3,
        keyPrefix: 'test:limited',
      }),
      (_req, res) => res.status(200).json({ ok: true })
    );

    await request(app).get('/limited').expect(200);
    await request(app).get('/limited').expect(200);
    await request(app).get('/limited').expect(200);
    const res = await request(app).get('/limited');
    expect(res.status).toBe(429);
    expect(res.body.success).toBe(false);
    expect(String(res.body.error ?? '')).toMatch(/rate limit/i);
  });
});

describe('MemoryRateLimiter', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('drops ended windows once it holds many keys, so made-up addresses cannot grow it forever', () => {
    jest.useFakeTimers();
    const limiter = new MemoryRateLimiter();
    for (let i = 0; i <= 10_000; i += 1) {
      limiter.consume(`ip-${i}`, 1_000, 5);
    }
    expect(limiter.size).toBe(10_001);

    jest.advanceTimersByTime(1_001);
    limiter.consume('ip-new', 1_000, 5);
    expect(limiter.size).toBe(1);
  });

  it('keeps counting a key whose window has not ended', () => {
    const limiter = new MemoryRateLimiter();
    expect(limiter.consume('ip', 60_000, 2).allowed).toBe(true);
    expect(limiter.consume('ip', 60_000, 2).allowed).toBe(true);
    expect(limiter.consume('ip', 60_000, 2).allowed).toBe(false);
  });
});
