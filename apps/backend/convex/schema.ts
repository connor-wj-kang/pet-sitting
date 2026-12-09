import { defineSchema } from "convex/server";

import { leadsTable } from "./leads/schema";

export default defineSchema({
  leads: leadsTable,
});
