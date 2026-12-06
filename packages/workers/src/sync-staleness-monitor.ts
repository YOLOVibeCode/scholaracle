import { type Db, ObjectId } from 'mongodb';
import { MessageRecorder, studentIdsOf, type IEmailTransport } from '@scholaracle/agents';
import { getErrorReporter } from '@scholaracle/contracts';
import { CommunicationLogRepository } from '@scholaracle/database';
import { logger } from './logger';

// ---------------------------------------------------------------------------
// Sync Staleness Monitor
// ---------------------------------------------------------------------------
// Periodically checks all students with enabled data sources. If any source
// hasn't synced within the configured threshold, sends a single alert email
// to the account owner.
//
// One email per stale spell. Each alert is written to the database with the
// sources it named, so the next check, and the worker a deploy starts, both
// know the owner has been told. The owner hears again only when a source that
// was not in the last email goes stale, or when a source synced after that
// email and has stopped again.
// ---------------------------------------------------------------------------

export interface ISyncStalenessMonitorConfig {
  /** When false, start() does not schedule checks (default true). */
  readonly enabled?: boolean;
  /** Delay before the first check after start() (default 30 s). */
  readonly initialDelayMs?: number;
  /** How often to check for stale syncs (default 1 hour). */
  readonly checkIntervalMs?: number;
  /** How long without a sync before an alert is sent (default 48 hours). */
  readonly staleThresholdMs?: number;
  /** From email address for alert emails. */
  readonly fromEmail: string;
  /** From name for alert emails. */
  readonly fromName: string;
  /** The clock, in epoch milliseconds (default Date.now). Tests pass their own. */
  readonly now?: () => number;
}

/** Env-driven fields for the staleness monitor (fromEmail/fromName set elsewhere). */
export type ISyncStalenessMonitorEnvConfig = Pick<
  ISyncStalenessMonitorConfig,
  'enabled' | 'initialDelayMs' | 'checkIntervalMs' | 'staleThresholdMs'
>;

/** A data source sub-document on a Student record. */
interface IStudentDataSource {
  readonly id?: string;
  readonly displayName?: string;
  readonly pluginId?: string;
  readonly enabled?: boolean;
  readonly lastScraped?: Date;
  readonly lastSuccess?: Date;
  readonly lastSuccessAt?: Date;
  readonly lastSyncedByUserId?: string;
}

/** Minimal student document shape. */
interface IStudentRecord {
  readonly _id: unknown;
  readonly name?: string;
  readonly userId: unknown;
  readonly dataSources?: readonly IStudentDataSource[];
}

/** The last stale-sync email a person was sent. One document per recipient. */
interface IStaleAlertRecord {
  /** The recipient's user id, as a string. */
  readonly _id: string;
  readonly alertedAt: Date;
  /** The sources that email named: `<student id>:<source id>`. */
  readonly sourceKeys: readonly string[];
}

/** Where the monitor keeps who has been told about what. */
export const STALE_ALERTS_COLLECTION = 'sync_staleness_alerts';

const DEFAULT_INITIAL_DELAY_MS = 30_000;
const DEFAULT_CHECK_INTERVAL_MS = 60 * 60_000; // 1 hour
const DEFAULT_STALE_THRESHOLD_MS = 48 * 60 * 60_000; // 48 hours

function parseEnvFlag(raw: string | undefined): boolean {
  if (raw === undefined) return true;
  const v = raw.trim().toLowerCase();
  return v !== '0' && v !== 'false' && v !== 'no';
}

function parseEnvMs(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function buildSyncStalenessConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env
): ISyncStalenessMonitorEnvConfig {
  const intervalRaw = env['STALENESS_INTERVAL_MS'] ?? env['STALENESS_CHECK_INTERVAL_MS'];
  return {
    enabled: parseEnvFlag(env['STALENESS_ENABLED']),
    initialDelayMs: parseEnvMs(env['STALENESS_INITIAL_DELAY_MS'], DEFAULT_INITIAL_DELAY_MS),
    checkIntervalMs: parseEnvMs(intervalRaw, DEFAULT_CHECK_INTERVAL_MS),
    staleThresholdMs: parseEnvMs(env['STALENESS_THRESHOLD_MS'], DEFAULT_STALE_THRESHOLD_MS),
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Prefer phone/CLI ingest `lastSuccessAt`, then legacy fields. Exported for tests. */
export function latestSyncDate(ds: IStudentDataSource): Date | null {
  const raw = ds.lastSuccessAt ?? ds.lastSuccess ?? ds.lastScraped;
  if (!raw) return null;
  return new Date(raw as unknown as string);
}

export function isDataSourceStale(ds: IStudentDataSource, staleThreshold: Date): boolean {
  const lastSynced = latestSyncDate(ds);
  return !lastSynced || lastSynced < staleThreshold;
}

function formatLastSynced(lastSynced: Date | null): string {
  return lastSynced
    ? lastSynced.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : 'never';
}

interface IStaleSourceLine {
  /** `<student id>:<source id>`; what the alert record remembers. */
  readonly key: string;
  readonly studentName: string;
  readonly sourceName: string;
  readonly lastSynced: Date | null;
}

function staleSourceKey(student: IStudentRecord, ds: IStudentDataSource): string {
  return `${String(student._id)}:${ds.id ?? ds.pluginId ?? ds.displayName ?? 'source'}`;
}

/**
 * Whether the owner has something new to hear. Exported for tests.
 * True when they were never emailed, when a stale source was not in the last email, or when
 * a stale source synced after that email (it worked again and has stopped again).
 */
export function hasNewsSinceLastAlert(
  lastAlert: Pick<IStaleAlertRecord, 'alertedAt' | 'sourceKeys'> | undefined,
  staleSources: readonly Pick<IStaleSourceLine, 'key' | 'lastSynced'>[]
): boolean {
  if (!lastAlert) return true;
  const alertedAt = new Date(lastAlert.alertedAt).getTime();
  return staleSources.some(
    (source) =>
      !lastAlert.sourceKeys.includes(source.key) ||
      (source.lastSynced !== null && source.lastSynced.getTime() > alertedAt)
  );
}

function buildStaleSourceTextLines(lines: readonly IStaleSourceLine[]): string {
  return lines
    .map((s) => {
      const lastStr = formatLastSynced(s.lastSynced);
      return `• ${s.studentName} — ${s.sourceName} (last synced: ${lastStr})`;
    })
    .join('\n');
}

function buildStaleSourceHtmlLines(lines: readonly IStaleSourceLine[]): string {
  return lines
    .map((s) => {
      const lastStr = formatLastSynced(s.lastSynced);
      const name = escapeHtml(s.studentName);
      const source = escapeHtml(s.sourceName);
      return `<li><strong>${name}</strong> &mdash; ${source} (last synced: ${lastStr})</li>`;
    })
    .join('\n');
}

export class SyncStalenessMonitor {
  private readonly _db: Db;
  private readonly _transport: IEmailTransport;
  private readonly _enabled: boolean;
  private readonly _initialDelayMs: number;
  private readonly _checkMs: number;
  private readonly _thresholdMs: number;
  private readonly _fromEmail: string;
  private readonly _fromName: string;
  private readonly _now: () => number;
  private _interval: ReturnType<typeof setInterval> | null = null;
  private _initialTimer: ReturnType<typeof setTimeout> | null = null;
  private _recorder?: MessageRecorder;

  constructor(db: Db, transport: IEmailTransport, config: ISyncStalenessMonitorConfig) {
    this._db = db;
    this._transport = transport;
    this._enabled = config.enabled ?? true;
    this._initialDelayMs = config.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
    this._checkMs = config.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
    this._thresholdMs = config.staleThresholdMs ?? DEFAULT_STALE_THRESHOLD_MS;
    this._fromEmail = config.fromEmail;
    this._fromName = config.fromName;
    this._now = config.now ?? Date.now;
  }

  public start(): void {
    if (!this._enabled) {
      logger.info({ job: 'staleness-monitor' }, 'staleness monitor disabled — not scheduling');
      return;
    }
    if (this._interval) return;
    const runSafely = (): void => {
      void this.runCheck().catch((e: unknown) => {
        logger.error({ err: e, job: 'staleness-monitor' }, 'staleness check failed');
        getErrorReporter().captureException(e, { job: 'staleness-monitor' });
      });
    };
    this._initialTimer = setTimeout(() => {
      this._initialTimer = null;
      runSafely();
    }, this._initialDelayMs);
    this._interval = setInterval(runSafely, this._checkMs);
    logger.info(
      {
        job: 'staleness-monitor',
        checkEveryMinutes: Math.round(this._checkMs / 60_000),
        thresholdHours: Math.round(this._thresholdMs / 3_600_000),
        initialDelayMs: this._initialDelayMs,
      },
      'staleness monitor started'
    );
  }

  public stop(): void {
    if (this._initialTimer) {
      clearTimeout(this._initialTimer);
      this._initialTimer = null;
    }
    if (this._interval) {
      clearInterval(this._interval);
      this._interval = null;
    }
  }

  // -------------------------------------------------------------------------
  // Core check
  // -------------------------------------------------------------------------

  public async runCheck(): Promise<void> {
    const now = this._now();
    const staleThreshold = new Date(now - this._thresholdMs);

    const students = this._db.collection('students');
    const allStudents = (await students.find({}).toArray()) as unknown as IStudentRecord[];

    const staleByRecipient = new Map<string, IStaleSourceLine[]>();

    const addLine = (recipientUserId: string, line: IStaleSourceLine): void => {
      const list = staleByRecipient.get(recipientUserId) ?? [];
      if (list.some((existing) => existing.key === line.key)) return;
      list.push(line);
      staleByRecipient.set(recipientUserId, list);
    };

    for (const student of allStudents) {
      const sources = student.dataSources ?? [];
      for (const ds of sources) {
        if (ds.enabled === false) continue;

        if (isDataSourceStale(ds, staleThreshold)) {
          const line: IStaleSourceLine = {
            key: staleSourceKey(student, ds),
            studentName: student.name ?? 'Unknown Student',
            sourceName: ds.displayName ?? ds.pluginId ?? 'Unknown Source',
            lastSynced: latestSyncDate(ds),
          };
          const ownerKey = String(student.userId);
          addLine(ownerKey, line);
          const lastSyncer = ds.lastSyncedByUserId?.trim() ?? '';
          if (lastSyncer !== '' && lastSyncer !== ownerKey) {
            addLine(lastSyncer, line);
          }
        }
      }
    }

    if (staleByRecipient.size === 0) return;

    const alerts = this._db.collection<IStaleAlertRecord>(STALE_ALERTS_COLLECTION);
    const lastAlertByRecipient = new Map<string, IStaleAlertRecord>();
    for (const record of await alerts
      .find({ _id: { $in: [...staleByRecipient.keys()] } })
      .toArray()) {
      lastAlertByRecipient.set(record._id, record);
    }

    const users = this._db.collection('users');
    const thresholdHours = Math.round(this._thresholdMs / 3_600_000);
    for (const [recipientKey, staleSources] of staleByRecipient) {
      if (!hasNewsSinceLastAlert(lastAlertByRecipient.get(recipientKey), staleSources)) continue;

      let recipient: Record<string, unknown> | null = null;
      try {
        recipient = (await users.findOne({ _id: new ObjectId(recipientKey) })) as Record<
          string,
          unknown
        > | null;
      } catch {
        continue;
      }

      if (!recipient?.['email']) {
        logger.warn(
          { recipientKey, job: 'staleness-monitor' },
          'recipient has no email - skipping alert'
        );
        continue;
      }

      const email = recipient['email'] as string;
      const recipientName = (recipient['name'] as string) ?? 'Parent';

      const message = buildStaleAlert(recipientName, staleSources, thresholdHours);
      const row = {
        userId: recipientKey,
        recipientUserId: recipientKey,
        channel: 'email' as const,
        type: 'notification' as const,
        subject: message.subject,
        content: message.text,
        htmlContent: message.html,
        recipientEmail: email,
        triggeredBy: 'scheduled' as const,
        templateName: 'email_sync_stale',
        kind: 'sync_stale' as const,
        studentIds: studentIdsOf(staleSources.map((source) => source.key.split(':')[0])),
      };
      try {
        await this._transport.send({
          to: email,
          from: { email: this._fromEmail, name: this._fromName },
          subject: message.subject,
          text: message.text,
          html: message.html,
        });
        logger.info(
          { email, staleCount: staleSources.length, job: 'staleness-monitor' },
          'stale-sync alert sent'
        );
      } catch (err) {
        logger.error({ err, email, job: 'staleness-monitor' }, 'failed to send stale-sync alert');
        await this._history().record({
          ...row,
          status: 'failed',
          failedAt: new Date(now),
          failureReason: err instanceof Error ? err.name : 'send_failed',
        });
        continue;
      }
      await this._history().record({ ...row, status: 'sent', sentAt: new Date(now) });

      try {
        await alerts.updateOne(
          { _id: recipientKey },
          {
            $set: {
              alertedAt: new Date(now),
              sourceKeys: staleSources.map((source) => source.key),
            },
          },
          { upsert: true }
        );
      } catch (err) {
        logger.error(
          { err, recipientKey, job: 'staleness-monitor' },
          'stale-sync alert sent but not recorded'
        );
      }
    }
  }

  /** Where each email is kept in the recipient's "Messages to you". */
  private _history(): MessageRecorder {
    this._recorder ??= new MessageRecorder(new CommunicationLogRepository(this._db));
    return this._recorder;
  }
}

/** The stale-sync email for one person. */
function buildStaleAlert(
  ownerName: string,
  staleSources: readonly IStaleSourceLine[],
  thresholdHours: number
): { readonly subject: string; readonly text: string; readonly html: string } {
  const sourceLines = buildStaleSourceTextLines(staleSources);
  const sourceHtmlLines = buildStaleSourceHtmlLines(staleSources);
  const safeOwner = escapeHtml(ownerName);
  const subject = `Scholarmancy: Sync has not run in ${thresholdHours}+ hours`;

  const guidance = 'Please open the app on your phone and run a sync for the affected student(s).';

  const text = `Hi ${ownerName},

We noticed the following data sources have not synced in over ${thresholdHours} hours:

${sourceLines}

This means grade and assignment updates may not be current. ${guidance}

If you believe this is an error, please contact support.

— The Scholarmancy Team`;

  const html = `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <h2 style="color: #d97706;">Sync Alert</h2>
  <p>Hi ${safeOwner},</p>
  <p>We noticed the following data sources have not synced in over <strong>${thresholdHours} hours</strong>:</p>
  <ul style="line-height: 1.8;">
    ${sourceHtmlLines}
  </ul>
  <p>This means grade and assignment updates may not be current. ${escapeHtml(guidance)}</p>
  <p>If you believe this is an error, please contact support.</p>
  <p style="color: #6b7280; font-size: 14px; margin-top: 24px;">— The Scholarmancy Team</p>
</div>`;

  return { subject, text, html };
}
