import { internal } from "../_generated/api";
import {
  createDomainRouter,
  getCurrentUser,
  okData,
  requireUserMiddleware,
} from "../lib/http";

export const homeHttp = createDomainRouter();

homeHttp.get("/owner/home", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const home = await c.env.runQuery(internal.home.ops.getOwnerHome, {
    now: Date.now(),
    ownerId: user._id,
  });

  return okData(c, home);
});
