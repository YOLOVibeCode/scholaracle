import express, { type Router, type Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import type { Db } from 'mongodb';
import { ConnectorTokenService } from '@scholaracle/auth';
import type { AuthService } from '@scholaracle/auth';
import { AuthenticationError, NotFoundError, ValidationError } from '@scholaracle/contracts';
import { slcQueryForChild } from '@scholaracle/agents';
import { IngestSourceRepository, StudentRepository } from '@scholaracle/database';
import type { IAssetDocument } from '../../services/assets/AssetRepository';
import {
  connectorAuthMiddleware,
  type IConnectorAuthenticatedRequest,
} from '../../middleware/connectorAuth';
import {
  connectorOrUserAuthMiddleware,
  type IAssetAuthenticatedRequest,
} from '../../middleware/connectorOrUserAuth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { AssetRepository } from '../../services/assets/AssetRepository';
import type { IAssetStore } from '../../services/assets/IAssetStore';
import { resolveTermIdsIncludingDescendants } from '../../services/assets/termHierarchy';

export interface IAssetsRouterConfig {
  readonly database: Db;
  /** User/session secret: user JWTs on GET/HEAD and signed asset URLs (?sig=&exp=). */
  readonly jwtSecret: string;
  /**
   * The secret connector tokens are signed with (CONNECTOR_JWT_SECRET). The server keeps it
   * distinct from jwtSecret, so verifying connector tokens with jwtSecret rejects every real one.
   */
  readonly connectorJwtSecret: string;
  readonly assetStore: IAssetStore;
  readonly baseUrl: string;
  /** Required for GET/HEAD so web app can download with user JWT. */
  readonly authService?: AuthService;
}

const ENTITY_COLLECTION: Readonly<Record<string, string>> = {
  assignment: 'slc_assignments',
  courseMaterial: 'slc_course_materials',
};

/** True when this file is this child's, not a sibling's in the same owner partition. */
export async function assetBelongsToStudent(
  database: Db,
  asset: Pick<IAssetDocument, 'entityType' | 'entityExternalId'>,
  studentId: string
): Promise<boolean> {
  const collectionName = ENTITY_COLLECTION[asset.entityType];
  if (collectionName === undefined) return false;
  const student = await new StudentRepository(database).findById(studentId);
  if (!student) return false;
  const filter = await slcQueryForChild(database, student);
  if (!filter) return false;
  const parent = await database.collection(collectionName).findOne({
    ...filter,
    externalId: asset.entityExternalId,
  });
  return parent !== null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});

/**
 * Router for POST /api/ingest/v1/assets/upload (mount at ingest router under /assets).
 */
export function createAssetUploadRouter(config: IAssetsRouterConfig): Router {
  const router = express.Router();
  const connectorTokenService = new ConnectorTokenService(config.connectorJwtSecret);
  const connectorAuth = connectorAuthMiddleware(connectorTokenService, {
    database: config.database,
  });
  const assetRepo = new AssetRepository(config.database);
  const store = config.assetStore;
  const baseUrl = config.baseUrl.replace(/\/$/, '');

  router.get(
    '/check',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const sourceId = (req.query['sourceId'] as string)?.trim();
      const contentHash = (req.query['contentHash'] as string)?.trim();
      if (!sourceId || !contentHash) {
        throw new ValidationError('Missing query parameters: sourceId, contentHash');
      }
      const existing = await assetRepo.findBySourceIdAndHash(sourceId, contentHash);
      if (existing) {
        const serverUrl = `${baseUrl}/api/assets/${existing.assetId}`;
        res.status(200).json({ exists: true, assetId: existing.assetId, serverUrl });
        return;
      }
      res.status(200).json({ exists: false });
    })
  );

  router.post(
    '/upload',
    connectorAuth,
    upload.single('file'),
    // eslint-disable-next-line complexity
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const userId = req.connectorUserId ?? '';
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }
      const file = req.file;
      if (!file?.buffer) {
        throw new ValidationError('Missing file');
      }
      const sourceId = (req.body?.sourceId as string)?.trim();
      const provider = (req.body?.provider as string)?.trim();
      const originalUrl = (req.body?.originalUrl as string)?.trim();
      const contentHash = (req.body?.contentHash as string)?.trim();
      const fileName = (req.body?.fileName as string)?.trim() || file.originalname || 'file';
      const entityType = (req.body?.entityType as string)?.trim();
      const entityExternalId = (req.body?.entityExternalId as string)?.trim();
      const courseExternalId = (req.body?.courseExternalId as string)?.trim() || undefined;
      const academicTermId = (req.body?.academicTermId as string)?.trim() || undefined;
      if (
        !sourceId ||
        !provider ||
        !originalUrl ||
        !contentHash ||
        !entityType ||
        !entityExternalId
      ) {
        throw new ValidationError(
          'Missing required fields: sourceId, provider, originalUrl, contentHash, entityType, entityExternalId'
        );
      }

      const existing = await assetRepo.findBySourceIdAndHash(sourceId, contentHash);
      if (existing) {
        const serverUrl = `${baseUrl}/api/assets/${existing.assetId}`;
        res.status(200).json({ assetId: existing.assetId, serverUrl });
        return;
      }

      const assetId = randomUUID();
      const storageKey = `${sourceId}/${assetId}`;
      const { Readable } = await import('node:stream');
      const stream = Readable.from(file.buffer);
      await store.put(storageKey, stream, {
        contentType: file.mimetype || 'application/octet-stream',
        contentLength: file.size,
      });

      await assetRepo.insert({
        assetId,
        sourceId,
        userId,
        originalUrl,
        storageKey,
        fileName,
        mimeType: file.mimetype || 'application/octet-stream',
        fileSize: file.size,
        contentHash,
        entityType,
        entityExternalId,
        courseExternalId,
        academicTermId,
      });

      const serverUrl = `${baseUrl}/api/assets/${assetId}`;
      res.status(200).json({ assetId, serverUrl });
    })
  );

  /**
   * POST /upload-base64
   * Mobile-friendly: accepts JSON with base64-encoded file content.
   * Used by the mobile WebViewAssetHost which fetches school-portal files
   * from within the WebView's cookie context and posts them back here.
   */
  // eslint-disable-next-line complexity
  router.post(
    '/upload-base64',
    connectorAuth,
    express.json({ limit: '30mb' }),
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const userId = req.connectorUserId ?? '';
      if (!userId) throw new AuthenticationError('Unauthorized');

      const body = req.body as Record<string, unknown>;
      const base64 = (body['data'] as string)?.trim();
      const sourceId = (body['sourceId'] as string)?.trim();
      const provider = (body['provider'] as string)?.trim();
      const originalUrl = (body['originalUrl'] as string)?.trim();
      const contentHash = (body['contentHash'] as string)?.trim();
      const fileName = (body['fileName'] as string)?.trim() || 'file';
      const mimeType = (body['mimeType'] as string)?.trim() || 'application/octet-stream';
      const entityType = (body['entityType'] as string)?.trim();
      const entityExternalId = (body['entityExternalId'] as string)?.trim();
      const courseExternalId = (body['courseExternalId'] as string)?.trim() || undefined;

      if (
        !base64 ||
        !sourceId ||
        !provider ||
        !originalUrl ||
        !contentHash ||
        !entityType ||
        !entityExternalId
      ) {
        throw new ValidationError(
          'Missing required fields: data, sourceId, provider, originalUrl, contentHash, entityType, entityExternalId'
        );
      }

      const existing = await assetRepo.findBySourceIdAndHash(sourceId, contentHash);
      if (existing) {
        const serverUrl = `${baseUrl}/api/assets/${existing.assetId}`;
        res.status(200).json({ assetId: existing.assetId, serverUrl });
        return;
      }

      const fileBuffer = Buffer.from(base64, 'base64');
      const assetId = randomUUID();
      const storageKey = `${sourceId}/${assetId}`;
      const { Readable } = await import('node:stream');
      const stream = Readable.from(fileBuffer);
      await store.put(storageKey, stream, {
        contentType: mimeType,
        contentLength: fileBuffer.length,
      });

      await assetRepo.insert({
        assetId,
        sourceId,
        userId,
        originalUrl,
        storageKey,
        fileName,
        mimeType,
        fileSize: fileBuffer.length,
        contentHash,
        entityType,
        entityExternalId,
        courseExternalId,
      });

      const serverUrl = `${baseUrl}/api/assets/${assetId}`;
      res.status(200).json({ assetId, serverUrl });
    })
  );

  return router;
}

/**
 * Router for GET/HEAD /api/assets/:assetId and POST /api/assets/prune.
 * GET/HEAD accept connector JWT (scraper) or user JWT (web app); POST upload/prune require connector only.
 */
export function createAssetServeRouter(config: IAssetsRouterConfig): Router {
  const router = express.Router();
  const connectorTokenService = new ConnectorTokenService(config.connectorJwtSecret);
  const connectorAuth = connectorAuthMiddleware(connectorTokenService, {
    database: config.database,
  });
  const assetRepo = new AssetRepository(config.database);
  const store = config.assetStore;

  const downloadAuth =
    config.authService != null
      ? connectorOrUserAuthMiddleware(connectorTokenService, config.authService, {
          database: config.database,
          jwtSecret: config.jwtSecret,
        })
      : connectorAuth;

  const serveGet = asyncHandler(async (req: IAssetAuthenticatedRequest, res: Response) => {
    const userId = req.assetUserId ?? '';
    const assetId = req.params['assetId'];
    if (!assetId) {
      throw new ValidationError('Missing assetId');
    }
    const asset = await assetRepo.findByAssetId(assetId);
    if (!asset || (!req.signedUrlAccess && asset.userId !== userId)) {
      throw new NotFoundError('Asset not found');
    }
    if (
      req.assetStudentId &&
      !req.signedUrlAccess &&
      !(await assetBelongsToStudent(config.database, asset, req.assetStudentId))
    ) {
      throw new NotFoundError('Asset not found');
    }
    const etag = `"${asset.contentHash}"`;
    const lastModified =
      asset.uploadedAt instanceof Date
        ? asset.uploadedAt.toUTCString()
        : new Date(asset.uploadedAt as unknown as string).toUTCString();
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', lastModified);
    // private + no immutable: Railway's edge was serving a stale 24h PDF
    // after demo seed rewrote the bytes on the volume.
    res.setHeader('Cache-Control', 'private, max-age=60, must-revalidate');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const ifNoneMatch = req.get('If-None-Match');
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === asset.contentHash)) {
      res.status(304).end();
      return;
    }
    await assetRepo.updateLastAccessed(assetId);
    const { stream } = await store.get(asset.storageKey);
    res.setHeader('Content-Type', asset.mimeType);
    if (asset.fileSize) res.setHeader('Content-Length', String(asset.fileSize));
    stream.pipe(res);
  });

  const serveHead = asyncHandler(async (req: IAssetAuthenticatedRequest, res: Response) => {
    const userId = req.assetUserId ?? '';
    const assetId = req.params['assetId'];
    if (!assetId) {
      res.status(400).end();
      return;
    }
    const asset = await assetRepo.findByAssetId(assetId);
    if (!asset || (!req.signedUrlAccess && asset.userId !== userId)) {
      res.status(404).end();
      return;
    }
    if (
      req.assetStudentId &&
      !req.signedUrlAccess &&
      !(await assetBelongsToStudent(config.database, asset, req.assetStudentId))
    ) {
      res.status(404).end();
      return;
    }
    const etag = `"${asset.contentHash}"`;
    const lastModified =
      asset.uploadedAt instanceof Date
        ? asset.uploadedAt.toUTCString()
        : new Date(asset.uploadedAt as unknown as string).toUTCString();
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', lastModified);
    res.setHeader('Cache-Control', 'private, max-age=60, must-revalidate');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Content-Length', String(asset.fileSize));
    res.status(200).end();
  });

  // /file is the signed-ticket path. Bare /:assetId stays for older clients.
  router.get('/:assetId/file', downloadAuth, serveGet);
  router.head('/:assetId/file', downloadAuth, serveHead);
  router.get('/:assetId', downloadAuth, serveGet);
  router.head('/:assetId', downloadAuth, serveHead);

  router.post(
    '/prune',
    connectorAuth,
    asyncHandler(async (req: IConnectorAuthenticatedRequest, res: Response) => {
      const userId = req.connectorUserId ?? '';
      const { sourceId, termId, cascade } = (req.body ?? {}) as {
        sourceId?: string;
        termId?: string;
        cascade?: boolean;
      };
      if (!sourceId?.trim()) {
        throw new ValidationError('Missing sourceId');
      }
      const sid = sourceId.trim();
      let count = 0;
      if (termId?.trim()) {
        const tid = termId.trim();
        if (cascade) {
          const sourceRepo = new IngestSourceRepository(config.database);
          const source = await sourceRepo.findByUserIdAndSourceId(userId, sid);
          if (!source) {
            throw new NotFoundError('Source not found');
          }
          const termIds = await resolveTermIdsIncludingDescendants(
            config.database,
            userId,
            source.provider,
            source.adapterId,
            tid
          );
          count = await assetRepo.softDeleteByTermIds(userId, sid, termIds);
        } else {
          count = await assetRepo.softDeleteByTerm(userId, sid, tid);
        }
      } else {
        count = await assetRepo.softDeleteBySourceId(userId, sid);
      }
      res.status(200).json({ success: true, pruned: count });
    })
  );

  return router;
}
