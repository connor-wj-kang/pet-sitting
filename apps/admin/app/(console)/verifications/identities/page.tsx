import type { Metadata } from "next";

import IdentitiesPageClient from "@/components/verifications/identities-page-client";

export const metadata: Metadata = {
  description: "默认脱敏展示证件号；点击查看明文将自动写入安全审计日志。",
  title: "实名审核",
};

const IdentitiesPage = () => {
  return <IdentitiesPageClient />;
};

export default IdentitiesPage;
