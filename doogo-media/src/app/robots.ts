import type { MetadataRoute } from "next";
import { publicUrl } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  const url = publicUrl();
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/"] }],
    sitemap: `${url}/sitemap.xml`,
  };
}
