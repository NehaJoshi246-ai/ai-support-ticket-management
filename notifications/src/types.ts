/** Delivery channel identifiers. */
export type Channel = "email" | "sms" | "push";

/** Ordered priority; higher numeric value wins queue ordering. */
export enum NotificationPriority {
  LOW = 10,
  NORMAL = 50,
  HIGH = 80,
  CRITICAL = 100,
}

/** Stable categories for preference rules and compliance (e.g. marketing opt-out). */
export type NotificationCategory =
  | "transactional"
  | "security"
  | "account"
  | "marketing"
  | "system";

export type DeliveryStatus =
  | "pending"
  | "scheduled"
  | "delivering"
  | "delivered"
  | "failed"
  | "dead_letter"
  | "suppressed";

export interface NotificationPayload {
  title: string;
  body: string;
  /** Deep link or in-app route. */
  actionUrl?: string;
  /** Provider-specific metadata (template id, push image, etc.). */
  metadata?: Record<string, string>;
}

/** Immutable intent to notify a user; persisted before any side effects. */
export interface NotificationRequest {
  id: string;
  userId: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  payload: NotificationPayload;
  /** Dedupe key for at-least-once workers (e.g. `order:123:shipped`). */
  idempotencyKey: string;
  createdAt: Date;
  /** When set, worker must not deliver before this instant (UTC). */
  scheduledFor?: Date;
  /**
   * When true, HIGH+ may use channels the user muted for non-critical traffic
   * (e.g. security alert while marketing SMS is off).
   */
  forceChannels?: Channel[];
  /** Per-request TTL; after this, remaining attempts are abandoned. */
  expiresAt?: Date;
}

export interface ChannelDeliveryAttempt {
  id: string;
  notificationId: string;
  channel: Channel;
  /** Resolved endpoint for retries (email, E.164, device token). */
  destination?: string;
  attemptNumber: number;
  status: DeliveryStatus;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
  attemptedAt: Date;
  nextRetryAt?: Date;
}

export interface ChannelAdapterResult {
  success: boolean;
  providerMessageId?: string;
  /** Retryable transport or rate-limit failures. */
  retryable?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface ChannelAdapter {
  readonly channel: Channel;
  send(
    userId: string,
    destination: string,
    payload: NotificationPayload,
    context: { notificationId: string; attempt: number },
  ): Promise<ChannelAdapterResult>;
}