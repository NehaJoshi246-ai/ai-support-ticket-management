import { resolveChannels } from "./preferences.js";
import type { UserNotificationPreferences } from "./preferences.js";
import { nextRetryAt, policyForPriority } from "./retry.js";
import type {
  Channel,
  ChannelAdapter,
  ChannelDeliveryAttempt,
  NotificationRequest,
} from "./types.js";
import { NotificationPriority } from "./types.js";

export interface OrchestratorStore {
  saveNotification(req: NotificationRequest): Promise<void>;
  saveAttempt(attempt: ChannelDeliveryAttempt): Promise<void>;
  getPendingRetries(before: Date): Promise<ChannelDeliveryAttempt[]>;
}

export interface DispatchResult {
  notificationId: string;
  attempts: ChannelDeliveryAttempt[];
  escalated?: boolean;
}

/**
 * Core pipeline: persist → resolve routes → dispatch (parallel per channel) → record attempts / schedule retries.
 */
export class NotificationOrchestrator {
  constructor(
    private readonly adapters: Map<Channel, ChannelAdapter>,
    private readonly store: OrchestratorStore,
  ) {}

  async dispatch(
    request: NotificationRequest,
    prefs: UserNotificationPreferences,
    now = new Date(),
  ): Promise<DispatchResult> {
    if (request.expiresAt && now > request.expiresAt) {
      return { notificationId: request.id, attempts: [] };
    }

    await this.store.saveNotification(request);

    const routes = resolveChannels({
      prefs,
      category: request.category,
      priority: request.priority,
      forceChannels: request.forceChannels,
      now,
    });

    const policy = policyForPriority(request.priority);
    const attempts: ChannelDeliveryAttempt[] = [];

    await Promise.all(
      routes.map(async (route) => {
        if (route.deferredUntil && route.deferredUntil > now) {
          attempts.push(this.deferredAttempt(request, route.channel, route.deferredUntil));
          return;
        }

        const attempt = await this.deliverOnce(request, route.channel, route.destination, 1, policy);
        attempts.push(attempt);
      }),
    );

    let escalated = false;
    if (
      request.priority === NotificationPriority.CRITICAL &&
      attempts.every((a) => a.status === "failed" || a.status === "scheduled")
    ) {
      escalated = await this.escalateCritical(request, prefs, policy, attempts);
    }

    for (const a of attempts) await this.store.saveAttempt(a);
    return { notificationId: request.id, attempts, escalated };
  }

  async processRetries(now = new Date()): Promise<DispatchResult[]> {
    const pending = await this.store.getPendingRetries(now);
    const byKey = new Map<string, ChannelDeliveryAttempt[]>();
    for (const p of pending) {
      const list = byKey.get(p.notificationId) ?? [];
      list.push(p);
      byKey.set(p.notificationId, list);
    }

    const mem = this.store as OrchestratorStore & {
      getNotification?(id: string): NotificationRequest | undefined;
    };

    const results: DispatchResult[] = [];
    for (const [, group] of byKey) {
      const sample = group[0];
      const request = mem.getNotification?.(sample.notificationId);
      if (!request) continue;

      const policy = policyForPriority(request.priority);
      const attempts: ChannelDeliveryAttempt[] = [];

      for (const prev of group) {
        const nextAttemptNum = prev.attemptNumber + 1;
        const destination =
          prev.destination ??
          (() => {
            throw new Error(`Missing destination on attempt ${prev.id}`);
          })();
        const attempt = await this.deliverOnce(
          request,
          prev.channel,
          destination,
          nextAttemptNum,
          policy,
        );
        attempts.push(attempt);
        await this.store.saveAttempt(attempt);
      }
      results.push({ notificationId: sample.notificationId, attempts });
    }
    return results;
  }

  private async deliverOnce(
    request: NotificationRequest,
    channel: Channel,
    destination: string,
    attemptNumber: number,
    policy: ReturnType<typeof policyForPriority>,
  ): Promise<ChannelDeliveryAttempt> {
    const adapter = this.adapters.get(channel);
    if (!adapter) {
      return this.failedAttempt(request, channel, attemptNumber, "NO_ADAPTER", "Channel not configured");
    }
    return this.deliverWithAdapter(
      adapter,
      request,
      destination,
      attemptNumber,
      policy,
    );
  }

  private async deliverWithAdapter(
    adapter: ChannelAdapter,
    request: NotificationRequest,
    destination: string,
    attemptNumber: number,
    policy: ReturnType<typeof policyForPriority>,
  ): Promise<ChannelDeliveryAttempt> {
    const notificationId = request.id;
    const result = await adapter.send(request.userId, destination, request.payload, {
      notificationId,
      attempt: attemptNumber,
    });

    const base: ChannelDeliveryAttempt = {
      id: `${notificationId}:${adapter.channel}:${attemptNumber}`,
      notificationId,
      channel: adapter.channel,
      destination,
      attemptNumber,
      status: result.success ? "delivered" : "failed",
      providerMessageId: result.providerMessageId,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      attemptedAt: new Date(),
    };

    if (!result.success && result.retryable) {
      const next = nextRetryAt(policy, attemptNumber);
      if (next) {
        return { ...base, status: "scheduled", nextRetryAt: next };
      }
      return { ...base, status: "dead_letter" };
    }

    return base;
  }

  private failedAttempt(
    request: NotificationRequest,
    channel: Channel,
    attemptNumber: number,
    code: string,
    message: string,
  ): ChannelDeliveryAttempt {
    return {
      id: `${request.id}:${channel}:${attemptNumber}`,
      notificationId: request.id,
      channel,
      attemptNumber,
      status: "failed",
      errorCode: code,
      errorMessage: message,
      attemptedAt: new Date(),
    };
  }

  private deferredAttempt(
    request: NotificationRequest,
    channel: Channel,
    when: Date,
  ): ChannelDeliveryAttempt {
    return {
      id: `${request.id}:${channel}:0`,
      notificationId: request.id,
      channel,
      attemptNumber: 0,
      status: "scheduled",
      attemptedAt: new Date(),
      nextRetryAt: when,
    };
  }

  /** CRITICAL: fan out to every channel with a destination, ignoring mute (except missing destination). */
  private async escalateCritical(
    request: NotificationRequest,
    prefs: UserNotificationPreferences,
    policy: ReturnType<typeof policyForPriority>,
    prior: ChannelDeliveryAttempt[],
  ): Promise<boolean> {
    const tried = new Set(prior.map((p) => p.channel));
    const channels = (["email", "sms", "push"] as Channel[]).filter((ch) => {
      const dest = prefs.channels[ch].destination;
      return dest && !tried.has(ch);
    });

    for (const ch of channels) {
      const dest = prefs.channels[ch].destination!;
      const attempt = await this.deliverOnce(request, ch, dest, 1, policy);
      prior.push(attempt);
    }
    return channels.length > 0;
  }
}