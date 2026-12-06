import type {
  IMessageDetailResponse,
  IMessageListResponse,
  MessageChannel,
  MessageKind,
} from '@scholaracle/contracts';
import { apiClient } from './client';

/** What `GET /api/me/messages` can be asked for. Every field is optional. */
export interface IMessageListParams {
  /** `nextCursor` of the page before: the next (older) page. */
  readonly cursor?: string;
  readonly limit?: number;
  /** Only messages about this child. A child the caller cannot see is answered with 404. */
  readonly studentId?: string;
  readonly channel?: MessageChannel;
  readonly kind?: MessageKind;
}

/**
 * "Messages to you": every email, text and push notification sent to the signed-in adult.
 * Their own messages only; another adult's messages about the same child are never in it.
 */
export const messagesApi = {
  /** One page of the caller's messages, newest first. */
  async list(params: IMessageListParams = {}): Promise<IMessageListResponse> {
    const query = new URLSearchParams();
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.studentId) query.set('studentId', params.studentId);
    if (params.channel) query.set('channel', params.channel);
    if (params.kind) query.set('kind', params.kind);
    const qs = query.toString();
    return apiClient.get<IMessageListResponse>(`/me/messages${qs ? `?${qs}` : ''}`);
  },

  /** One of the caller's messages in full: its text, and for an email the sanitized HTML. */
  async get(id: string): Promise<IMessageDetailResponse> {
    return apiClient.get<IMessageDetailResponse>(`/me/messages/${encodeURIComponent(id)}`);
  },
};
