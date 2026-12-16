import type { Doc } from "../../_generated/dataModel";

import { defineTrackedAggregate } from "./helpers";

type IdentityStatus = Doc<"identityVerifications">["status"];
type StudentVerificationStatus = Doc<"studentVerifications">["status"];

export const studentVerificationsAggregate = defineTrackedAggregate<
  "studentVerifications",
  StudentVerificationStatus
>({
  name: "studentVerificationsByStatus",
  namespace: (doc) => doc.status,
  table: "studentVerifications",
});

export const identityVerificationsAggregate = defineTrackedAggregate<
  "identityVerifications",
  IdentityStatus
>({
  name: "identityVerificationsByStatus",
  namespace: (doc) => doc.status,
  table: "identityVerifications",
});
