import type { Metadata } from "next";

import DispatchPageClient from "@/components/dispatch/dispatch-page-client";

export const metadata: Metadata = {
  description:
    "只读预演 5km 候选范围内的 KM 全局最优与贪心派单对比，不暴露精确经纬度。",
  title: "5km 派单对比",
};

const DispatchPage = () => {
  return <DispatchPageClient />;
};

export default DispatchPage;
