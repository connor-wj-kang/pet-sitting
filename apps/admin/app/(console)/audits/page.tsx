import type { Metadata } from "next";

import AuditsPageClient from "@/components/audits/audits-page-client";

export const metadata: Metadata = {
  description:
    "记录所有审核、资金结算、账号治理与敏感信息查阅行为，支持按操作类型与关键词检索。",
  title: "审计日志",
};

const AuditsPage = () => {
  return <AuditsPageClient />;
};

export default AuditsPage;
