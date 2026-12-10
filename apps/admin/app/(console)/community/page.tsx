import type { Metadata } from "next";

import CommunityPageClient from "@/components/community/community-page-client";

export const metadata: Metadata = {
  description:
    "待审核队列按高风险优先、提交时间先到先审排序；机审中动态禁止人工提前放行。",
  title: "动态审核",
};

const CommunityPage = () => {
  return <CommunityPageClient />;
};

export default CommunityPage;
