import type { NotificationPriority } from "./types.js";

export interface RetryPolicy {
  maxAttempts: number;
  /** Base delay before attempt 2 (ms). */
  initialDelayMs: number;
  maxDelayMs: number;
  /** Multiplier applied per failed attempt (exponential backoff). */
  backoffFactor: number;
  jitterRatio: number;
}

const POLICIES: Record<string, RetryPolicy> = {
  default: {
    maxAttempts: 5,
    initialDelayMs: 30_000,
    maxDelayMs: 15 * 60_000,
    backoffFactor: 2,
    jitterRatio: 0.2,
  },
  critical: {
    maxAttempts: 8,
    initialDelayMs: 5_000,
    maxDelayMs: 2 * 60_000,
    backoffFactor: 1.8,
    jitterRatio: 0.15,
  },
};

export function policyForPriority(priority: NotificationPriority): RetryPolicy {
  return priority >= 100 ? POLICIES.critical : POLICIES.default;
}

export function nextRetryAt(
  policy: RetryPolicy,
  attemptNumber: number,
  from: Date = new Date(),
): Date | undefined {
  if (attemptNumber >= policy.maxAttempts) return undefined;

  const exp = policy.initialDelayMs * Math.pow(policy.backoffFactor, attemptNumber - 1);
  const capped = Math.min(exp, policy.maxDelayMs);
  const jitter = capped * policy.jitterRatio * (Math.random() * 2 - 1);
  return new Date(from.getTime() + Math.max(0, capped + jitter));
}