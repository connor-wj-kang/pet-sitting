import type { WorkflowId } from "@convex-dev/workflow";

import { WorkflowManager } from "@convex-dev/workflow";

import type { MutationCtx } from "../_generated/server";

import { components } from "../_generated/api";

const CLEAR_WORKFLOWS_PAGE_SIZE = 100;

const DEFAULT_WORKFLOW_RETRY = {
  base: 2,
  initialBackoffMs: 1000,
  maxAttempts: 3,
} as const;

export const workflow = new WorkflowManager(components.workflow, {
  workpoolOptions: {
    defaultRetryBehavior: DEFAULT_WORKFLOW_RETRY,
    maxParallelism: 5,
    retryActionsByDefault: false,
  },
});

/**
 * Cancels all in-progress workflows and removes all workflow records/steps
 * from the workflow component. Intended for `testingFunctions.clearAll`.
 */
export const clearAllWorkflows = async (
  ctx: Pick<MutationCtx, "runMutation" | "runQuery">,
  pageSize = CLEAR_WORKFLOWS_PAGE_SIZE,
): Promise<void> => {
  let cursor: null | string = null;
  let isDone = false;
  const workflowIds: WorkflowId[] = [];

  while (!isDone) {
    const page = await workflow.list(ctx, {
      order: "asc",
      paginationOpts: {
        cursor,
        numItems: pageSize,
      },
    });

    for (const item of page.page) {
      workflowIds.push(item.workflowId);
    }

    cursor = page.continueCursor;
    isDone = page.isDone;
  }

  for (const workflowId of workflowIds) {
    const status = await workflow.status(ctx, workflowId);

    if (status.type === "inProgress") {
      await workflow.cancel(ctx, workflowId);
    }

    await workflow.cleanup(ctx, workflowId);
  }
};
