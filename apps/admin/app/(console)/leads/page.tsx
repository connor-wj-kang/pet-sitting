import type { Metadata } from "next";

import LeadsPageClient from "@/components/leads/leads-page-client";

export const metadata: Metadata = {
  description: "管理官网提交的试点留资申请，支持筛选、搜索、跟进备注与导出。",
  title: "试点留资",
};

const LeadsPage = () => {
  return <LeadsPageClient />;
};

export default LeadsPage;
