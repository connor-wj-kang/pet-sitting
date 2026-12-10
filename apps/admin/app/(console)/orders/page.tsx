import type { Metadata } from "next";

import OrdersPageClient from "@/components/orders/orders-page-client";

export const metadata: Metadata = {
  description: "实时查看全部交易订单状态、服务时间、双边费用明细与支付状态。",
  title: "订单管理",
};

const OrdersPage = () => {
  return <OrdersPageClient />;
};

export default OrdersPage;
