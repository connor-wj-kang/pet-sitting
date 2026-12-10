import type { Metadata } from "next";

import WithdrawalsPageClient from "@/components/withdrawals/withdrawals-page-client";

export const metadata: Metadata = {
  description:
    "审核宠托师微信零钱提现申请；驳回后关联结算单将自动释放回可提现余额。",
  title: "提现审核",
};

const WithdrawalsPage = () => {
  return <WithdrawalsPageClient />;
};

export default WithdrawalsPage;
