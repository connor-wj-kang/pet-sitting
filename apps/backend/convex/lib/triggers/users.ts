import type { Doc } from "../../_generated/dataModel";

import { defineTrackedAggregate } from "./helpers";

type UserAccountStatus = Doc<"users">["accountStatus"];
type UserStatsNamespace = `${UserAccountStatus}:${"OTHER" | "VERIFIED"}`;

const userStatsNamespace = (doc: Doc<"users">): UserStatsNamespace => {
  const studentTag =
    doc.studentVerified && doc.studentStatus === "VERIFIED"
      ? "VERIFIED"
      : "OTHER";

  return `${doc.accountStatus}:${studentTag}`;
};

export const usersAggregate = defineTrackedAggregate<
  "users",
  UserStatsNamespace
>({
  name: "usersByAccountAndStudent",
  namespace: userStatsNamespace,
  table: "users",
});
