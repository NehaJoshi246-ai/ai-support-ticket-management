import type { OrchestratorStore } from "../orchestrator.js";
import type { ChannelDeliveryAttempt, NotificationRequest } from "../types.js";

export class InMemoryStore implements OrchestratorStore {
  notifications = new Map<string, NotificationRequest>();
  attempts: ChannelDeliveryAttempt[] = [];

  async saveNotification(req: NotificationRequest): Promise<void> {
    this.notifications.set(req.id, req);
  }

  getNotification(id: string): NotificationRequest | undefined {
    return this.notifications.get(id);
  }

  async saveAttempt(attempt: ChannelDeliveryAttempt): Promise<void> {
    this.attempts.push(attempt);
  }

  async getPendingRetries(before: Date): Promise<ChannelDeliveryAttempt[]> {
    const latest = new Map<string, ChannelDeliveryAttempt>();
    for (const a of this.attempts) {
      if (a.status !== "scheduled" || !a.nextRetryAt || a.nextRetryAt > before) continue;
      const key = `${a.notificationId}:${a.channel}`;
      const existing = latest.get(key);
      if (!existing || a.attemptNumber > existing.attemptNumber) {
        latest.set(key, a);
      }
    }
    return [...latest.values()];
  }
}