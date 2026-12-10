import type { Metadata } from "next";

import FeeRulesPageClient from "@/components/fee-rules/fee-rules-page-client";

export const metadata: Metadata = {
  description:
    "配置上门喂养与上门遛狗的宠主服务费、宠托师抽佣、复购阶梯折扣与早鸟默认免佣额度。",
  title: "费率配置",
};

const FeeRulesPage = () => {
  return <FeeRulesPageClient />;
};

export default FeeRulesPage;
