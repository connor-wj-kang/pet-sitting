import { defineSchema } from "convex/server";

import { adminAccountsTable } from "./adminAuth/schema";
import { adminAuditLogsTable } from "./audits/schema";
import {
  communityMediaReviewsTable,
  communityPostHugsTable,
  communityPostsTable,
  wechatTokensTable,
} from "./community/schema";
import { leadsTable } from "./leads/schema";
import { legalDocumentsTable } from "./legal/schema";
import {
  disputesTable,
  feeRulesTable,
  settlementRecordsTable,
  withdrawalRequestsTable,
} from "./marketplace/schema";
import {
  notificationDeliveriesTable,
  notificationSubscriptionsTable,
} from "./notifications/schema";
import {
  agreementAcceptancesTable,
  bidsTable,
  orderAgreementSnapshotsTable,
  orderMessagesTable,
  ordersTable,
  paymentsTable,
  refundsTable,
  reviewsTable,
  studentSlotsTable,
  tasksTable,
  taskVisitsTable,
} from "./orders/schema";
import { uploadsTable } from "./uploads/schema";
import {
  ownerAddressesTable,
  petDailyTipsTable,
  petsTable,
  userSessionsTable,
  usersTable,
} from "./users/schema";
import {
  identityVerificationsTable,
  studentVerificationsTable,
} from "./verifications/schema";

export default defineSchema({
  adminAccounts: adminAccountsTable,
  adminAuditLogs: adminAuditLogsTable,
  agreementAcceptances: agreementAcceptancesTable,
  bids: bidsTable,
  communityMediaReviews: communityMediaReviewsTable,
  communityPostHugs: communityPostHugsTable,
  communityPosts: communityPostsTable,
  disputes: disputesTable,
  feeRules: feeRulesTable,
  identityVerifications: identityVerificationsTable,
  leads: leadsTable,
  legalDocuments: legalDocumentsTable,
  notificationDeliveries: notificationDeliveriesTable,
  notificationSubscriptions: notificationSubscriptionsTable,
  orderAgreementSnapshots: orderAgreementSnapshotsTable,
  orderMessages: orderMessagesTable,
  orders: ordersTable,
  ownerAddresses: ownerAddressesTable,
  payments: paymentsTable,
  petDailyTips: petDailyTipsTable,
  pets: petsTable,
  refunds: refundsTable,
  reviews: reviewsTable,
  settlementRecords: settlementRecordsTable,
  studentSlots: studentSlotsTable,
  studentVerifications: studentVerificationsTable,
  tasks: tasksTable,
  taskVisits: taskVisitsTable,
  uploads: uploadsTable,
  users: usersTable,
  userSessions: userSessionsTable,
  wechatTokens: wechatTokensTable,
  withdrawalRequests: withdrawalRequestsTable,
});
