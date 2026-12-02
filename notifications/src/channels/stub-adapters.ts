import type { ChannelAdapter, ChannelAdapterResult, NotificationPayload } from "../types.js";

function stub(channel: "email" | "sms" | "push", failRate = 0): ChannelAdapter {
  return {
    channel,
    async send(_userId, destination, payload, ctx): Promise<ChannelAdapterResult> {
      if (Math.random() < failRate) {
        return {
          success: false,
          retryable: true,
          errorCode: "PROVIDER_TIMEOUT",
          errorMessage: `${channel} simulated timeout`,
        };
      }
      return {
        success: true,
        providerMessageId: `${channel}-${ctx.notificationId}-${ctx.attempt}`,
      };
    },
  };
}

export const emailAdapter = stub("email", 0.1);
export const smsAdapter = stub("sms", 0.15);
export const pushAdapter = stub("push", 0.05);