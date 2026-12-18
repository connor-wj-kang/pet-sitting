import { v } from "convex/values";

import { recordAuditLog } from "../lib/audit";
import { internalMutation } from "../lib/functions";
import {
  placeIngestInputValidator,
  upsertPlacesBatchTx,
  upsertPlacesResultValidator,
} from "./model";

export const upsertPlacesBatch = internalMutation({
  args: {
    actor: v.string(),
    auditAction: v.union(
      v.literal("PET_PLACES_AMAP_SYNCED"),
      v.literal("PET_PLACES_OPEN_DATA_IMPORTED"),
    ),
    auditDetail: v.string(),
    now: v.number(),
    places: v.array(placeIngestInputValidator),
  },
  handler: async (ctx, args) => {
    const result = await upsertPlacesBatchTx(ctx, {
      now: args.now,
      places: args.places,
    });

    await recordAuditLog(ctx, {
      action: args.auditAction,
      actor: args.actor,
      detail: `${args.auditDetail}（新增 ${String(result.created)} / 更新 ${String(result.updated)} / 跳过 ${String(result.skipped)}）`,
      resourceId: "pet_places_batch",
      resourceType: "pet_place",
    });

    return result;
  },
  returns: upsertPlacesResultValidator,
});
