import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { MongoClient, type Db } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { healthRouter } from './routes/health';
import { alertsRouter } from './routes/alerts/alerts';
import { authRouter } from './routes/auth/auth';
import { cliAuthRouter } from './routes/auth/cli-auth';
import { studentsRouter } from './routes/students/students';
import { sharingRouter } from './routes/sharing/sharing';
import { portalAccountsRouter } from './routes/household/portalAccounts';
import { householdSourcesRouter } from './routes/household/householdSources';
import { integrationsRouter } from './routes/integrations/integrations';
import { alertsApiRouter } from './routes/alerts-api/alerts-api';
import { emailHistoryRouter } from './routes/email-history/email-history';
import { myMessagesRouter } from './routes/me/messages';
import { settingsRouter } from './routes/settings/settings';
import { consentsRouter } from './routes/consents/consents';
import { authMiddleware } from './middleware/auth';
import { requireParent, requireStudent } from './middleware/requireRole';
import { adminIpRestrictFromEnv } from './middleware/adminIpRestrict';
import { studioRouter } from './routes/studio/studio';
import { requestIdMiddleware } from './middleware/requestId';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler';
import { installProcessHandlers } from './utils/processHandlers';
import { initSentry } from './sentry';
import { logger } from './logger';
import { alertAckByOnBoot } from './bootstrap/alertAckByOnBoot';
import { alertStudentIdOnBoot } from './bootstrap/alertStudentIdOnBoot';
import { backfillBindingsOnBoot } from './bootstrap/backfillBindingsOnBoot';
import { rekeyAdapterIdsOnBoot } from './bootstrap/rekeyAdapterIdsOnBoot';
import {
  AuthService,
  AdminAuthService,
  assertConnectorJwtSecretDistinctFromUserSecret,
} from '@scholaracle/auth';
import {
  AdminMFATokenRepository,
  AdminPasswordResetTokenRepository,
  AdminRevokedTokenRepository,
  AdminStepUpChallengeRepository,
  CommunicationLogRepository,
  OAuthAccountRepository,
  PasswordResetTokenRepository,
  RefreshTokenRepository,
  SessionRepository,
  StudentRepository,
  SourceInviteRepository,
  UserRepository,
  createIndexes,
  jobRecordTtlSeconds,
} from '@scholaracle/database';
import { SendGridPasswordResetEmailSender } from './services/PasswordResetEmailSender';
import { SendGridEmailTransferConfirmationSender } from './services/EmailTransferConfirmationSender';
import { MagicLinkSender } from './services/provision/MagicLinkSender';
import { SharingInviteEmailSender } from './services/sharing/SharingInviteEmailSender';
import { SharingService } from './services/sharing/SharingService';
import { SendGridPasswordChangedEmailSender } from './services/PasswordChangedEmailSender';
import { SendGridSourceInviteEmailSender } from './services/source-invite/SourceInviteEmailSender';
import { SourceInviteService } from './services/source-invite/SourceInviteService';
import { StudentRepositoryOwnerLookup } from './services/source-invite/studentOwnerLookup';
import { SystemClock } from './services/source-invite/clock';
import { CryptoTokenGenerator, Sha256TokenHasher } from './services/source-invite/tokens';
import { InstallLandingRenderer } from './services/source-invite/InstallLandingRenderer';
import { installSourceRouter, sourceInvitesRouter } from './routes/source-invites/source-invites';
import { MemoryRateLimiter } from './middleware/rateLimit';
import { resolveApiBaseUrl } from './routes/students/attachmentSigning';
import { adminAuthRouter } from './routes/admin/auth';
import { customersRouter } from './routes/admin/customers/customers';
import { analyticsRouter } from './routes/admin/analytics';
import { reportsRouter } from './routes/admin/reports';
import { notesRouter } from './routes/admin/notes';
import { subscriptionsRouter } from './routes/admin/subscriptions';
import { paymentsRouter } from './routes/admin/payments';
import { couponsRouter } from './routes/admin/coupons';
import { invoicesRouter } from './routes/admin/invoices/invoices';
import { auditLogsRouter } from './routes/admin/audit-logs';
import { communicationsRouter } from './routes/admin/communications';
import { adminUsersRouter } from './routes/admin/users';
import { adminSessionsRouter } from './routes/admin/sessions/sessions';
import { createDiagnosticsRouter } from './routes/admin/diagnostics';
import { createAdminAiRouter } from './routes/admin/ai';
import { communicationsWebhooksRouter } from './routes/webhooks/communications';
import { noctusoftWebhookRouter } from './routes/webhooks/noctusoft';
import { twilioWebhookRouter } from './routes/webhooks/twilio';
import { smsOptInRouter } from './routes/sms/smsOptIn';
import { shortLinksRouter } from './routes/shortLinks/shortLinks';
import { billingRouter, billingStatusRouter } from './routes/billing';
import {
  isCheckoutOpen,
  NoctusoftStoreClient,
  resolveNoctusoftStoreConfig,
  resolveStoreMode,
} from './services/noctusoft-store';
import { seedRouter } from './routes/seed/seed';
import { createAccountRouter } from './routes/account/account';
import {
  AppleTokenRevoker,
  appleRevocationConfigFromEnv,
} from './services/apple/appleTokenRevocation';
import { IngestReactRunner, ingestV1Router } from './routes/ingest/v1';
import { createGoogleOAuthRouter } from './routes/oauth/google';
import { createAssetUploadRouter, createAssetServeRouter } from './routes/assets/assets';
import { createAssetStore } from './services/assets/createAssetStore';
import { createDemoSignInRepair } from './services/demo-account/demoSignInRepair';
import { createScrapersRepairRouter } from './routes/scrapers/repair';
import { createScrapersRouter } from './routes/scrapers/registry';
import { agendaRouter } from './routes/agenda';
import { sessionsRouter } from './routes/sessions/sessions';
import {
  NotificationService,
  StudentNotificationGenerator,
  ParentNotificationGenerator,
  DeliveryRouter,
  EmailDelivery,
  SendGridTransport,
  SmtpTransport,
  MongoQueue,
  acceptRelayKeys,
  createReminderSink,
} from '@scholaracle/agents';
import type { INotificationDelivery } from '@scholaracle/interfaces';
import type { MailService } from '@sendgrid/mail';
import type { IEmailTransport } from '@scholaracle/agents';
import sgMail from '@sendgrid/mail';
import nodemailer from 'nodemailer';
import { createSmsStack, describeSmsStack } from './services/sms/createSmsStack';
import { maybeBootstrapFirstAdmin } from './bootstrap/maybeBootstrapAdmin';

export interface IServerConfig {
  readonly connectorJwtSecret?: string;
  readonly port?: number;
  readonly mongodbUri?: string;
  readonly mongodbDbName?: string;
  readonly jwtSecret?: string;
  readonly baseUrl?: string;
  readonly sendGridApiKey?: string;
  readonly sendGridFromEmail?: string;
  readonly sendGridFromName?: string;
  readonly relayUrl?: string;
  readonly relayApiKey?: string;
  readonly relayWebhookSecret?: string;
  readonly relayStoreAlias?: string;
  readonly relayStoreMode?: 'test' | 'live';
}

/**
 * Get SendGrid configuration from config or environment.
 *
 * @param config - Server configuration
 * @returns SendGrid configuration
 */
/**
 * Route the shared @sendgrid/mail client through SENDGRID_BASE_URL (the Noctusoft relay).
 * The library resets its base URL to api.sendgrid.com on every setApiKey call, and each
 * email sender calls setApiKey in its constructor (and some routes per request), so a
 * one-time setDefaultRequest is silently undone. Re-apply it after every setApiKey.
 */
export function applySendGridBaseUrl(mail: unknown, baseUrl: string | undefined): void {
  if (!baseUrl) return;
  const m = mail as {
    client?: { setDefaultRequest(key: 'baseUrl', value: string): void };
    setApiKey?: (key: string) => void;
  };
  const client = m.client;
  if (!client) return;
  // The key behind the relay is the relay's. Without this the library prints
  // `API key does not start with "SG.".` on every setApiKey, once per sender at boot.
  acceptRelayKeys(mail);
  const apply = (): void => client.setDefaultRequest('baseUrl', baseUrl);
  const original = m.setApiKey?.bind(m);
  if (original) {
    m.setApiKey = (key: string): void => {
      original(key);
      apply();
    };
  }
  apply();
}

/** The mail key and the sender every email from the API goes out under. Exported for tests. */
export function getSendGridConfig(
  config: Pick<IServerConfig, 'sendGridApiKey' | 'sendGridFromEmail' | 'sendGridFromName'>
): {
  readonly apiKey: string;
  readonly fromEmail: string;
  readonly fromName: string;
} {
  return {
    apiKey: config.sendGridApiKey ?? process.env['SENDGRID_API_KEY'] ?? '',
    fromEmail:
      config.sendGridFromEmail ??
      process.env['SENDGRID_FROM_EMAIL'] ??
      'notifications@scholarmancy.com',
    fromName: config.sendGridFromName ?? process.env['SENDGRID_FROM_NAME'] ?? 'Scholarmancy',
  };
}

/**
 * Initialize notification service with delivery services.
 *
 * @param config - Server configuration
 * @returns Notification service and email infrastructure
 */
function initializeNotificationService(
  config: IServerConfig,
  database?: Db
): {
  notificationService: NotificationService;
  emailTransport: IEmailTransport;
  fromEmail: string;
  fromName: string;
  guardedSmsSender: import('@scholaracle/agents').GuardedSmsSender | null;
} {
  const sendGridConfig = getSendGridConfig(config);
  const smsStack = database ? createSmsStack(database) : null;
  if (database) {
    // The start log says whether this process can text, and whether a text reaches a phone.
    const texts = describeSmsStack(smsStack);
    logger.info({ texts: texts.texts }, texts.message);
  }

  const smtpHost = process.env['SMTP_HOST'];
  const transport: IEmailTransport = smtpHost
    ? new SmtpTransport(
        {
          host: smtpHost,
          port: Number(process.env['SMTP_PORT'] ?? 1025),
        },
        nodemailer.createTransport({
          host: smtpHost,
          port: Number(process.env['SMTP_PORT'] ?? 1025),
          secure: false,
        })
      )
    : new SendGridTransport(
        sendGridConfig.apiKey,
        sgMail as unknown as MailService,
        process.env['SENDGRID_BASE_URL']
      );

  const dashboardBaseUrl =
    process.env['BASE_URL'] ?? process.env['WEB_URL'] ?? process.env['NEXT_PUBLIC_APP_URL'] ?? '';
  const emailDelivery = new EmailDelivery(
    {
      fromEmail: sendGridConfig.fromEmail,
      fromName: sendGridConfig.fromName,
      replyTo: process.env['SENDGRID_REPLY_TO'],
      ...(dashboardBaseUrl && { dashboardBaseUrl }),
    },
    transport
  );
  const deliveryServices: readonly INotificationDelivery[] = [
    emailDelivery,
    ...(smsStack ? [smsStack.smsDelivery] : []),
    // Push and InApp are optional; omit when not configured to avoid delivery errors.
  ];
  const deliveryRouter = new DeliveryRouter(deliveryServices);

  const studentGenerator = new StudentNotificationGenerator();
  const parentGenerator = new ParentNotificationGenerator();

  return {
    notificationService: new NotificationService(studentGenerator, parentGenerator, deliveryRouter),
    emailTransport: transport,
    fromEmail: sendGridConfig.fromEmail,
    fromName: sendGridConfig.fromName,
    guardedSmsSender: smsStack?.guardedSender ?? null,
  };
}

/**
 * Initialize MongoDB connection.
 *
 * @param config - Server configuration
 * @returns MongoDB database instance
 */
async function initializeDatabase(config: IServerConfig): Promise<Db> {
  const mongodbUri =
    config.mongodbUri ??
    process.env['MONGODB_URI'] ??
    process.env['MONGO_URL'] ??
    'mongodb://localhost:27017';
  const dbName = config.mongodbDbName ?? process.env['MONGODB_DB_NAME'] ?? 'scholaracle';

  // Allow fully self-contained E2E runs without an external MongoDB daemon.
  // Usage: MONGODB_URI=memory MONGODB_DB_NAME=scholaracle_e2e
  if (
    mongodbUri === 'memory' ||
    mongodbUri.startsWith('memory:') ||
    process.env['USE_IN_MEMORY_MONGO'] === 'true'
  ) {
    const memoryServer = await MongoMemoryServer.create();
    const uri = memoryServer.getUri();
    const client = new MongoClient(uri);
    await client.connect();
    return client.db(dbName);
  }

  const client = new MongoClient(mongodbUri);
  await client.connect();

  return client.db(dbName);
}

/**
 * Create Express application with all routes configured.
 *
 * @param config - Server configuration
 * @param database - MongoDB database instance
 * @returns Express application
 */
// eslint-disable-next-line complexity
export function createApp(config: IServerConfig = {}, database?: Db): Express {
  const app = express();

  // Correlation ID first: every request gets an x-request-id bound to the
  // async context so all log lines and error responses can be tied together.
  app.use(requestIdMiddleware);

  // Security headers
  app.use(helmet());

  // CORS - restrict origins in production
  const allowedOrigins = process.env['CORS_ORIGINS']
    ? process.env['CORS_ORIGINS'].split(',')
    : ['http://localhost:2800', 'http://localhost:3000'];
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );

  // Cookie parsing (for refresh_token httpOnly cookie)
  app.use(cookieParser());

  // Body parsing with size limit. The Noctusoft store webhook route is excluded: it
  // needs the raw request body for HMAC signature verification, and a global
  // express.json() would consume the stream before the route-level
  // express.raw() ever sees it (body-parser skips once req._body is set).
  // The base64 asset upload is excluded too: its route parses JSON itself with a
  // 30 MB limit (a 20 MB file is about 27 MB as base64), which this 10 MB parser
  // would otherwise refuse first.
  const jsonParser = express.json({ limit: '10mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.path === '/api/webhooks/noctusoft' ||
      req.path.startsWith('/api/webhooks/twilio') ||
      req.path === '/api/ingest/v1/assets/upload-base64' ||
      req.path === '/api/ingest/v1/ai/scraper-assist' ||
      req.path === '/api/scrapers/repair'
    ) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  // Resolve JWT secret once - fail hard in production if missing
  const nodeEnv = process.env['NODE_ENV'] ?? 'development';
  const jwtSecret =
    config.jwtSecret ??
    process.env['JWT_SECRET'] ??
    (nodeEnv === 'production' ? undefined : 'test-secret');
  if (!jwtSecret) {
    throw new Error('JWT_SECRET environment variable is required in production');
  }

  let connectorJwtSecret = config.connectorJwtSecret ?? process.env['CONNECTOR_JWT_SECRET'];
  if (!connectorJwtSecret && nodeEnv !== 'production') {
    connectorJwtSecret = `${jwtSecret}-connector`;
  }
  if (!connectorJwtSecret) {
    throw new Error('CONNECTOR_JWT_SECRET environment variable is required in production');
  }
  assertConnectorJwtSecretDistinctFromUserSecret(jwtSecret, connectorJwtSecret);

  const notificationInit = initializeNotificationService(config, database);
  const { notificationService, emailTransport, fromEmail, fromName } = notificationInit;

  app.use('/api/health', healthRouter);

  // The API is never a page anyone should find in a search engine, on any host.
  app.get('/robots.txt', (_req: Request, res: Response) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });

  // Seed endpoint (development/test only)
  if (database) {
    app.use('/api/seed', seedRouter({ database, jwtSecret, assetStore: createAssetStore() }));
  }

  // Legacy alerts route (for notification creation) - POST /api/alerts.
  // Mounted below inside the `if (database)` block so authMiddleware + IStudentReader
  // ownership check (DEF-003) can be applied. When database is unavailable the route
  // is intentionally not exposed.
  const notificationQueue = database ? new MongoQueue(database) : undefined;

  if (database) {
    const baseUrl =
      config.baseUrl ??
      process.env['BASE_URL'] ??
      process.env['WEB_URL'] ??
      'http://localhost:2800';
    const passwordResetTokenStore = new PasswordResetTokenRepository(database);
    const refreshTokenStore = new RefreshTokenRepository(database);
    const sessionRepository = new SessionRepository(database);
    const oauthAccountRepository = new OAuthAccountRepository(database);
    const sendGridConfig = getSendGridConfig(config);
    if (nodeEnv === 'production' && !sendGridConfig.apiKey) {
      throw new Error(
        'SENDGRID_API_KEY environment variable is required in production for invite and password reset emails'
      );
    }
    const sendGrid = sgMail as unknown as MailService;
    // Invite, password-reset and password-changed emails share this client. Point it at
    // the Noctusoft relay here; it was only set inside initializeNotificationService, so
    // these senders called api.sendgrid.com directly and every relay key got a 401.
    applySendGridBaseUrl(sgMail, process.env['SENDGRID_BASE_URL']);
    const passwordResetEmailSender = new SendGridPasswordResetEmailSender(sendGridConfig, sendGrid);
    const emailTransferConfirmation = new SendGridEmailTransferConfirmationSender(
      sendGridConfig,
      sendGrid
    );
    const passwordChangedEmailSender = new SendGridPasswordChangedEmailSender(
      sendGridConfig,
      sendGrid
    );

    // The access token's lifetime is also how long a device stays signed in after its session
    // is signed out from another device. The sessions page says so ("within 15 minutes"):
    // keep the two in step if this default changes.
    const authService = new AuthService(
      database,
      jwtSecret,
      process.env['JWT_ACCESS_EXPIRES_IN'] ?? process.env['JWT_EXPIRES_IN'] ?? '15m',
      passwordResetTokenStore,
      passwordResetEmailSender,
      baseUrl,
      refreshTokenStore,
      process.env['REFRESH_TOKEN_EXPIRES_IN'] ?? '30d',
      process.env['SESSION_REFRESH_TOKEN_EXPIRES_IN'] ?? '24h',
      oauthAccountRepository
    );

    // User-facing API routes
    app.use(
      '/api/auth',
      authRouter({
        database,
        jwtSecret,
        jwtExpiresIn:
          process.env['JWT_ACCESS_EXPIRES_IN'] ?? process.env['JWT_EXPIRES_IN'] ?? '15m',
        passwordResetTokenStore,
        passwordResetEmailSender,
        baseUrl,
        refreshTokenStore,
        refreshTokenExpiresIn: process.env['REFRESH_TOKEN_EXPIRES_IN'] ?? '30d',
        sessionRefreshTokenExpiresIn: process.env['SESSION_REFRESH_TOKEN_EXPIRES_IN'] ?? '24h',
        sessionRepository,
        oauthAccountRepository,
        authService,
        // Does nothing unless DEMO_ACCOUNT_PASSWORD is set on this server.
        beforeLogin: createDemoSignInRepair({
          database,
          jwtSecret,
          assetStore: createAssetStore(),
        }),
      })
    );
    app.use('/api/auth/cli', cliAuthRouter({ database, authService, baseUrl }));
    app.use('/api/sessions', sessionsRouter({ database, authService }));

    const {
      emailTransport: magicEmailTransport,
      fromEmail: magicFromEmail,
      fromName: magicFromName,
      guardedSmsSender,
    } = notificationInit;
    const messageLog = new CommunicationLogRepository(database);
    const findUserIdByEmail = async (email: string): Promise<string | undefined> =>
      (await new UserRepository(database).findByEmail(email))?._id?.toString();
    const magicLinkSender = new MagicLinkSender(
      magicEmailTransport,
      { fromEmail: magicFromEmail, fromName: magicFromName },
      guardedSmsSender,
      { log: messageLog, findUserIdByEmail }
    );
    // Sharing invitations ride the same transport as magic links, so the accept button in the
    // mail points at the /magic route this server actually serves (sharing-spec D5).
    const sharingEmailSender = new SharingInviteEmailSender(
      magicEmailTransport,
      { fromEmail: magicFromEmail, fromName: magicFromName },
      { log: messageLog, findUserIdByEmail }
    );
    // ONE sharing graph for the process: /api/students/:id/contacts*, /parents* and /api/sharing
    // share the magic-link issuer, SMS opt-in, rate limiter, audit trail and web origin.
    const sharing = new SharingService({ database, baseUrl, emailSender: sharingEmailSender });

    app.use(
      '/api/portal-accounts',
      authMiddleware(authService),
      requireParent,
      portalAccountsRouter({ database })
    );
    app.use(
      '/api/household',
      authMiddleware(authService),
      requireParent,
      householdSourcesRouter({ database })
    );
    app.use(
      '/api/students',
      authMiddleware(authService),
      requireParent,
      studentsRouter({
        database,
        baseUrl,
        jwtSecret,
        emailTransferConfirmation,
        sharing,
        magicLinkSender,
        // The parent's Nudge button. Queued here; the workers process sends the push to the
        // student's phone and the email, as it does for the reminder ladder.
        ...(notificationQueue && {
          nudgeSink: createReminderSink({
            database,
            queue: notificationQueue,
            webOrigin: baseUrl,
          }),
        }),
      })
    );
    // Sharing across students (invite several at once, pending list, accept/decline, leave, mine).
    app.use(
      '/api/sharing',
      authMiddleware(authService),
      requireParent,
      sharingRouter({ database, sharing })
    );
    // Public: a co-parent opts in to texts themselves from a link the inviting parent shares.
    app.use('/api/sms/optin', smsOptInRouter({ database, guardedSmsSender }));
    // Public, rate-limited: where a tap on a short link in a text goes (the web's /s/<code>).
    app.use('/api/short-links', shortLinksRouter({ database, baseUrl }));
    app.use(
      '/api/studio',
      authMiddleware(authService),
      requireStudent,
      studioRouter({
        database,
        baseUrl: baseUrl ?? '',
        jwtSecret,
        // A student's "Need help" tap enqueues a notify job the same way ingest alerts do.
        alertQueue: notificationQueue,
      })
    );
    app.use(
      '/api/integrations',
      authMiddleware(authService),
      requireParent,
      integrationsRouter({ database, connectorJwtSecret })
    );
    // The store this server sells through. Built before the routers that must tell the
    // store to stop billing (account deletion, admin cancel), not only the billing ones.
    const relayEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...(config.relayUrl !== undefined ? { RELAY_URL: config.relayUrl } : {}),
      ...(config.relayApiKey !== undefined ? { RELAY_API_KEY: config.relayApiKey } : {}),
      ...(config.relayWebhookSecret !== undefined
        ? { RELAY_WEBHOOK_SECRET: config.relayWebhookSecret }
        : {}),
      ...(config.relayStoreAlias !== undefined
        ? { RELAY_STORE_ALIAS: config.relayStoreAlias }
        : {}),
      ...(config.relayStoreMode !== undefined ? { RELAY_STORE_MODE: config.relayStoreMode } : {}),
    };
    const storeConfig = resolveNoctusoftStoreConfig(relayEnv);
    const webhookSecret =
      config.relayWebhookSecret ??
      relayEnv['RELAY_WEBHOOK_SECRET'] ??
      process.env['RELAY_WEBHOOK_SECRET'];
    const storeClient = storeConfig ? new NoctusoftStoreClient(storeConfig) : undefined;

    // Account routes (push tokens for parent and student logins, email transfer).
    // Push registration is any authenticated user; household email transfer is
    // requireParent inside the router.
    app.use(
      '/api/account',
      authMiddleware(authService),
      createAccountRouter({
        database,
        baseUrl,
        // Does nothing until the Sign in with Apple key variables are set on this server.
        appleTokenRevoker: new AppleTokenRevoker(appleRevocationConfigFromEnv()),
        // Account deletion removes the household's synced files from here.
        assetStore: createAssetStore(),
        // Account deletion cancels the buyer's store subscription before anything is removed.
        ...(storeClient ? { storeClient } : {}),
      })
    );
    app.use(
      '/api/oauth',
      createGoogleOAuthRouter({
        database,
        jwtSecret: jwtSecret ?? '',
        baseUrl,
        authService,
      })
    );

    // Legacy alerts route (for notification creation) - POST /api/alerts.
    // Auth + ownership-checked per DEF-003.
    app.use(
      '/api/alerts',
      authMiddleware(authService),
      requireParent,
      alertsRouter(notificationService, {
        queue: notificationQueue,
        studentReader: new StudentRepository(database),
      })
    );

    // New alerts API routes (for fetching/managing alerts) - GET/POST/DELETE /api/alerts-api
    app.use(
      '/api/alerts-api',
      authMiddleware(authService),
      requireParent,
      alertsApiRouter({ database })
    );
    // Email history API routes
    app.use(
      '/api/email-history',
      authMiddleware(authService),
      requireParent,
      emailHistoryRouter({
        database,
        transport: emailTransport,
        fromEmail,
        fromName,
      })
    );
    // "Messages to you": every email, text and push sent to the caller (owner or shared adult).
    app.use(
      '/api/me/messages',
      authMiddleware(authService),
      requireParent,
      myMessagesRouter({ database })
    );
    // Settings API routes
    app.use(
      '/api/settings',
      authMiddleware(authService),
      requireParent,
      settingsRouter({ database, authService })
    );
    app.use(
      '/api/consents',
      authMiddleware(authService),
      requireParent,
      consentsRouter({ database })
    );
    // Agenda API routes (unified assignments + recurring events)
    app.use('/api/agenda', agendaRouter({ database, notificationService, jwtSecret }));
    // SLC ingestion (device auth is public; approval uses user JWT; ingestion uses connector JWT)
    app.use(
      '/api/ingest/v1',
      ingestV1Router({
        database,
        jwtSecret,
        connectorJwtSecret,
        queue: notificationQueue,
        assetStore: createAssetStore(),
      })
    );

    const sourceInviteStore = new SourceInviteRepository(database);
    const sourceInviteService = new SourceInviteService(
      sourceInviteStore,
      new SystemClock(),
      new CryptoTokenGenerator(),
      new Sha256TokenHasher(),
      new StudentRepositoryOwnerLookup(new StudentRepository(database))
    );
    const sourceInviteMailer = new SendGridSourceInviteEmailSender(sendGridConfig, sendGrid);
    const sourceInviteConfig = {
      issuer: sourceInviteService,
      redeemer: sourceInviteService,
      mailer: sourceInviteMailer,
      landing: new InstallLandingRenderer(),
      apiPublicOrigin: resolveApiBaseUrl(baseUrl) || baseUrl,
      webOrigin: baseUrl,
      limiter: new MemoryRateLimiter(),
    };
    app.use(
      '/api/source-invites',
      authMiddleware(authService),
      requireParent,
      sourceInvitesRouter(sourceInviteConfig)
    );
    app.use('/install-source', installSourceRouter(sourceInviteConfig));

    // Asset upload (connector auth) — mount under ingest path. ASSET_STORE=local|s3; S3 uses Railway Buckets or R2/B2.
    const assetStore = createAssetStore();
    const assetBaseUrl =
      process.env['ASSET_BASE_URL'] ??
      (process.env['RAILWAY_PUBLIC_DOMAIN']
        ? `https://${process.env['RAILWAY_PUBLIC_DOMAIN']}`
        : baseUrl);
    const assetsConfig = {
      database,
      jwtSecret: jwtSecret ?? '',
      connectorJwtSecret,
      assetStore,
      baseUrl: assetBaseUrl,
      authService,
    };
    app.use('/api/ingest/v1/assets', createAssetUploadRouter(assetsConfig));
    app.use('/api/assets', createAssetServeRouter(assetsConfig));
    const scrapersRoutes = express.Router();
    scrapersRoutes.use(
      createScrapersRouter({
        database,
        publisherUserIds: process.env['SCRAPER_PUBLISHER_USER_IDS']?.split(',').filter(Boolean),
      })
    );
    scrapersRoutes.use(
      createScrapersRepairRouter({
        database,
        jwtSecret,
        assetStore,
      })
    );
    app.use('/api/scrapers', scrapersRoutes);

    // Admin API routes (separate authentication)
    // The address allowlist comes first, so a request from an address that is not on it is
    // refused before any admin route, sign-in included. It lets everything through when
    // ADMIN_IP_ALLOWLIST is unset. The one admin-token route outside /api/admin,
    // POST /api/scrapers/repair, applies the same allowlist itself.
    app.use('/api/admin', adminIpRestrictFromEnv());
    const adminRevokedTokenStore = new AdminRevokedTokenRepository(database);
    const adminMfaTokenStore = new AdminMFATokenRepository(database);
    const adminStepUpChallengeStore = new AdminStepUpChallengeRepository(database);
    const adminPasswordResetTokenStore = new AdminPasswordResetTokenRepository(database);
    const adminAuthService = new AdminAuthService(
      database,
      jwtSecret,
      undefined,
      undefined,
      adminRevokedTokenStore,
      adminMfaTokenStore,
      adminPasswordResetTokenStore,
      passwordResetEmailSender,
      baseUrl
    );
    app.use(
      '/api/admin/auth',
      adminAuthRouter({
        database,
        jwtSecret,
        revokedTokenStore: adminRevokedTokenStore,
        mfaTokenStore: adminMfaTokenStore,
        stepUpChallengeStore: adminStepUpChallengeStore,
        adminPasswordResetTokenStore,
        adminPasswordResetEmailSender: passwordResetEmailSender,
        adminBaseUrl: baseUrl,
        sessionRepository,
      })
    );
    app.use(
      '/api/admin/sessions',
      adminSessionsRouter({
        database,
        adminAuthService,
        adminJwtSecret: jwtSecret ?? process.env['JWT_SECRET'] ?? '',
      })
    );
    app.use(
      '/api/admin/customers',
      customersRouter({
        database,
        jwtSecret,
        authService,
        passwordChangedEmailSender,
        baseUrl,
        ...(storeClient ? { storeClient } : {}),
      })
    );

    // Every admin router takes the server's token secret, the one admin sign-in signs with.
    // Their config types require it: six of these were once mounted without it, checked
    // tokens against their own defaults, and would have answered 401 to a signed-in admin
    // wherever those differed (routes/admin/adminServerWiring.test.ts).
    app.use(
      '/api/admin/subscriptions',
      subscriptionsRouter({ database, jwtSecret, ...(storeClient ? { storeClient } : {}) })
    );
    app.use(
      '/api/admin/payments',
      paymentsRouter({ database, jwtSecret, ...(storeClient ? { storeClient } : {}) })
    );
    app.use('/api/admin/coupons', couponsRouter({ database, jwtSecret }));
    app.use('/api/admin/invoices', invoicesRouter({ database, jwtSecret }));
    app.use('/api/admin/audit-logs', auditLogsRouter({ database, jwtSecret }));
    app.use('/api/admin/communications', communicationsRouter({ database, jwtSecret }));
    app.use('/api/admin/users', adminUsersRouter({ database, jwtSecret }));
    app.use('/api/admin/analytics', analyticsRouter({ database, jwtSecret }));
    app.use('/api/admin/ai', createAdminAiRouter({ database, jwtSecret }));
    app.use('/api/admin/reports', reportsRouter({ database, jwtSecret }));
    app.use('/api/admin/diagnostics', createDiagnosticsRouter({ database, jwtSecret }));
    app.use('/api/admin', notesRouter({ database, jwtSecret }));

    // Webhook ingestion (delivery tracking)
    app.use('/api/webhooks/communications', communicationsWebhooksRouter({ database }));

    // Twilio webhooks (inbound SMS, delivery status callbacks)
    app.use('/api/webhooks/twilio', twilioWebhookRouter({ database }));

    // Public, and mounted before the signed-in billing routes so it answers first.
    const checkoutOpen = isCheckoutOpen(relayEnv);
    app.use('/api/billing/status', billingStatusRouter({ checkoutOpen }));

    if (storeClient && storeConfig) {
      app.use(
        '/api/billing',
        authMiddleware(authService),
        requireParent,
        billingRouter({
          database,
          storeClient,
          webBaseUrl: baseUrl,
          returnOrigins: allowedOrigins,
          checkoutOpen,
        })
      );
    }

    // The store's events are taken only when this server knows which store row it
    // sells through: without the alias an event from another row could not be told apart.
    const webhookStoreAlias = relayEnv['RELAY_STORE_ALIAS'];
    if (webhookSecret && !webhookStoreAlias) {
      logger.error(
        'RELAY_WEBHOOK_SECRET is set without RELAY_STORE_ALIAS; the store webhook is not mounted'
      );
    }
    if (webhookSecret && webhookStoreAlias) {
      app.use(
        '/api/webhooks/noctusoft',
        express.raw({ type: 'application/json' }),
        (req: Request, _res: Response, next: NextFunction) => {
          if (Buffer.isBuffer(req.body)) {
            (req as unknown as { body: string }).body = req.body.toString('utf8');
          }
          next();
        },
        noctusoftWebhookRouter({
          database,
          webhookSecret,
          // Events from another store row or in the other mode change nothing here.
          storeAlias: webhookStoreAlias,
          storeMode: resolveStoreMode(relayEnv),
          // A failed payment cancels the store subscription at once.
          ...(storeClient ? { storeClient } : {}),
        })
      );
    }
  }

  // Unknown routes get the standard JSON envelope; the error handler is last.
  app.use(notFoundHandler);
  app.use(createErrorHandler());

  return app;
}

/**
 * Start the server.
 *
 * @param config - Server configuration
 */
export async function startServer(config: IServerConfig = {}): Promise<void> {
  initSentry();
  installProcessHandlers(logger);

  const bootStartedAt = Date.now();
  const database = await initializeDatabase(config);
  const indexesStartedAt = Date.now();
  await createIndexes(database);
  // The server listens only after this, and Railway stops the old container before the new one
  // starts (the service has a volume), so this time is how long a deploy leaves the API down.
  // On 2026-12-08 it ran past the health check's limit and production stayed down for hours.
  logger.info(
    {
      connectMs: indexesStartedAt - bootStartedAt,
      indexesMs: Date.now() - indexesStartedAt,
    },
    'database ready'
  );
  // Read back from the database, so the log says what is in force (0 would mean the queue
  // loses any job the workers do not pick up within a minute of its due time).
  logger.info(
    { jobRecordTtlSeconds: await jobRecordTtlSeconds(database) },
    'queue jobs are kept this long after they are due'
  );
  await maybeBootstrapFirstAdmin(database);
  const app = createApp(config, database);
  const port = config.port ?? parseInt(process.env['PORT'] ?? '3000', 10);

  const server = app.listen(port, () => {
    logger.info({ port, bootMs: Date.now() - bootStartedAt }, 'server running');
  });

  // The account reacts to a sync (join/AI step, then missing-work alerts and messages) once its
  // runs have stopped landing: `/complete` queues the react job, this drains it. Every API
  // instance drains; a job is claimed by one. INGEST_REACT_RUNNER=off leaves it to others.
  const reactRunner =
    process.env['INGEST_REACT_RUNNER'] === 'off'
      ? undefined
      : new IngestReactRunner({
          database,
          queue: new MongoQueue(database),
          assetStore: createAssetStore(),
          pollIntervalMs: Number(process.env['INGEST_REACT_POLL_MS']) || undefined,
        });
  reactRunner?.start();

  // One-time data migration, opt-in via REKEY_ADAPTER_IDS (dry-run | apply). Runs after
  // listen so health checks pass while it works; failures are logged, never fatal.
  void rekeyAdapterIdsOnBoot(database, logger).catch((err: unknown) => {
    logger.error({ err }, 'rekey-adapter-ids on boot failed');
  });
  void backfillBindingsOnBoot(database, logger).catch((err: unknown) => {
    logger.error({ err }, 'backfill-bindings on boot failed');
  });
  // Sharing S3, two opt-in steps (dry-run | apply), markers in one_time_migrations:
  //  1. ALERT_STUDENT_ID_MIGRATION rewrites legacy alert rows' portal student ids to Mongo ids
  //     (scoped by owner) so shared adults can see them;
  //  2. ALERT_ACK_BY_MIGRATION copies legacy owner acknowledgements into acknowledgedBy[owner].
  void alertStudentIdOnBoot(database, logger).catch((err: unknown) => {
    logger.error({ err }, 'alert-student-id on boot failed');
  });
  void alertAckByOnBoot(database, logger).catch((err: unknown) => {
    logger.error({ err }, 'alert-ack-by on boot failed');
  });

  // Graceful shutdown: stop accepting connections, then exit. Railway sends
  // SIGTERM on redeploys; in-flight requests get a chance to finish.
  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down');
    // A react cut short here is taken back by another instance (or this one after restart).
    void reactRunner?.stop();
    server.close(() => {
      process.exit(0);
    });
    // Force-exit if connections refuse to drain.
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Start server if this file is run directly
if (require.main === module) {
  startServer().catch((error: unknown) => {
    logger.fatal({ err: error }, 'failed to start server');
    process.exit(1);
  });
}
