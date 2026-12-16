import { v } from "convex/values";

import { recordAuditLog } from "../lib/audit";
import { internalMutation } from "../lib/functions";
import { upsertAmapSnapshotTx } from "./model/snapshots";
import { siteSelectionPoiSampleValidator } from "./schema";

export const upsertAmapSnapshot = internalMutation({
  args: {
    now: v.number(),
    officeCount: v.number(),
    parkCount: v.number(),
    petHospitalCount: v.number(),
    petShopCount: v.number(),
    residentialCount: v.number(),
    sampleCommunities: v.array(siteSelectionPoiSampleValidator),
    sampleParks: v.array(siteSelectionPoiSampleValidator),
    samplePetHospitals: v.array(siteSelectionPoiSampleValidator),
    samplePetShops: v.array(siteSelectionPoiSampleValidator),
    subwayStationCount: v.number(),
    zoneCode: v.string(),
  },
  handler: async (ctx, args) => {
    return await upsertAmapSnapshotTx(ctx, args);
  },
  returns: v.object({
    snapshotId: v.id("siteSelectionSnapshots"),
  }),
});

export const recordAmapSyncAudit = internalMutation({
  args: {
    actor: v.string(),
    failedCount: v.number(),
    syncedCount: v.number(),
    zoneCodes: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    await recordAuditLog(ctx, {
      action: "SITE_SELECTION_SYNCED",
      actor: args.actor,
      detail: `同步高德 POI 快照：成功 ${String(args.syncedCount)} 个板块，失败 ${String(args.failedCount)} 个（${args.zoneCodes.slice(0, 6).join(", ")}）`,
      resourceId: args.zoneCodes[0] ?? "batch",
      resourceType: "siteSelectionSnapshots",
    });

    return null;
  },
  returns: v.null(),
});
