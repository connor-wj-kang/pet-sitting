import type { Metadata } from "next";

import SettlementsPageClient from "@/components/settlements/settlements-page-client";

export const metadata: Metadata = {
  description:
    "核对双边分账恒等式（实付 = 基准 + 宠主费 = 宠托师到手 + 平台收入），处理可结算订单放款。",
  title: "托管结算",
};

const SettlementsPage = () => {
  return <SettlementsPageClient />;
};

export default SettlementsPage;
