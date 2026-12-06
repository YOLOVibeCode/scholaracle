/**
 * The daily text summary: one text per person per school day, at the time they picked,
 * when something is missing for a child they get texts about.
 *
 *   Scholarmancy: Christian 5 missing (2 new), Gideon 2, Ava 3. scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out.
 *
 * The schedule calls `flush` every minute. A person's summary is due at their time
 * (`dueTextSummarySlot`), waits out their quiet hours, and is dealt with once per school day:
 * sent, refused for good, or not needed. The text's short link opens its own message record,
 * whose page lists the missing work per child (`DailyTextSummaryComposer`).
 *
 * It replaces the summary that counted the alerts waiting in `sms_digest_pending`: a person's
 * waiting texts are cleared when their summary goes, since the summary covers them.
 */

import type { Db, ObjectId } from 'mongodb';
import {
  ShortLinkService,
  SmsDigestPendingRepository,
  TextSummaryStateRepository,
  type ITextSummaryState,
} from '@scholaracle/database';
import {
  DailyTextSummaryComposer,
  SmsNotSentError,
  type DailyTextSummary,
  textNotBefore,
  type GuardedSmsSender,
  type IShortLinkMaker,
  type ITextQuietHoursAccount,
} from '@scholaracle/agents';
import { logger } from '../logger';
import { dueTextSummarySlot, type ITextSummaryScheduleAccount } from './text-summary-slot';

/** After an attempt that did not go through, how long a person's summary waits before the next. */
export const TEXT_SUMMARY_RETRY_WAIT_MS = 15 * 60 * 1000;

/** A waiting text older than this is no longer news: it is dropped, whatever else happens. */
export const SMS_DIGEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** "New" in a person's first summary counts from this long before it. */
export const FIRST_SUMMARY_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export interface ITextSummaryFlusherOptions {
  /** Makes the short links. Default: `ShortLinkService` on the same database. */
  readonly links?: IShortLinkMaker;
}

export interface ITextSummaryFlushTally {
  /** People whose summary went out. */
  readonly sent: number;
  /** People with nothing to send today: nothing missing, or no child's texts. */
  readonly nothing: number;
  /** People whose summary cannot go to their number: refused for good. */
  readonly dropped: number;
  /** People whose summary did not go out and waits for a later attempt. */
  readonly waiting: number;
}

type Outcome = keyof ITextSummaryFlushTally | 'skipped';

type AccountDoc = ITextSummaryScheduleAccount & ITextQuietHoursAccount & { readonly _id: ObjectId };

const JOB = 'text-summary';

export class TextSummaryFlusher {
  private readonly _pending: SmsDigestPendingRepository;
  private readonly _state: TextSummaryStateRepository;
  private readonly _composer: DailyTextSummaryComposer;
  /**
   * Per person: no attempt before this time, after one that did not go through. Kept in
   * memory: a restart only tries again sooner. Which day was dealt with is kept in the
   * database (`text_summary_state`), so a restart never sends a day twice.
   */
  private readonly _notBefore = new Map<string, number>();

  constructor(
    private readonly _database: Db,
    private readonly _sender: GuardedSmsSender,
    options: ITextSummaryFlusherOptions = {}
  ) {
    this._pending = new SmsDigestPendingRepository(_database);
    this._state = new TextSummaryStateRepository(_database);
    this._composer = new DailyTextSummaryComposer(
      _database,
      options.links ?? new ShortLinkService({ database: _database })
    );
  }

  public async flush(now: Date = new Date()): Promise<ITextSummaryFlushTally> {
    const tally = { sent: 0, nothing: 0, dropped: 0, waiting: 0 };
    const dropped = await this._pending.deleteOlderThan(
      new Date(now.getTime() - SMS_DIGEST_MAX_AGE_MS)
    );
    if (dropped > 0) {
      logger.warn(
        { job: JOB, texts: dropped },
        'waiting texts dropped: they waited more than a week'
      );
    }

    const accounts = (await this._database
      .collection('users')
      .find(
        { role: { $ne: 'student' }, isSuspended: { $ne: true } },
        {
          projection: {
            _id: 1,
            timezone: 1,
            'preferences.notifications.quietHours': 1,
            'preferences.notifications.textSummaryTime': 1,
            'preferences.notifications.digestSchedule.schoolDays': 1,
          },
        }
      )
      .toArray()) as unknown as AccountDoc[];
    const due = accounts.flatMap((account) => {
      const slot = dueTextSummarySlot(account, now);
      return slot === null ? [] : [{ account, slot }];
    });
    if (due.length === 0) return tally;

    const states = await this._state.findByUserIds(due.map(({ account }) => String(account._id)));
    for (const { account, slot } of due) {
      const userId = String(account._id);
      const state = states.get(userId) ?? null;
      if (state?.lastSlot === slot) continue;
      try {
        const outcome = await this._flushOne(account, userId, slot, state, now);
        if (outcome !== 'skipped') tally[outcome] += 1;
      } catch (error: unknown) {
        // One person's trouble does not hold up everybody else's summary.
        this._notBefore.set(userId, now.getTime() + TEXT_SUMMARY_RETRY_WAIT_MS);
        tally.waiting += 1;
        logger.warn(
          { job: JOB, userId, error: error instanceof Error ? error.name : 'unknown' },
          'daily text summary not dealt with: it waits for the next attempt'
        );
      }
    }
    return tally;
  }

  private async _flushOne(
    account: AccountDoc,
    userId: string,
    slot: string,
    state: ITextSummaryState | null,
    now: Date
  ): Promise<Outcome> {
    if ((this._notBefore.get(userId) ?? 0) > now.getTime()) return 'skipped';
    // Never inside quiet hours, whatever the person lets through for urgent alerts.
    if (textNotBefore(account, 'info', now) !== null) return 'skipped';

    const since = state?.lastTextSummaryAt ?? new Date(now.getTime() - FIRST_SUMMARY_LOOKBACK_MS);
    let summary: DailyTextSummary;
    try {
      summary = await this._composer.compose(userId, since, now);
    } catch (error: unknown) {
      this._notBefore.set(userId, now.getTime() + TEXT_SUMMARY_RETRY_WAIT_MS);
      logger.warn(
        { job: JOB, userId, error: error instanceof Error ? error.name : 'unknown' },
        'daily text summary not built: it waits for the next attempt'
      );
      return 'waiting';
    }
    if (summary.outcome !== 'ready') {
      await this._state.markSlot(userId, slot);
      if (summary.outcome === 'no_texts') {
        // Nobody texts this person now: what waited for their summary has no one to go to.
        await this._pending.deleteByUserId(userId, now);
      }
      return 'nothing';
    }

    const { phone, studentIds, text } = summary;
    // Take the day first, atomically: a second worker (during a deploy) or a retry after a send
    // whose bookkeeping failed must not text the same person twice. Losing one day's summary to
    // a crash mid-send is the price; a duplicate text is worse.
    if (!(await this._state.claimSlot(userId, slot, now))) return 'skipped';
    try {
      // The gate writes the history row once, under the id the link already opens.
      await this._sender.sendTransactional(phone, text.body, {
        userId,
        recipientUserId: userId,
        studentIds,
        kind: 'text_summary',
        subject: 'Daily text summary',
        templateName: 'sms_text_summary',
        triggeredBy: 'scheduled',
        logId: text.logId,
        summary: text.summary,
      });
    } catch (error: unknown) {
      // What an error says can name the number: only its code is kept.
      const reason = error instanceof SmsNotSentError ? error.reason : 'unexpected_error';
      if (error instanceof SmsNotSentError && error.kind === 'recipient') {
        await this._state.markSlot(userId, slot);
        await this._pending.deleteByUserId(userId, now);
        logger.warn(
          { job: JOB, userId, reason },
          'daily text summary dropped: this number cannot be texted'
        );
        return 'dropped';
      }
      // Not sent: give the day back so the next attempt can take it.
      await this._state.releaseSlot(userId, slot);
      this._notBefore.set(userId, now.getTime() + TEXT_SUMMARY_RETRY_WAIT_MS);
      logger.warn(
        { job: JOB, userId, reason },
        'daily text summary not sent: it waits for the next attempt'
      );
      return 'waiting';
    }
    await this._state.markSlot(userId, slot, now);
    // The summary covers what waited for it; a text queued meanwhile waits for the next one.
    await this._pending.deleteByUserId(userId, now);
    return 'sent';
  }
}
