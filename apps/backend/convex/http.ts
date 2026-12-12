import { HttpRouterWithHono } from "convex-helpers/server/hono";

import { api } from "./_generated/api";
import { communityHttp } from "./community/http";
import { homeHttp } from "./home/http";
import { legalHttp } from "./legal/http";
import { createApiRouter, createDomainRouter } from "./lib/http";
import { marketplaceHttp } from "./marketplace/http";
import { notificationsHttp } from "./notifications/http";
import { ordersHttp } from "./orders/http";
import { paymentsHttp } from "./payments/http";
import { uploadsHttp } from "./uploads/http";
import { usersHttp } from "./users/http";
import { verificationsHttp } from "./verifications/http";

const healthHttp = createDomainRouter();

healthHttp.get("/", async (c) => {
  const result = await c.env.runQuery(api.health.check, {});

  return c.json(result, 200);
});

const healthzHttp = createDomainRouter();

healthzHttp.get("/", async (c) => {
  const result = await c.env.runQuery(api.health.check, {});

  return c.json({ status: result.status, time: new Date().toISOString() }, 200);
});

const app = createApiRouter();

app.route("/v1/health", healthHttp);
app.route("/v1/healthz", healthzHttp);
app.route("/v1/uploads", uploadsHttp);
app.route("/v1/legal", legalHttp);
app.route("/v1", usersHttp);
app.route("/v1", verificationsHttp);
app.route("/v1", homeHttp);
app.route("/v1", ordersHttp);
app.route("/v1", paymentsHttp);
app.route("/v1", marketplaceHttp);
app.route("/v1", notificationsHttp);
app.route("/v1", communityHttp);

export default new HttpRouterWithHono(app);
