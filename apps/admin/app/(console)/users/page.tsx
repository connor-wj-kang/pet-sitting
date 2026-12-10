import type { Metadata } from "next";

import UsersPageClient from "@/components/users/users-page-client";

export const metadata: Metadata = {
  description:
    "搜索与管理宠主和宠托师账号、早鸟 0 佣金配额，支持停用并强制吊销登录会话。",
  title: "用户管理",
};

const UsersPage = () => {
  return <UsersPageClient />;
};

export default UsersPage;
