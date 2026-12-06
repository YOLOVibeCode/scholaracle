import { NotificationChannel } from '../enums/NotificationChannel';

export interface DeliveryResult {
  readonly success: boolean;
  readonly channel: NotificationChannel;
  readonly messageId?: string;
  readonly error?: string;
  readonly deliveredAt?: Date;
  /**
   * The send already has its row in the recipient's message history: the delivery wrote it
   * (texts: the text gate writes one for every text it sent or refused). A caller that keeps
   * the history writes a row only when this is not set, so nothing is kept twice.
   */
  readonly recorded?: boolean;
}
