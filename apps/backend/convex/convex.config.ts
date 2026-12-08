import aggregate from "@convex-dev/aggregate/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    IS_TEST: v.optional(v.string()),
  },
});

app.use(aggregate);

export default app;
