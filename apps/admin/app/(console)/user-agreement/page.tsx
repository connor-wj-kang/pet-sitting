import type { Metadata } from "next";

import UserAgreementPageClient from "@/components/legal/user-agreement-page-client";

export const metadata: Metadata = {
  description:
    "配置并发布小程序端实时展示的平台《用户服务协议》标题、版本号、生效日期、运营主体与协议正文。",
  title: "用户协议",
};

const UserAgreementPage = () => {
  return <UserAgreementPageClient />;
};

export default UserAgreementPage;
