import type { Metadata } from "next";

import DisputesPageClient from "@/components/disputes/disputes-page-client";

export const metadata: Metadata = {
  description: "复核宠主与宠托师争议申诉与证据，选择放款给宠托师或裁决退款。",
  title: "争议裁决",
};

const DisputesPage = () => {
  return <DisputesPageClient />;
};

export default DisputesPage;
