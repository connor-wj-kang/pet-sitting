import type { Metadata } from "next";

import RefundsPageClient from "@/components/refunds/refunds-page-client";

export const metadata: Metadata = {
  description: "处理用户退款申请与超时支付原路退回；超时支付订单不可驳回。",
  title: "退款审核",
};

const RefundsPage = () => {
  return <RefundsPageClient />;
};

export default RefundsPage;
