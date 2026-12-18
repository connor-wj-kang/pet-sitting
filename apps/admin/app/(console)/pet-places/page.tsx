import type { Metadata } from "next";

import PetPlacesPageClient from "@/components/pet-places/pet-places-page-client";

export const metadata: Metadata = {
  description:
    "北京公园遛狗信息、猫狗洗浴美容店与宠物医院点位库，支持高德 POI 同步、北京市公共数据开放平台导入及人工核验标注。",
  title: "北京宠物点位库",
};

const PetPlacesPage = () => {
  return <PetPlacesPageClient />;
};

export default PetPlacesPage;
