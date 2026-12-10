import type { Metadata } from "next";

import StudentsPageClient from "@/components/verifications/students-page-client";

export const metadata: Metadata = {
  description: "核验宠托师高校学籍与学信网验证码，支持自定义认证有效期。",
  title: "学籍审核",
};

const StudentsPage = () => {
  return <StudentsPageClient />;
};

export default StudentsPage;
