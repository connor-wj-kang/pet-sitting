import type { Metadata } from "next";

import { Geist, Geist_Mono, Noto_Sans_SC } from "next/font/google";
import { Suspense } from "react";

import LiveConvexAuthServerProvider from "@/components/auth/live-convex-auth-server-provider";
import ConvexClientProvider from "@/components/convex-client-provider";
import { StoreProvider } from "@/components/store-provider";
import ThemeProvider from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isLiveAuthEnabled } from "@/lib/convex-auth";

import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const notoSansSC = Noto_Sans_SC({
  subsets: ["latin"],
  variable: "--font-noto-sans-sc",
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  description: "喂宠到家综合运营管理后台：留资、审核、履约、资金与风控治理",
  title: {
    default: "喂宠到家管理后台",
    template: "%s｜喂宠到家管理后台",
  },
};

const RootLayout = ({ children }: LayoutProps<"/">) => {
  const appProviders = (
    <StoreProvider>
      <TooltipProvider>
        <Toaster>{children}</Toaster>
      </TooltipProvider>
    </StoreProvider>
  );

  return (
    <html
      className={`
        ${geistSans.variable}
        ${geistMono.variable}
        ${notoSansSC.variable}
        h-full antialiased
      `}
      lang="zh-CN"
      suppressHydrationWarning
    >
      <body className="min-h-full font-sans">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          disableTransitionOnChange
          enableSystem
        >
          {isLiveAuthEnabled() ? (
            <Suspense fallback={<div className="min-h-screen bg-background" />}>
              <LiveConvexAuthServerProvider>
                {appProviders}
              </LiveConvexAuthServerProvider>
            </Suspense>
          ) : (
            <ConvexClientProvider>{appProviders}</ConvexClientProvider>
          )}
        </ThemeProvider>
      </body>
    </html>
  );
};

export default RootLayout;
