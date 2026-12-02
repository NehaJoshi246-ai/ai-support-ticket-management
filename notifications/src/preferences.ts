import type { Channel, NotificationCategory, NotificationPriority } from "./types.js";

export interface ChannelPreference {
  enabled: boolean;
  /** E.164, email address, or push device token — resolved outside this module. */
  destination?: string;
  /** Categories explicitly allowed on this channel when enabled. */
  allowedCategories?: NotificationCategory[];
}

export interface UserNotificationPreferences {
  userId: string;
  timezone: string;
  channels: Record<Channel, ChannelPreference>;
  /** Local-time quiet hours; CRITICAL may bypass when policy allows. */
  quietHours?: {
    start: string; // "22:00"
    end: string; // "07:00"
  };
  marketingOptIn: boolean;
  /** When false, only transactional + security categories deliver. */
  allowPromotional: boolean;
}

export interface ResolvedRoute {
  channel: Channel;
  destination: string;
  reason: string;
  deferredUntil?: Date;
}

function isInQuietHours(prefs: UserNotificationPreferences, at: Date): boolean {
  const q = prefs.quietHours;
  if (!q) return false;

  // Simplified: compare UTC hours only in reference impl; production uses TZ DB.
  const hour = at.getUTCHours();
  const [startH] = q.start.split(":").map(Number);
  const [endH] = q.end.split(":").map(Number);
  if (startH > endH) return hour >= startH || hour < endH;
  return hour >= startH && hour < endH;
}

function categoryAllowed(
  prefs: UserNotificationPreferences,
  channel: ChannelPreference,
  category: NotificationCategory,
): boolean {
  if (category === "marketing" && !prefs.marketingOptIn) return false;
  if (!prefs.allowPromotional && category === "marketing") return false;
  if (channel.allowedCategories && !channel.allowedCategories.includes(category)) {
    return false;
  }
  return true;
}

/**
 * Expands a notification into concrete per-channel routes from user prefs and priority policy.
 */
export function resolveChannels(input: {
  prefs: UserNotificationPreferences;
  category: NotificationCategory;
  priority: NotificationPriority;
  forceChannels?: Channel[];
  now?: Date;
}): ResolvedRoute[] {
  const now = input.now ?? new Date();
  const critical = input.priority >= 80; // HIGH or CRITICAL
  const bypassQuiet = input.priority >= 100;

  const channels = (Object.keys(input.prefs.channels) as Channel[]).filter((ch) => {
    if (input.forceChannels?.includes(ch)) return true;
    const pref = input.prefs.channels[ch];
    if (!pref.enabled || !pref.destination) return false;
    if (!categoryAllowed(input.prefs, pref, input.category)) {
      return critical && input.category === "security";
    }
    return true;
  });

  return channels.map((channel) => {
    const pref = input.prefs.channels[channel];
    const deferred =
      !bypassQuiet && isInQuietHours(input.prefs, now)
        ? addMinutes(now, minutesUntilQuietEnd(input.prefs, now))
        : undefined;

    return {
      channel,
      destination: pref.destination!,
      reason: input.forceChannels?.includes(channel)
        ? "forced"
        : deferred
          ? "quiet_hours_deferred"
          : "preference_match",
      deferredUntil: deferred,
    };
  });
}

function addMinutes(d: Date, m: number): Date {
  return new Date(d.getTime() + m * 60_000);
}

function minutesUntilQuietEnd(prefs: UserNotificationPreferences, at: Date): number {
  const [, endM = 0] = (prefs.quietHours?.end ?? "07:00").split(":").map(Number);
  const endMinutes = endM + (Number(prefs.quietHours?.end.split(":")[0]) * 60);
  const nowMinutes = at.getUTCHours() * 60 + at.getUTCMinutes();
  return ((endMinutes - nowMinutes + 24 * 60) % (24 * 60)) || 60;
}