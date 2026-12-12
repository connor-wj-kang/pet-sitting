import type { Triggers } from "convex-helpers/server/triggers";

import { TableAggregate } from "@convex-dev/aggregate";

import type { DataModel, Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { components } from "../../_generated/api";
import { getShanghaiDateString } from "../time";

type BidsByTaskNamespace = `${Id<"tasks">}:${BidStatus}`;
type BidStatus = Doc<"bids">["status"];
type OrdersByStudentStatusNamespace = `${Id<"users">}:${OrderStatus}`;
type OrderStatus = Doc<"orders">["status"];
type OwnerTasksNamespace = `${Id<"users">}:${TaskStatus}`;
type RefundStatus = Doc<"refunds">["status"];
type TaskStatus = Doc<"tasks">["status"];

export const ordersByStatusAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: OrderStatus;
  TableName: "orders";
}>(components.aggregate, {
  name: "ordersByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
  sumValue: (doc) => doc.amountFen,
});

export const ordersRevenueAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: OrderStatus;
  TableName: "orders";
}>(components.aggregate, {
  name: "ordersRevenueByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
  sumValue: (doc) => doc.feeFen,
});

export const ordersByShanghaiDateAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: string;
  TableName: "orders";
}>(components.aggregate, {
  name: "ordersByShanghaiDate",
  namespace: (doc) => getShanghaiDateString(doc._creationTime),
  sortKey: () => null,
});

export const ordersByStudentStatusAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: OrdersByStudentStatusNamespace;
  TableName: "orders";
}>(components.aggregate, {
  name: "ordersByStudentStatus",
  namespace: (doc) => `${doc.studentId}:${doc.status}`,
  sortKey: () => null,
  sumValue: (doc) => doc.studentFen,
});

export const refundsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: RefundStatus;
  TableName: "refunds";
}>(components.aggregate, {
  name: "refundsByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
});

export const ownerTasksByStatusAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: OwnerTasksNamespace;
  TableName: "tasks";
}>(components.aggregate, {
  name: "ownerTasksByStatus",
  namespace: (doc) => `${doc.ownerId}:${doc.status}`,
  sortKey: () => null,
});

export const bidsByTaskAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: BidsByTaskNamespace;
  TableName: "bids";
}>(components.aggregate, {
  name: "bidsByTask",
  namespace: (doc) => `${doc.taskId}:${doc.status}`,
  sortKey: () => null,
});

const ordersByStatusTrigger = ordersByStatusAggregate.idempotentTrigger();
const ordersRevenueTrigger = ordersRevenueAggregate.idempotentTrigger();
const ordersByShanghaiDateTrigger =
  ordersByShanghaiDateAggregate.idempotentTrigger();
const ordersByStudentStatusTrigger =
  ordersByStudentStatusAggregate.idempotentTrigger();
const refundsTrigger = refundsAggregate.idempotentTrigger();
const ownerTasksByStatusTrigger =
  ownerTasksByStatusAggregate.idempotentTrigger();
const bidsByTaskTrigger = bidsByTaskAggregate.idempotentTrigger();

export const registerOrdersTriggers = (triggers: Triggers<DataModel>): void => {
  triggers.register("orders", async (ctx, change) => {
    const statusOrAmountChanged =
      change.operation !== "update" ||
      change.oldDoc.status !== change.newDoc.status ||
      change.oldDoc.amountFen !== change.newDoc.amountFen;

    if (statusOrAmountChanged) {
      await ordersByStatusTrigger(ctx, change);
    }

    const statusOrFeeChanged =
      change.operation !== "update" ||
      change.oldDoc.status !== change.newDoc.status ||
      change.oldDoc.feeFen !== change.newDoc.feeFen;

    if (statusOrFeeChanged) {
      await ordersRevenueTrigger(ctx, change);
    }

    if (change.operation !== "update") {
      await ordersByShanghaiDateTrigger(ctx, change);
    }

    const studentStatusOrFenChanged =
      change.operation !== "update" ||
      change.oldDoc.studentId !== change.newDoc.studentId ||
      change.oldDoc.status !== change.newDoc.status ||
      change.oldDoc.studentFen !== change.newDoc.studentFen;

    if (studentStatusOrFenChanged) {
      await ordersByStudentStatusTrigger(ctx, change);
    }
  });

  triggers.register("refunds", async (ctx, change) => {
    if (
      change.operation === "update" &&
      change.oldDoc.status === change.newDoc.status
    ) {
      return;
    }

    await refundsTrigger(ctx, change);
  });

  triggers.register("tasks", async (ctx, change) => {
    if (
      change.operation === "update" &&
      change.oldDoc.ownerId === change.newDoc.ownerId &&
      change.oldDoc.status === change.newDoc.status
    ) {
      return;
    }

    await ownerTasksByStatusTrigger(ctx, change);
  });

  triggers.register("bids", async (ctx, change) => {
    if (
      change.operation === "update" &&
      change.oldDoc.taskId === change.newDoc.taskId &&
      change.oldDoc.status === change.newDoc.status
    ) {
      return;
    }

    await bidsByTaskTrigger(ctx, change);
  });
};

export const clearOrdersAggregates = async (
  ctx: MutationCtx,
): Promise<void> => {
  await Promise.all([
    ordersByStatusAggregate.clearAll(ctx),
    ordersRevenueAggregate.clearAll(ctx),
    ordersByShanghaiDateAggregate.clearAll(ctx),
    ordersByStudentStatusAggregate.clearAll(ctx),
    refundsAggregate.clearAll(ctx),
    ownerTasksByStatusAggregate.clearAll(ctx),
    bidsByTaskAggregate.clearAll(ctx),
  ]);
};
