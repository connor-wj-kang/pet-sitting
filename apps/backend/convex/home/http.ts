import { internal } from "../_generated/api";
import { createDomainRouter, okData, requireUserMiddleware } from "../lib/http";

const HOME_TIME_BUCKET_MS = 60_000;

const getBucketedNowMs = (): number =>
  Math.floor(Date.now() / HOME_TIME_BUCKET_MS) * HOME_TIME_BUCKET_MS;

export const homeHttp = createDomainRouter();

homeHttp.get("/owner/home", requireUserMiddleware, async (c) => {
  const home = await c.env.runQuery(internal.home.ops.getOwnerHome, {
    now: getBucketedNowMs(),
    ownerId: c.var.currentUser._id,
  });

  return okData(c, home);
});
