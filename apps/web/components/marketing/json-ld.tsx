import { FAQS } from "@/lib/faq";
import {
  getSiteUrl,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_OG_DESCRIPTION,
} from "@/lib/site";

const JsonLd = () => {
  const siteUrl = getSiteUrl();

  const graph = [
    {
      "@id": `${siteUrl}/#website`,
      "@type": "WebSite",
      description: SITE_DESCRIPTION,
      inLanguage: "zh-CN",
      name: SITE_NAME,
      url: siteUrl,
    },
    {
      "@id": `${siteUrl}/#service`,
      "@type": "ProfessionalService",
      areaServed: {
        "@type": "Country",
        name: "中国各省市",
      },
      availableLanguage: "zh-CN",
      description: SITE_OG_DESCRIPTION,
      name: SITE_NAME,
      serviceType: "上门宠物喂养",
      url: siteUrl,
    },
    {
      "@id": `${siteUrl}/#faq`,
      "@type": "FAQPage",
      mainEntity: FAQS.map((item) => ({
        "@type": "Question",
        acceptedAnswer: {
          "@type": "Answer",
          text: item.a,
        },
        name: item.q,
      })),
    },
  ];

  const payload = {
    "@context": "https://schema.org",
    "@graph": graph,
  };

  return (
    <script
      dangerouslySetInnerHTML={{ __html: JSON.stringify(payload) }}
      type="application/ld+json"
    />
  );
};

export default JsonLd;
