import { emailAdapter, pushAdapter, smsAdapter } from "./channels/stub-adapters.js";
import { NotificationOrchestrator } from "./orchestrator.js";
import type { UserNotificationPreferences } from "./preferences.js";
import { InMemoryStore } from "./store/memory-store.js";
import type { Channel } from "./types.js";
import { NotificationPriority } from "./types.js";

const store = new InMemoryStore();
const orchestrator = new NotificationOrchestrator(
  new Map([
    ["email", emailAdapter],
    ["sms", smsAdapter],
    ["push", pushAdapter],
  ]),
  store,
);

const prefs: UserNotificationPreferences = {
  userId: "user-1",
  timezone: "Asia/Kolkata",
  marketingOptIn: false,
  allowPromotional: true,
  quietHours: { start: "22:00", end: "07:00" },
  channels: {
    email: { enabled: true, destination: "user@example.com" },
    sms: { enabled: true, destination: "+919000000000", allowedCategories: ["security", "transactional"] },
    push: { enabled: true, destination: "device-token-abc" },
  },
};

const result = await orchestrator.dispatch(
  {
    id: "ntf-1",
    userId: "user-1",
    category: "security",
    priority: NotificationPriority.CRITICAL,
    idempotencyKey: "login:new-device:2026-12-02",
    createdAt: new Date(),
    payload: {
      title: "New sign-in detected",
      body: "Your account was accessed from a new device.",
      actionUrl: "https://app.example.com/security/sessions",
    },
    forceChannels: ["sms"] as Channel[],
  },
  prefs,
);

console.log(JSON.stringify(result, null, 2));