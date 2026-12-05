export type PortfolioItem = {
  id: number;
  kind: "film" | "photo";
  title: string;
  brand: string;
  category: string;
  media_type: "" | "youtube" | "video" | "image";
  media_url: string;
  thumb_url: string;
  vertical: number;
  featured: number;
  sort_order: number;
};

export const FILM_CATEGORIES = ["브랜드필름", "제품 영상", "숏폼·콘텐츠"] as const;
export const PHOTO_CATEGORIES = ["제품", "모델", "푸드·리빙"] as const;

export const PHOTO_CAT_EN: Record<string, string> = { 제품: "PRODUCT", 모델: "MODEL", "푸드·리빙": "FOOD·LIVING" };

/** 유튜브 주소에서 영상 ID 추출 (watch, youtu.be, shorts, embed 모두 지원) */
export function youtubeId(url: string): string | null {
  if (!url) return null;
  const s = url.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m =
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(s) ||
    /youtube-nocookie\.com\/embed\/([\w-]{11})/.exec(s);
  return m ? m[1] : null;
}

/** 주소 형태로 미디어 종류 추정 */
export function detectMediaType(url: string): PortfolioItem["media_type"] {
  if (!url) return "";
  if (youtubeId(url)) return "youtube";
  if (/\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url)) return "video";
  if (/vimeo\.com/i.test(url)) return "video";
  return "image";
}

/** 목록에 보여줄 썸네일 */
export function thumbOf(item: Pick<PortfolioItem, "media_type" | "media_url" | "thumb_url">): string {
  if (item.thumb_url) return item.thumb_url;
  if (item.media_type === "youtube") {
    const id = youtubeId(item.media_url);
    if (id) return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  }
  if (item.media_type === "image") return item.media_url;
  return "";
}

export function isPlaceholder(item: Pick<PortfolioItem, "media_url">): boolean {
  return !item.media_url;
}

/** 자리 표시용 그라데이션 (아이템마다 조금씩 다른 톤) */
export function placeholderGradient(seed: number): string {
  const palettes = [
    ["#2a2a2d", "#141416"],
    ["#3a3b3f", "#1c1c1f"],
    ["#1f2023", "#3d3e43"],
    ["#4a4b50", "#232326"],
    ["#18181a", "#2f3034"],
    ["#55565c", "#2a2a2e"],
    ["#26272a", "#111113"],
    ["#36373b", "#16161a"],
  ];
  const [a, b] = palettes[Math.abs(seed) % palettes.length];
  const angle = 120 + ((seed * 37) % 90);
  return `linear-gradient(${angle}deg, ${a}, ${b})`;
}
