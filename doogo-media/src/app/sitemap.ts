import type { MetadataRoute } from "next";
import { PUBLIC_PAGES, publicUrl } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const url = publicUrl();
  const now = new Date();
  return PUBLIC_PAGES.map((p) => ({
    url: `${url}${p.path === "/" ? "" : p.path}`,
    lastModified: now,
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));
}
