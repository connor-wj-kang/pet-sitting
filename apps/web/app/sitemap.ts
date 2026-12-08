import type { MetadataRoute } from "next";

import { getSiteUrl } from "@/lib/site";

const sitemap = (): MetadataRoute.Sitemap => {
  return [
    {
      lastModified: new Date("2026-11-15"),
      url: getSiteUrl(),
    },
  ];
};

export default sitemap;
