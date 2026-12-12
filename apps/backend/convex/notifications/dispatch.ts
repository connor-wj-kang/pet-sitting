import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { NotificationTemplateKey, SubscribeMessagePayload } from "./model";

import { enqueueNotificationDelivery } from "../lib/workpool";
import { claimAndQueueNotificationTx } from "./model";

export const dispatchSubscribeNotification = async (
  ctx: MutationCtx,
  params: {
    eventType: string;
    now: number;
    page: string;
    payload: SubscribeMessagePayload;
    templateKey: NotificationTemplateKey;
    userId: Id<"users">;
  },
): Promise<Id<"notificationDeliveries"> | null> => {
  const deliveryId = await claimAndQueueNotificationTx(ctx, params);

  if (deliveryId !== null) {
    await enqueueNotificationDelivery(ctx, deliveryId);
  }

  return deliveryId;
};
