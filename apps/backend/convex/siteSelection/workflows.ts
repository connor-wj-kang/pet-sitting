import { v } from "convex/values";

import { internal } from "../_generated/api";
import { workflow } from "../lib/workflow";
import { sanitizeAmapErrorMessage } from "./amap";

const AMAP_ZONE_SYNC_RETRY = {
  base: 2,
  initialBackoffMs: 1000,
  maxAttempts: 3,
} as const;

const failedZoneValidator = v.object({
  reason: v.string(),
  zoneCode: v.string(),
});

export const syncZonesFromAmapWorkflow = workflow.define({
  args: {
    actor: v.string(),
    initialFailedZones: v.array(failedZoneValidator),
    syncedAt: v.number(),
    zoneCodes: v.array(v.string()),
  },
  handler: async (
    step,
    args,
  ): Promise<{
    failedZones: { reason: string; zoneCode: string }[];
    syncedAt: number;
    syncedCount: number;
  }> => {
    const failedZones: { reason: string; zoneCode: string }[] = [
      ...args.initialFailedZones,
    ];
    const succeededCodes: string[] = [];

    for (const zoneCode of args.zoneCodes) {
      try {
        const poiSummary = await step.runAction(
          internal.siteSelection.ops.fetchSingleZoneAmapPoi,
          { zoneCode },
          {
            name: `fetch-amap:${zoneCode}`,
            retry: AMAP_ZONE_SYNC_RETRY,
          },
        );

        await step.runMutation(
          internal.siteSelection.ops.upsertAmapSnapshot,
          {
            now: args.syncedAt,
            officeCount: poiSummary.officeCount,
            parkCount: poiSummary.parkCount,
            petHospitalCount: poiSummary.petHospitalCount,
            petShopCount: poiSummary.petShopCount,
            residentialCount: poiSummary.residentialCount,
            sampleCommunities: poiSummary.sampleCommunities,
            sampleParks: poiSummary.sampleParks,
            samplePetHospitals: poiSummary.samplePetHospitals,
            samplePetShops: poiSummary.samplePetShops,
            subwayStationCount: poiSummary.subwayStationCount,
            zoneCode,
          },
          {
            name: `upsert-snapshot:${zoneCode}`,
          },
        );
        succeededCodes.push(zoneCode);
      } catch (error) {
        failedZones.push({
          reason: sanitizeAmapErrorMessage(error),
          zoneCode,
        });
      }
    }

    if (succeededCodes.length > 0) {
      await step.runMutation(
        internal.siteSelection.ops.recordAmapSyncAudit,
        {
          actor: args.actor,
          failedCount: failedZones.length,
          syncedCount: succeededCodes.length,
          zoneCodes: succeededCodes,
        },
        {
          name: "record-amap-sync-audit",
        },
      );
    }

    return {
      failedZones,
      syncedAt: args.syncedAt,
      syncedCount: succeededCodes.length,
    };
  },
  returns: v.object({
    failedZones: v.array(failedZoneValidator),
    syncedAt: v.number(),
    syncedCount: v.number(),
  }),
});
