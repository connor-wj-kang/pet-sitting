import { HttpRouterWithHono } from "convex-helpers/server/hono";

import { api } from "./_generated/api";
import { createApiRouter, createDomainRouter } from "./lib/http";

const healthHttp = createDomainRouter();

healthHttp.get("/", async (c) => {
  const result = await c.env.runQuery(api.health.check, {});

  return c.json(result, 200);
});

const app = createApiRouter();

app.route("/v1/health", healthHttp);

export default new HttpRouterWithHono(app);
