import { defineSchema } from "convex/server";

import { adminAccountsTable } from "./adminAuth/schema";
import { adminAuditLogsTable } from "./audits/schema";
import {
  communityMediaReviewsTable,
  communityPostHugsTable,
  communityPostsTable,
} from "./community/schema";
import { petDailyTipsTable } from "./dailyTips/schema";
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
  reviewsTable,
  studentSlotsTable,
  tasksTable,
  taskVisitsTable,
} from "./orders/schema";
import { paymentsTable, refundsTable } from "./payments/schema";
import { petPlacesTable } from "./petPlaces/schema";
import { siteSelectionSnapshotsTable } from "./siteSelection/schema";
import {
  sitterClientIntakeInvitesTable,
  sitterClientsTable,
  sitterOfflineInvoicesTable,
  sitterServiceRatesTable,
  sitterTripsTable,
  sitterVisitsTable,
} from "./sitterSchedule/schema";
import { standaloneVisitReportsTable } from "./sitterTools/schema";
import { uploadsTable } from "./uploads/schema";
import {
  ownerAddressesTable,
  petsTable,
  userSessionsTable,
  usersTable,
} from "./users/schema";
import {
  identityVerificationsTable,
  studentVerificationsTable,
} from "./verifications/schema";
import { wechatTokensTable } from "./wechat/schema";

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
  petPlaces: petPlacesTable,
  pets: petsTable,
  refunds: refundsTable,
  reviews: reviewsTable,
  settlementRecords: settlementRecordsTable,
  siteSelectionSnapshots: siteSelectionSnapshotsTable,
  sitterClientIntakeInvites: sitterClientIntakeInvitesTable,
  sitterClients: sitterClientsTable,
  sitterOfflineInvoices: sitterOfflineInvoicesTable,
  sitterServiceRates: sitterServiceRatesTable,
  sitterTrips: sitterTripsTable,
  sitterVisits: sitterVisitsTable,
  standaloneVisitReports: standaloneVisitReportsTable,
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
