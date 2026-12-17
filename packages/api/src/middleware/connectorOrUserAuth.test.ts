import { type Response } from 'express';
import type { Db } from 'mongodb';
import { ConnectorTokenService, type AuthService } from '@scholaracle/auth';
import {
  connectorOrUserAuthMiddleware,
  type IAssetAuthenticatedRequest,
} from './connectorOrUserAuth';

function mockResponse(): Response {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  } as unknown as Response;
}

describe('connectorOrUserAuthMiddleware — connector tokens', () => {
  const connectorTokenService = new ConnectorTokenService('test-connector-secret', '1h');
  const authService = {
    verifyToken: jest.fn().mockResolvedValue(null),
  } as unknown as AuthService;

  function request(token: string): IAssetAuthenticatedRequest {
    return {
      headers: { authorization: `Bearer ${token}` },
      query: {},
      params: { assetId: 'asset-1' },
    } as unknown as IAssetAuthenticatedRequest;
  }

  it('refuses with 503 when the revocation lookup fails, instead of letting the token through', async () => {
    const token = connectorTokenService.createToken('user-1', 'jti-db-fail', 'device-1');
    const failingDb = {
      collection: jest.fn().mockReturnValue({
        findOne: jest.fn().mockRejectedValue(new Error('db unavailable')),
      }),
    } as unknown as Db;
    const middleware = connectorOrUserAuthMiddleware(connectorTokenService, authService, {
      database: failingDb,
      jwtSecret: 'test-user-secret',
    });
    const req = request(token);
    const res = mockResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(req.assetUserId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: 'Token verification unavailable',
    });
  });

  it('refuses with 401 when the token was revoked', async () => {
    const token = connectorTokenService.createToken('user-1', 'jti-revoked', 'device-1');
    const db = {
      collection: jest.fn().mockReturnValue({
        findOne: jest.fn().mockResolvedValue({ jti: 'jti-revoked', revokedAt: new Date() }),
      }),
    } as unknown as Db;
    const middleware = connectorOrUserAuthMiddleware(connectorTokenService, authService, {
      database: db,
    });
    const res = mockResponse();
    const next = jest.fn();

    await middleware(request(token), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
