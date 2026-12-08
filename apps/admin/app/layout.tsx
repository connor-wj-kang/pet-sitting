import type { Metadata } from "next";

import { Geist, Geist_Mono, Noto_Sans_SC } from "next/font/google";

import AdminShell from "@/components/admin-shell";
import ConvexClientProvider from "@/components/convex-client-provider";
import { StoreProvider } from "@/components/store-provider";
import ThemeProvider from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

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
  description: "喂宠到家运营管理后台与试点留资跟进工作台",
  title: {
    default: "喂宠到家管理后台",
    template: "%s｜喂宠到家管理后台",
  },
};

const RootLayout = ({ children }: LayoutProps<"/">) => {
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
          <ConvexClientProvider>
            <StoreProvider>
              <TooltipProvider>
                <Toaster>
                  <AdminShell>{children}</AdminShell>
                </Toaster>
              </TooltipProvider>
            </StoreProvider>
          </ConvexClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
};

export default RootLayout;
