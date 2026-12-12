import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import {
  agreementDefinitionValidator,
  getCurrentAgreement as getCurrentAgreementDefinition,
  getUserAgreementData,
  userAgreementViewValidator,
} from "./model";

export const getUserAgreement = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await getUserAgreementData(ctx);
  },
  returns: userAgreementViewValidator,
});

export const getCurrentAgreement = internalQuery({
  args: {
    role: v.string(),
  },
  handler: async (_ctx, args) => {
    return await getCurrentAgreementDefinition(args.role);
  },
  returns: v.union(agreementDefinitionValidator, v.null()),
});
