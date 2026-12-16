import type { Doc } from "../../_generated/dataModel";

import { defineTrackedAggregate } from "./helpers";

type LeadRole = Doc<"leads">["role"];
type LeadStatsNamespace = `${LeadStatus}:${LeadRole}`;
type LeadStatus = Doc<"leads">["status"];

export const leadsAggregate = defineTrackedAggregate<
  "leads",
  LeadStatsNamespace
>({
  name: "leadsByStatusAndRole",
  namespace: (doc) => `${doc.status}:${doc.role}`,
  table: "leads",
});
