# Multi-Channel Notification System

## Goals

- Deliver **Email**, **SMS**, and **Push** through a single API with consistent semantics.
- Honor **user preferences** (per-channel, per-category, quiet hours, marketing consent).
- Provide **retries** with backoff for transient failures and a **dead-letter** path.
- Support **priority alerts** (HIGH / CRITICAL) with queueing, deferral rules, and escalation.

## Logical architecture

```mermaid
flowchart TB
  subgraph ingress [Ingress]
    API[Notification API]
    Events[Domain Events]
  end

  subgraph core [Core Service]
    Outbox[(Outbox / Event Log)]
    Orch[Orchestrator]
    Prefs[Preference Resolver]
    Router[Channel Router]
    Retry[Retry Scheduler]
  end

  subgraph queues [Queues by Priority]
    Qcrit[Critical]
    Qhigh[High]
    Qnorm[Normal]
  end

  subgraph workers [Delivery Workers]
    W1[Worker Pool]
  end

  subgraph providers [Channel Adapters]
    Email[Email Provider]
    SMS[SMS Provider]
    Push[Push Provider]
  end

  API --> Outbox
  Events --> Outbox
  Outbox --> Orch
  Orch --> Prefs
  Prefs --> Router
  Router --> Qcrit
  Router --> Qhigh
  Router --> Qnorm
  Qcrit --> W1
  Qhigh --> W1
  Qnorm --> W1
  W1 --> Email
  W1 --> SMS
  W1 --> Push
  W1 --> Retry
  Retry --> Qcrit
  Retry --> Qhigh
  Retry --> Qnorm
```

## Write path (happy path)

1. **Accept** `POST /notifications` with `idempotencyKey`; return `202` with `notificationId`.
2. **Persist** row in `notifications` + outbox event in one transaction (never call providers inside the HTTP transaction).
3. **Enqueue** to priority queue: `CRITICAL` > `HIGH` > `NORMAL` > `LOW` (FIFO within band).
4. **Worker** loads notification + user preferences snapshot (versioned) to avoid mid-flight preference races.
5. **Resolve channels** via preference engine (see rules below).
6. **Dispatch in parallel** per channel; one delivery attempt row per channel per attempt.
7. On **retryable failure**, schedule `next_retry_at` with exponential backoff + jitter.
8. On **exhausted retries**, move to dead-letter; emit metric + optional ops webhook.

## Preference resolution rules

| Rule | Behavior |
|------|----------|
| Channel disabled or no destination | Skip channel |
| Category not allowed on channel | Skip unless HIGH+ **security** |
| Marketing | Requires `marketingOptIn` |
| Quiet hours | Defer to `quietHours.end` unless CRITICAL |
| `forceChannels` on request | Deliver on listed channels if destination exists |

Preference documents should be **versioned**; store `preferencesVersion` on each delivery attempt for audit.

## Priority and escalation

| Priority | Queue | Quiet hours | Retry policy | Escalation |
|----------|-------|-------------|--------------|------------|
| LOW | Normal | Full defer | 5 attempts, 30s base | None |
| NORMAL | Normal | Defer | 5 attempts | None |
| HIGH | High | Defer | 5 attempts | Optional `forceChannels` |
| CRITICAL | Critical | Bypass | 8 attempts, 5s base | If all channels fail, retry all destinations |

**CRITICAL** notifications should also trigger a **pager / on-call** integration (out of band) when business rules require human acknowledgment.

## Retry policy

- Exponential backoff: `delay = min(maxDelay, initial * factor^(attempt-1))` ± jitter.
- Only **retryable** errors: timeouts, 429, 5xx from provider.
- Non-retryable: invalid address, template rejection, compliance block → fail fast, no retry.
- **Idempotency**: providers receive deterministic idempotency keys `{notificationId}:{channel}:{attempt}`.

## Data model (relational sketch)

```sql
-- notifications: intent
CREATE TABLE notifications (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL,
  category TEXT NOT NULL,
  priority INT NOT NULL,
  payload JSONB NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  scheduled_for TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);

-- delivery_attempts: per-channel audit trail
CREATE TABLE delivery_attempts (
  id UUID PRIMARY KEY,
  notification_id UUID REFERENCES notifications(id),
  channel TEXT NOT NULL,
  attempt_number INT NOT NULL,
  status TEXT NOT NULL,
  provider_message_id TEXT,
  error_code TEXT,
  next_retry_at TIMESTAMPTZ,
  attempted_at TIMESTAMPTZ NOT NULL,
  UNIQUE (notification_id, channel, attempt_number)
);

-- user_preferences: materialized view or document store
```

## Operational concerns

- **Rate limits**: token bucket per provider and per user for SMS cost control.
- **Observability**: traces spanning orchestrator → adapter; metrics on delivery latency, retry rate, DLQ depth.
- **Compliance**: unsubscribe links (email), STOP handling (SMS), push permission revocation.
- **Security**: PII in destinations encrypted at rest; templates sanitized; no secrets in payload logs.

## Reference code

TypeScript reference implementation lives under `src/`:

- `types.ts` — domain types
- `preferences.ts` — channel resolution
- `retry.ts` — backoff policies
- `orchestrator.ts` — dispatch and escalation
- `channels/stub-adapters.ts` — adapter interface examples

Run: `npm install && npm run demo`