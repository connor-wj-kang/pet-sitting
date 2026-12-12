import { internalQuery } from "../_generated/server";
import { getUserAgreementData, userAgreementViewValidator } from "./model";

export const getUserAgreement = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await getUserAgreementData(ctx);
  },
  returns: userAgreementViewValidator,
});
