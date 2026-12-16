import { internal } from "../_generated/api";
import { createDomainRouter, okData, requireUserMiddleware } from "../lib/http";

export const homeHttp = createDomainRouter();

homeHttp.get("/owner/home", requireUserMiddleware, async (c) => {
  const home = await c.env.runQuery(internal.home.ops.getOwnerHome, {
    now: Date.now(),
    ownerId: c.var.currentUser._id,
  });

  return okData(c, home);
});
