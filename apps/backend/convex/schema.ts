import { defineSchema } from "convex/server";

import { adminAccountsTable } from "./adminAuth/schema";
import { adminAuditLogsTable } from "./audits/schema";
import { communityPostsTable } from "./community/schema";
import { leadsTable } from "./leads/schema";
import {
  disputesTable,
  feeRulesTable,
  settlementRecordsTable,
  withdrawalRequestsTable,
} from "./marketplace/schema";
import {
  ordersTable,
  paymentsTable,
  refundsTable,
  studentSlotsTable,
  tasksTable,
} from "./orders/schema";
import { petsTable, userSessionsTable, usersTable } from "./users/schema";
import {
  identityVerificationsTable,
  studentVerificationsTable,
} from "./verifications/schema";

export default defineSchema({
  adminAccounts: adminAccountsTable,
  adminAuditLogs: adminAuditLogsTable,
  communityPosts: communityPostsTable,
  disputes: disputesTable,
  feeRules: feeRulesTable,
  identityVerifications: identityVerificationsTable,
  leads: leadsTable,
  orders: ordersTable,
  payments: paymentsTable,
  pets: petsTable,
  refunds: refundsTable,
  settlementRecords: settlementRecordsTable,
  studentSlots: studentSlotsTable,
  studentVerifications: studentVerificationsTable,
  tasks: tasksTable,
  users: usersTable,
  userSessions: userSessionsTable,
  withdrawalRequests: withdrawalRequestsTable,
});
