import { Triggers } from "convex-helpers/server/triggers";

import type { DataModel } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import {
  clearCommunityAggregates,
  communityPostsAggregate,
  publicCommunityPostsAggregate,
  registerCommunityTriggers,
} from "./community";
import {
  clearLeadsAggregates,
  leadsAggregate,
  registerLeadsTriggers,
} from "./leads";
import {
  clearMarketplaceAggregates,
  disputesAggregate,
  registerMarketplaceTriggers,
  reviewsByRevieweeAggregate,
  settlementsAggregate,
  settlementsBySitterStatusAggregate,
  withdrawalsAggregate,
} from "./marketplace";
import {
  bidsByTaskAggregate,
  clearOrdersAggregates,
  ordersByShanghaiDateAggregate,
  ordersByStatusAggregate,
  ordersByStudentStatusAggregate,
  ordersRevenueAggregate,
  ownerTasksByStatusAggregate,
  refundsAggregate,
  registerOrdersTriggers,
} from "./orders";
import {
  clearUsersAggregates,
  registerUsersTriggers,
  usersAggregate,
} from "./users";
import {
  clearVerificationsAggregates,
  identityVerificationsAggregate,
  registerVerificationsTriggers,
  studentVerificationsAggregate,
} from "./verifications";

export const triggers = new Triggers<DataModel>();

registerLeadsTriggers(triggers);
registerUsersTriggers(triggers);
registerVerificationsTriggers(triggers);
registerOrdersTriggers(triggers);
registerCommunityTriggers(triggers);
registerMarketplaceTriggers(triggers);

export const clearAllAggregates = async (ctx: MutationCtx): Promise<void> => {
  await Promise.all([
    clearLeadsAggregates(ctx),
    clearUsersAggregates(ctx),
    clearVerificationsAggregates(ctx),
    clearOrdersAggregates(ctx),
    clearCommunityAggregates(ctx),
    clearMarketplaceAggregates(ctx),
  ]);
};

export {
  bidsByTaskAggregate,
  communityPostsAggregate,
  disputesAggregate,
  identityVerificationsAggregate,
  leadsAggregate,
  ordersByShanghaiDateAggregate,
  ordersByStatusAggregate,
  ordersByStudentStatusAggregate,
  ordersRevenueAggregate,
  ownerTasksByStatusAggregate,
  publicCommunityPostsAggregate,
  refundsAggregate,
  reviewsByRevieweeAggregate,
  settlementsAggregate,
  settlementsBySitterStatusAggregate,
  studentVerificationsAggregate,
  usersAggregate,
  withdrawalsAggregate,
};
