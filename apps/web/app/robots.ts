import type { MetadataRoute } from "next";

import { getSiteUrl } from "@/lib/site";

const robots = (): MetadataRoute.Robots => {
  const siteUrl = getSiteUrl();

  return {
    rules: {
      allow: "/",
      userAgent: "*",
    },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
};

export default robots;
