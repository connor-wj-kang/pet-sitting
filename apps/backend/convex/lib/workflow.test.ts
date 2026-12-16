import type { WorkflowId } from "@convex-dev/workflow";

import { WorkflowManager } from "@convex-dev/workflow";
import { afterEach, describe, expect, test, vi } from "vitest";

import { api, components } from "../_generated/api";
import { createTestConvex } from "../test.setup";
import { clearAllWorkflows, workflow } from "./workflow";

describe("lib/workflow", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("exports configured WorkflowManager and handles empty clearAllWorkflows", async () => {
    const t = createTestConvex();

    expect(workflow).toBeInstanceOf(WorkflowManager);
    expect(workflow.options?.workpoolOptions).toEqual({
      defaultRetryBehavior: {
        base: 2,
        initialBackoffMs: 1000,
        maxAttempts: 3,
      },
      maxParallelism: 5,
      retryActionsByDefault: false,
    });

    await t.run(async (ctx) => {
      await clearAllWorkflows(ctx);
      const listed = await workflow.list(ctx);

      expect(listed.page).toEqual([]);
      expect(listed.isDone).toBe(true);
    });
  });

  test("cancels in-progress workflows and cleans up completed workflows across pages", async () => {
    const t = createTestConvex();

    await t.run(async (ctx) => {
      const runningId = await ctx.runMutation(
        components.workflow.workflow.create,
        {
          createOnly: true,
          workflowArgs: { label: "running" },
          workflowHandle: "function://test/running",
          workflowName: "test:running",
        },
      );

      const completedId = await ctx.runMutation(
        components.workflow.workflow.create,
        {
          createOnly: true,
          workflowArgs: { label: "completed" },
          workflowHandle: "function://test/completed",
          workflowName: "test:completed",
        },
      );

      await ctx.runMutation(components.workflow.workflow.complete, {
        generationNumber: 0,
        runResult: {
          kind: "success",
          returnValue: "done",
        },
        workflowId: completedId,
      });

      const listedBefore = await workflow.list(ctx);

      expect(listedBefore.page).toHaveLength(2);

      const runningStatus = await workflow.status(ctx, runningId as WorkflowId);
      const completedStatus = await workflow.status(
        ctx,
        completedId as WorkflowId,
      );

      expect(runningStatus.type).toBe("inProgress");
      expect(completedStatus).toEqual({
        result: "done",
        type: "completed",
      });

      await clearAllWorkflows(ctx, 1);

      const listedAfter = await workflow.list(ctx);

      expect(listedAfter.page).toEqual([]);
      expect(listedAfter.isDone).toBe(true);
    });
  });

  test("testingFunctions.clearAll cancels and removes workflow component records", async () => {
    vi.stubEnv("IS_TEST", "true");
    const t = createTestConvex();

    await t.run(async (ctx) => {
      await ctx.runMutation(components.workflow.workflow.create, {
        createOnly: true,
        workflowArgs: { label: "e2e-reset" },
        workflowHandle: "function://test/reset",
        workflowName: "test:reset",
      });
    });

    await t.mutation(api.testingFunctions.clearAll, {});

    await t.run(async (ctx) => {
      const listed = await workflow.list(ctx);

      expect(listed.page).toEqual([]);
      expect(listed.isDone).toBe(true);
    });
  });
});
