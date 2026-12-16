import type { Doc, Id } from "../../_generated/dataModel";

import { getShanghaiDateString } from "../time";
import { defineTrackedAggregate } from "./helpers";

type BidsByTaskNamespace = `${Id<"tasks">}:${BidStatus}`;
type BidStatus = Doc<"bids">["status"];
type OrdersByOwnerStatusNamespace = `${Id<"users">}:${OrderStatus}`;
type OrdersByStudentStatusNamespace = `${Id<"users">}:${OrderStatus}`;
type OrderStatus = Doc<"orders">["status"];
type OwnerTasksNamespace = `${Id<"users">}:${TaskStatus}`;
type RefundStatus = Doc<"refunds">["status"];
type TaskStatus = Doc<"tasks">["status"];

export const ordersByStatusAggregate = defineTrackedAggregate<
  "orders",
  OrderStatus
>({
  name: "ordersByStatus",
  namespace: (doc) => doc.status,
  sumValue: (doc) => doc.amountFen,
  table: "orders",
});

export const ordersRevenueAggregate = defineTrackedAggregate<
  "orders",
  OrderStatus
>({
  name: "ordersRevenueByStatus",
  namespace: (doc) => doc.status,
  sumValue: (doc) => doc.feeFen,
  table: "orders",
});

export const ordersByShanghaiDateAggregate = defineTrackedAggregate<
  "orders",
  string
>({
  immutableNamespace: true,
  name: "ordersByShanghaiDate",
  namespace: (doc) => getShanghaiDateString(doc._creationTime),
  table: "orders",
});

export const ordersByOwnerStatusAggregate = defineTrackedAggregate<
  "orders",
  OrdersByOwnerStatusNamespace
>({
  name: "ordersByOwnerStatus",
  namespace: (doc) => `${doc.ownerId}:${doc.status}`,
  table: "orders",
});

export const ordersByStudentStatusAggregate = defineTrackedAggregate<
  "orders",
  OrdersByStudentStatusNamespace
>({
  name: "ordersByStudentStatus",
  namespace: (doc) => `${doc.studentId}:${doc.status}`,
  sumValue: (doc) => doc.studentFen,
  table: "orders",
});

export const refundsAggregate = defineTrackedAggregate<"refunds", RefundStatus>(
  {
    name: "refundsByStatus",
    namespace: (doc) => doc.status,
    table: "refunds",
  },
);

export const ownerTasksByStatusAggregate = defineTrackedAggregate<
  "tasks",
  OwnerTasksNamespace
>({
  name: "ownerTasksByStatus",
  namespace: (doc) => `${doc.ownerId}:${doc.status}`,
  table: "tasks",
});

export const bidsByTaskAggregate = defineTrackedAggregate<
  "bids",
  BidsByTaskNamespace
>({
  name: "bidsByTask",
  namespace: (doc) => `${doc.taskId}:${doc.status}`,
  table: "bids",
});
