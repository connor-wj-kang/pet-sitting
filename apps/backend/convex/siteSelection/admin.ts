import type { WorkflowId } from "@convex-dev/workflow";

import { vWorkflowId } from "@convex-dev/workflow";
import { v } from "convex/values";
import { z } from "zod";

import { internal } from "../_generated/api";
import { createAppError } from "../lib/errors";
import { adminAction, adminMutation, adminQuery } from "../lib/functions";
import { workflow } from "../lib/workflow";
import { isAmapConfigured, sanitizeAmapErrorMessage } from "./amap";
import { BEIJING_ZONE_BY_CODE } from "./model/beijingCatalog";
import { siteSelectionDashboardValidator } from "./model/scoring";
import {
  getSiteSelectionDashboard,
  importZoneOpsCsvTx,
  updateZoneOpsOverrideTx,
} from "./model/snapshots";

type AmapSyncStatusResult =
  | {
      completedZones: number;
      status: "inProgress";
    }
  | {
      error: string;
      status: "failed";
    }
  | {
      failedZones: { reason: string; zoneCode: string }[];
      status: "completed";
      syncedAt: number;
      syncedCount: number;
    }
  | {
      status: "canceled";
    };

type SyncZonesFromAmapResult = {
  failedZones: { reason: string; zoneCode: string }[];
  queuedCount: number;
  syncedAt: number;
  syncedCount: number;
  workflowId: null | WorkflowId;
};

const MAX_SYNC_BATCH_SIZE = 10;

const failedZoneValidator = v.object({
  reason: v.string(),
  zoneCode: v.string(),
});

const syncWorkflowResultSchema = z.object({
  failedZones: z.array(
    z.object({
      reason: z.string(),
      zoneCode: z.string(),
    }),
  ),
  syncedAt: z.number(),
  syncedCount: z.number(),
});

export const getDashboard = adminQuery({
  args: {},
  handler: async (ctx) => {
    return await getSiteSelectionDashboard(ctx, isAmapConfigured());
  },
  returns: siteSelectionDashboardValidator,
});

export const updateZoneOpsOverride = adminMutation({
  args: {
    competitorAvgPriceYuan: v.nullable(v.number()),
    groundPromoEaseScore: v.nullable(v.number()),
    opsNote: v.string(),
    socialHeatScore: v.nullable(v.number()),
    zoneCode: v.string(),
  },
  handler: async (ctx, args) => {
    return await updateZoneOpsOverrideTx(ctx, {
      ...args,
      actor: ctx.admin.actor,
      now: Date.now(),
    });
  },
  returns: v.object({
    updatedAt: v.number(),
    zoneCode: v.string(),
  }),
});

export const importZoneOpsCsv = adminMutation({
  args: {
    rows: v.array(
      v.object({
        competitorAvgPriceYuan: v.nullable(v.number()),
        groundPromoEaseScore: v.nullable(v.number()),
        opsNote: v.string(),
        socialHeatScore: v.nullable(v.number()),
        zoneKey: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    return await importZoneOpsCsvTx(ctx, {
      actor: ctx.admin.actor,
      now: Date.now(),
      rows: args.rows,
    });
  },
  returns: v.object({
    skippedKeys: v.array(v.string()),
    updatedCount: v.number(),
  }),
});

export const syncZonesFromAmap = adminAction({
  args: {
    zoneCodes: v.array(v.string()),
  },
  handler: async (ctx, args): Promise<SyncZonesFromAmapResult> => {
    const uniqueCodes = Array.from(
      new Set(args.zoneCodes.map((code) => code.trim()).filter(Boolean)),
    );

    if (uniqueCodes.length === 0) {
      throw createAppError(
        "VALIDATION_ERROR",
        "请至少选择 1 个推广板块进行同步",
      );
    }

    if (uniqueCodes.length > MAX_SYNC_BATCH_SIZE) {
      throw createAppError(
        "VALIDATION_ERROR",
        `单批最多同步 ${String(MAX_SYNC_BATCH_SIZE)} 个板块，请分批调用`,
      );
    }

    if (!isAmapConfigured()) {
      throw createAppError(
        "AMAP_NOT_CONFIGURED",
        "尚未配置高德 Web 服务 API Key（AMAP_WEB_SERVICE_KEY），请先在 Convex 后端配置环境变量后再同步",
      );
    }

    const syncedAt = Date.now();
    const validCodes: string[] = [];
    const failedZones: { reason: string; zoneCode: string }[] = [];

    for (const zoneCode of uniqueCodes) {
      const catalogZone = BEIJING_ZONE_BY_CODE.get(zoneCode);

      if (!catalogZone) {
        failedZones.push({
          reason: "未知板块编码",
          zoneCode,
        });
        continue;
      }

      validCodes.push(catalogZone.code);
    }

    if (validCodes.length === 0) {
      return {
        failedZones,
        queuedCount: 0,
        syncedAt,
        syncedCount: 0,
        workflowId: null,
      };
    }

    const workflowId: WorkflowId = await workflow.start(
      ctx,
      internal.siteSelection.workflows.syncZonesFromAmapWorkflow,
      {
        actor: ctx.admin.actor,
        initialFailedZones: failedZones,
        syncedAt,
        zoneCodes: validCodes,
      },
    );

    return {
      failedZones,
      queuedCount: validCodes.length,
      syncedAt,
      syncedCount: 0,
      workflowId,
    };
  },
  returns: v.object({
    failedZones: v.array(failedZoneValidator),
    queuedCount: v.number(),
    syncedAt: v.number(),
    syncedCount: v.number(),
    workflowId: v.union(vWorkflowId, v.null()),
  }),
});

export const getAmapSyncStatus = adminQuery({
  args: {
    workflowId: vWorkflowId,
  },
  handler: async (ctx, args): Promise<AmapSyncStatusResult> => {
    const status = await workflow.status(ctx, args.workflowId);

    switch (status.type) {
      case "canceled": {
        return { status: "canceled" };
      }
      case "completed": {
        const parsed = syncWorkflowResultSchema.safeParse(status.result);

        if (!parsed.success) {
          return {
            error: "高德同步工作流返回结构异常",
            status: "failed",
          };
        }

        return {
          failedZones: parsed.data.failedZones,
          status: "completed",
          syncedAt: parsed.data.syncedAt,
          syncedCount: parsed.data.syncedCount,
        };
      }
      case "failed": {
        return {
          error: sanitizeAmapErrorMessage(status.error),
          status: "failed",
        };
      }
      case "inProgress": {
        const steps = await workflow.listSteps(ctx, args.workflowId, {
          paginationOpts: { cursor: null, numItems: 50 },
        });
        let completedZones = 0;

        for (const step of steps.page) {
          if (
            step.name.startsWith("upsert-snapshot:") &&
            step.runResult?.kind === "success"
          ) {
            completedZones += 1;
          } else if (
            step.name.startsWith("fetch-amap:") &&
            step.runResult?.kind === "failed"
          ) {
            completedZones += 1;
          }
        }

        return {
          completedZones,
          status: "inProgress",
        };
      }
    }
  },
  returns: v.union(
    v.object({
      completedZones: v.number(),
      status: v.literal("inProgress"),
    }),
    v.object({
      failedZones: v.array(failedZoneValidator),
      status: v.literal("completed"),
      syncedAt: v.number(),
      syncedCount: v.number(),
    }),
    v.object({
      error: v.string(),
      status: v.literal("failed"),
    }),
    v.object({
      status: v.literal("canceled"),
    }),
  ),
});
