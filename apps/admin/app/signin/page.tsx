import type { Metadata } from "next";

import SignInCard from "@/components/auth/sign-in-card";

export const metadata: Metadata = {
  description: "登录喂宠到家运营管理后台",
  title: "管理员登录",
};

const SignInPage = () => {
  return <SignInCard />;
};

export default SignInPage;
