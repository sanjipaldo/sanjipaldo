import "server-only";
import { all } from "./db";
import type { PortfolioItem } from "./portfolio-shared";

export * from "./portfolio-shared";

const COLS = "id, kind, title, brand, category, media_type, media_url, thumb_url, vertical, featured, sort_order";

export async function listPortfolio(kind: "film" | "photo", opts: { featuredOnly?: boolean } = {}): Promise<PortfolioItem[]> {
  const where = opts.featuredOnly ? "AND featured = 1" : "";
  const rows = await all<PortfolioItem>(
    `SELECT ${COLS} FROM portfolio_items WHERE kind = ? ${where} ORDER BY sort_order ASC, id ASC`,
    [kind],
  );
  return rows.map((r) => ({
    ...r,
    title: r.title || "",
    brand: r.brand || "",
    category: r.category || "",
    media_type: (r.media_type || "") as PortfolioItem["media_type"],
    media_url: r.media_url || "",
    thumb_url: r.thumb_url || "",
  }));
}
