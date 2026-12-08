import type { Metadata } from "next";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { Geist, Geist_Mono, Noto_Sans_SC } from "next/font/google";

import MotionProvider from "@/components/marketing/motion-provider";
import {
  getSiteUrl,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_OG_DESCRIPTION,
  SITE_TITLE,
} from "@/lib/site";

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

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  alternates: {
    canonical: "/",
  },
  applicationName: SITE_NAME,
  authors: [{ name: SITE_NAME }],
  creator: SITE_NAME,
  description: SITE_DESCRIPTION,
  icons: {
    apple: [{ sizes: "512x512", type: "image/png", url: "/favicon.png" }],
    icon: [{ sizes: "512x512", type: "image/png", url: "/favicon.png" }],
  },
  keywords: [
    "上门喂宠",
    "宠物照看",
    "各省各市",
    "喂宠到家",
    "实名喂宠",
    "宠物代喂",
  ],
  metadataBase: new URL(siteUrl),
  openGraph: {
    description: SITE_OG_DESCRIPTION,
    locale: "zh_CN",
    siteName: SITE_NAME,
    title: SITE_TITLE,
    type: "website",
    url: "/",
  },
  robots: {
    follow: true,
    index: true,
  },
  title: {
    default: SITE_TITLE,
    template: `%s｜${SITE_NAME}`,
  },
  twitter: {
    card: "summary_large_image",
    description: SITE_OG_DESCRIPTION,
    title: SITE_TITLE,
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
    >
      <body className="flex min-h-full flex-col font-sans">
        <MotionProvider>{children}</MotionProvider>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
};

export default RootLayout;
