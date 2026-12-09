import aggregate from "@convex-dev/aggregate/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    IS_TEST: v.optional(v.string()),
  },
});

app.use(aggregate);
app.use(rateLimiter);

export default app;
