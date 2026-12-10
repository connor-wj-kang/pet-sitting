import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "expire overdue student verifications",
  { minutes: 15 },
  internal.verifications.ops.expireOverdue,
  {},
);

export default crons;
