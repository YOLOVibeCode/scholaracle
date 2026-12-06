import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import {
  CommunicationLogRepository,
  StudentRepository,
  type CommunicationLog,
} from '@scholaracle/database';
import {
  AuthenticationError,
  MESSAGES_PAGE_DEFAULT_LIMIT,
  MESSAGES_PAGE_MAX_LIMIT,
  NotFoundError,
  ValidationError,
  isMessageChannel,
  isMessageKind,
  maskEmail,
  maskPhone,
  readTextSummaryPayload,
  type IMessageChild,
  type IMessageDetail,
  type IMessageDetailResponse,
  type IMessageListResponse,
  type IMessageSummary,
  type MessageChannel,
  type MessageKind,
  type MessageStatus,
  type ITextSummaryPayload,
} from '@scholaracle/contracts';
import { firstNameOf, messageKindOf } from '@scholaracle/agents';
import type { IAuthenticatedRequest } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { sanitizeEmailHtml } from './sanitizeEmailHtml';

export interface IMyMessagesRouterConfig {
  readonly database: Db;
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const PREVIEW_MAX = 160;

function callerOf(req: Request): string {
  const userId = (req as IAuthenticatedRequest).userId;
  if (!userId) {
    throw new AuthenticationError('Unauthorized');
  }
  return userId;
}

/** A query value that is one string, or undefined. `?x=a&x=b` is refused, not guessed. */
function queryString(req: Request, name: string): string | undefined {
  const raw = req.query[name];
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string') {
    throw new ValidationError(`${name} must be given once`);
  }
  return raw;
}

function parseLimit(raw: string | undefined): number {
  if (raw === undefined) return MESSAGES_PAGE_DEFAULT_LIMIT;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1) {
    throw new ValidationError('limit must be a whole number from 1');
  }
  return Math.min(limit, MESSAGES_PAGE_MAX_LIMIT);
}

/** Every child id a row names: `studentIds`, or the older `relatedEntity` pair. */
function studentIdsOfRow(log: CommunicationLog): string[] {
  const ids = [...log.studentIds];
  if (log.relatedEntityType === 'student' && log.relatedEntityId) ids.push(log.relatedEntityId);
  return [...new Set(ids.filter((id) => OBJECT_ID.test(id)))];
}

/** Template names of rows written before kinds were recorded. */
const LEGACY_TEMPLATE_KINDS: Readonly<Record<string, MessageKind>> = {
  email_digest: 'digest',
  email_digest_resend: 'digest',
  email_glance: 'glance',
  sms_digest: 'text_summary',
  magic_link: 'sign_in',
};

/** What a row is: its kind, or for an older row, what its template says. */
function kindOfRow(log: CommunicationLog): MessageKind {
  if (log.kind !== undefined && isMessageKind(log.kind)) return log.kind;
  if (log.relatedEntityType === 'agenda_item') return 'reminder';
  const template = log.templateName ?? '';
  const known = LEGACY_TEMPLATE_KINDS[template];
  if (known !== undefined) return known;
  if (template.startsWith('sms_')) return messageKindOf({ triggerType: template.slice(4) });
  return 'other';
}

/** The first line of the text, shortened: the list never carries a whole message. */
function previewOf(content: string): string {
  const line =
    content
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part !== '') ?? '';
  return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX - 1)}…` : line;
}

/** Where it went, masked again in case the row is older than masking. */
function maskedRecipient(log: CommunicationLog): string | undefined {
  if (log.recipientEmail) return maskEmail(log.recipientEmail);
  if (log.recipientPhone) return maskPhone(log.recipientPhone);
  return undefined;
}

function iso(date: Date | undefined): string | undefined {
  return date instanceof Date ? date.toISOString() : undefined;
}

/**
 * A texted summary's detail, with only the children the reader can see now, each named as
 * they are now. Undefined for a row that has none.
 */
function visibleSummary(
  log: CommunicationLog,
  children: ReadonlyMap<string, string>
): ITextSummaryPayload | undefined {
  const stored = readTextSummaryPayload(log.summary);
  if (stored === null) return undefined;
  return {
    generatedAt: stored.generatedAt,
    children: stored.children.flatMap((child) => {
      const firstName = children.get(child.studentId);
      return firstName === undefined ? [] : [{ ...child, name: firstName }];
    }),
  };
}

/**
 * GET /api/me/messages and GET /api/me/messages/:id — "Messages to you".
 *
 * Every email, text and push sent to the caller, as one history: their own rows only (sent
 * to their account, or kept under it before recipients were recorded). Another adult's
 * messages about the same child are never in it. A child is named only when the caller can
 * see that child now. Mounted behind `authMiddleware` + `requireParent`.
 */
export function myMessagesRouter(config: IMyMessagesRouterConfig): Router {
  const router = Router();
  const logs = new CommunicationLogRepository(config.database);
  const students = new StudentRepository(config.database);

  /** id → first name, for the children among `ids` the caller can see. */
  async function visibleChildren(
    userId: string,
    ids: readonly string[]
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    const found = unique.length > 0 ? await students.findByIds(unique) : [];
    const out = new Map<string, string>();
    for (const student of found) {
      const id = student._id?.toString();
      if (id !== undefined && student.hasAccess(userId)) {
        out.set(id, firstNameOf(student.name, 'Your child'));
      }
    }
    return out;
  }

  function summaryOf(log: CommunicationLog, children: Map<string, string>): IMessageSummary {
    const named: IMessageChild[] = studentIdsOfRow(log).flatMap((id) => {
      const firstName = children.get(id);
      return firstName === undefined ? [] : [{ id, firstName }];
    });
    return {
      id: log._id?.toString() ?? '',
      channel: log.channel as MessageChannel,
      kind: kindOfRow(log),
      ...(log.subject !== undefined ? { subject: log.subject } : {}),
      preview: previewOf(log.content ?? ''),
      students: named,
      status: log.status as MessageStatus,
      createdAt: log.createdAt.toISOString(),
      ...(log.sentAt ? { sentAt: iso(log.sentAt) } : {}),
      ...(log.deliveredAt ? { deliveredAt: iso(log.deliveredAt) } : {}),
      ...(log.failedAt ? { failedAt: iso(log.failedAt) } : {}),
      ...(log.failureReason ? { failureReason: log.failureReason } : {}),
    };
  }

  router.get(
    '/',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = callerOf(req);
      const cursor = queryString(req, 'cursor');
      if (cursor !== undefined && cursor.length > 200) {
        throw new ValidationError('cursor is not one this server gave');
      }
      const limit = parseLimit(queryString(req, 'limit'));
      const channel = queryString(req, 'channel');
      if (channel !== undefined && !isMessageChannel(channel)) {
        throw new ValidationError('channel must be email, sms, push or in_app');
      }
      const kind = queryString(req, 'kind');
      if (kind !== undefined && !isMessageKind(kind)) {
        throw new ValidationError('kind is not one of the message kinds');
      }
      const studentId = queryString(req, 'studentId');
      if (studentId !== undefined) {
        // A child the caller cannot see is answered as if it did not exist.
        const student = OBJECT_ID.test(studentId) ? await students.findById(studentId) : null;
        if (!student || !student.hasAccess(userId)) {
          throw new NotFoundError('Student not found');
        }
      }

      const page = await logs.findOwnPage(userId, {
        ...(cursor !== undefined ? { cursor } : {}),
        limit,
        ...(studentId !== undefined ? { studentId } : {}),
        ...(channel !== undefined ? { channel } : {}),
        ...(kind !== undefined ? { kind } : {}),
      });
      const children = await visibleChildren(userId, page.logs.flatMap(studentIdsOfRow));
      const body: IMessageListResponse = {
        success: true,
        data: page.logs.map((log) => summaryOf(log, children)),
        nextCursor: page.nextCursor,
      };
      res.status(200).json(body);
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req: Request, res: Response) => {
      const userId = callerOf(req);
      const log = await logs.findOwnById(req.params['id'] ?? '', userId);
      if (!log) {
        throw new NotFoundError('Message not found');
      }
      const children = await visibleChildren(userId, [
        ...studentIdsOfRow(log),
        ...(readTextSummaryPayload(log.summary)
          ?.children.map((child) => child.studentId)
          .filter((id) => OBJECT_ID.test(id)) ?? []),
      ]);
      const to = maskedRecipient(log);
      const summary = visibleSummary(log, children);
      const detail: IMessageDetail = {
        ...summaryOf(log, children),
        content: log.content ?? '',
        ...(log.channel === 'email' && log.htmlContent
          ? { html: sanitizeEmailHtml(log.htmlContent) }
          : {}),
        ...(to !== undefined ? { to } : {}),
        ...(summary !== undefined ? { summary } : {}),
      };
      const body: IMessageDetailResponse = { success: true, data: detail };
      res.status(200).json(body);
    })
  );

  return router;
}
