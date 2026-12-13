import type { Metadata } from "next";

import SiteSelectionPageClient from "@/components/site-selection/site-selection-page-client";

export const metadata: Metadata = {
  description:
    "基于高德地图 3km 周边 POI、北京高校 5km 供给库与运营调研信号的上线前 MVP 推广选址热力排名。",
  title: "北京选址热力排名",
};

const SiteSelectionPage = () => {
  return <SiteSelectionPageClient />;
};

export default SiteSelectionPage;
