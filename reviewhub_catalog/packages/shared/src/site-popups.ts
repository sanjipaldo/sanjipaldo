// 팝업(2026-12-14 관리자 요청 "두고클래스(두잉고) 팝업처럼, 두고푸드도 처음 들어가면 — 위탁셀러가 보는 공개 단가표에 팝업창,
// 공급사들이 들어왔을 때 팝업창. 팝업창에 링크를 넣을 수 있게 해서 특정한 링크로 새 창으로 넘어가게").
// 서버(apps/server/services/site-popups.ts)·관리자 '팝업 관리'(pages/admin/SitePopupsAdmin.tsx)·띄우기(components/site-popup/*)가 함께 씁니다.

/** 팝업을 보여 줄 곳: 공개 단가표(위탁셀러가 보는 공개 화면) · 공급사 센터(공급사 로그인 뒤) */
export const SITE_POPUP_AUDIENCES = ["public", "supplier"] as const;
export type SitePopupAudience = (typeof SITE_POPUP_AUDIENCES)[number];
export const SITE_POPUP_AUDIENCE_LABELS: Record<SitePopupAudience, string> = {
  public: "공개 단가표(위탁셀러)",
  supplier: "공급사 센터"
};

/** 팝업 색: 두고푸드 초록(기본) · 검정 · 흰색 */
export const SITE_POPUP_THEMES = ["green", "dark", "light"] as const;
export type SitePopupTheme = (typeof SITE_POPUP_THEMES)[number];
export const SITE_POPUP_THEME_LABELS: Record<SitePopupTheme, string> = { green: "두고푸드 초록", dark: "검정", light: "흰색" };

/** 이미지 모양: 오른쪽 아래 작은 그림(로고·앱 아이콘 — 두잉고 팝업처럼) · 위쪽 큰 그림(배너·사진) */
export const SITE_POPUP_IMAGE_LAYOUTS = ["tile", "banner"] as const;
export type SitePopupImageLayout = (typeof SITE_POPUP_IMAGE_LAYOUTS)[number];
export const SITE_POPUP_IMAGE_LAYOUT_LABELS: Record<SitePopupImageLayout, string> = {
  tile: "오른쪽 아래 작은 그림(로고·아이콘)",
  banner: "위쪽 큰 그림(배너·사진)"
};

export const SITE_POPUP_LIMITS = { badge: 30, title: 80, body: 500, buttonLabel: 20, url: 1000, count: 30 } as const;
export const SITE_POPUP_DEFAULT_BUTTON = "자세히 보기";

/** 저장한 팝업 한 개 */
export type SitePopup = {
  id: string;
  audiences: SitePopupAudience[];
  badge: string;
  title: string;
  body: string;
  imageUrl: string | null;
  imageLayout: SitePopupImageLayout;
  buttonLabel: string;
  linkUrl: string | null;
  theme: SitePopupTheme;
  /** 게시 시작일(한국 날짜 YYYY-MM-DD, 없으면 바로) */
  startDate: string | null;
  /** 게시 끝나는 날(그날까지, 없으면 계속) */
  endDate: string | null;
  isActive: boolean;
  /** 작을수록 먼저(여러 개면 하나 닫으면 다음 것) */
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
};

/** 관리자가 보내는 값(저장 전) */
export type SitePopupInput = {
  audiences: SitePopupAudience[];
  badge?: string | null;
  title: string;
  body?: string | null;
  imageUrl?: string | null;
  imageLayout?: SitePopupImageLayout | null;
  buttonLabel?: string | null;
  linkUrl?: string | null;
  theme?: SitePopupTheme | null;
  startDate?: string | null;
  endDate?: string | null;
  isActive?: boolean | null;
};

/** 공개·공급사 화면이 받는 팝업(게시 중인 것만, 관리 정보 없음) */
export type SitePopupView = Pick<SitePopup, "id" | "badge" | "title" | "body" | "imageUrl" | "imageLayout" | "buttonLabel" | "linkUrl" | "theme" | "updatedAt">;

/** 관리자 목록의 상태: 게시 중 · 예약(시작 전) · 끝남 · 꺼짐 */
export type SitePopupStatus = "live" | "scheduled" | "ended" | "off";
export const SITE_POPUP_STATUS_LABELS: Record<SitePopupStatus, string> = { live: "게시 중", scheduled: "예약", ended: "끝남", off: "꺼짐" };
export type SitePopupAdminView = SitePopup & { status: SitePopupStatus };

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** 한국 날짜(YYYY-MM-DD) */
export function popupTodayKey(now: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isPopupDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * 링크·이미지 주소: http(s) 주소 또는 이 사이트 안 주소(/로 시작, //는 다른 사이트라 안 됨)만 받습니다
 * (javascript:·data: 같은 주소로 스크립트가 실행되지 않게). 빈 값은 null, 틀리면 undefined.
 */
export function cleanPopupUrl(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return null;
  if (text.length > SITE_POPUP_LIMITS.url || /\s/.test(text)) return undefined;
  if (text.startsWith("/") && !text.startsWith("//") && !text.startsWith("/\\")) return text;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (!url.hostname) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function cleanText(value: unknown, limit: number) {
  if (typeof value !== "string") return "";
  // 줄바꿈은 두 줄까지만 연달아(빈 줄 하나), 앞뒤 공백·줄 끝 공백은 뺌
  return value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/\s+$/u, "")).join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, limit);
}

/** 관리자 입력 정리·검사: 문제가 있으면 { error }(한국어 안내), 괜찮으면 { value } */
export function normalizeSitePopupInput(input: unknown): { value: Omit<SitePopup, "id" | "sortOrder" | "createdAt" | "updatedAt" | "updatedBy"> } | { error: string } {
  if (!input || typeof input !== "object") return { error: "팝업 내용을 확인해 주세요." };
  const raw = input as Record<string, unknown>;
  const audiences = Array.isArray(raw.audiences)
    ? SITE_POPUP_AUDIENCES.filter((audience) => (raw.audiences as unknown[]).includes(audience))
    : [];
  if (audiences.length === 0) return { error: "팝업을 보여 줄 곳(공개 단가표·공급사 센터)을 하나 이상 골라 주세요." };
  const title = cleanText(raw.title, SITE_POPUP_LIMITS.title);
  if (!title) return { error: "팝업 제목을 입력해 주세요." };
  if (typeof raw.title === "string" && raw.title.trim().length > SITE_POPUP_LIMITS.title) return { error: `제목은 ${SITE_POPUP_LIMITS.title}자까지 쓸 수 있어요.` };
  if (typeof raw.body === "string" && raw.body.trim().length > SITE_POPUP_LIMITS.body) return { error: `내용은 ${SITE_POPUP_LIMITS.body}자까지 쓸 수 있어요.` };
  if (typeof raw.badge === "string" && raw.badge.trim().length > SITE_POPUP_LIMITS.badge) return { error: `작은 꼬리표는 ${SITE_POPUP_LIMITS.badge}자까지 쓸 수 있어요.` };
  if (typeof raw.buttonLabel === "string" && raw.buttonLabel.trim().length > SITE_POPUP_LIMITS.buttonLabel) return { error: `버튼 글자는 ${SITE_POPUP_LIMITS.buttonLabel}자까지 쓸 수 있어요.` };
  const linkUrl = cleanPopupUrl(raw.linkUrl);
  if (linkUrl === undefined) return { error: "링크 주소는 https://로 시작하는 주소(또는 /로 시작하는 두고푸드 안 주소)로 넣어 주세요." };
  const imageUrl = cleanPopupUrl(raw.imageUrl);
  if (imageUrl === undefined) return { error: "이미지 주소를 확인해 주세요(이미지 올리기 버튼을 쓰면 저절로 들어가요)." };
  const startDate = raw.startDate === null || raw.startDate === undefined || raw.startDate === "" ? null : raw.startDate;
  const endDate = raw.endDate === null || raw.endDate === undefined || raw.endDate === "" ? null : raw.endDate;
  if (startDate !== null && !isPopupDateKey(startDate)) return { error: "게시 시작일을 확인해 주세요." };
  if (endDate !== null && !isPopupDateKey(endDate)) return { error: "게시 끝나는 날을 확인해 주세요." };
  if (startDate && endDate && endDate < startDate) return { error: "끝나는 날이 시작일보다 앞이에요." };
  const buttonText = cleanText(raw.buttonLabel, SITE_POPUP_LIMITS.buttonLabel).replace(/\n/g, " ");
  return {
    value: {
      audiences,
      badge: cleanText(raw.badge, SITE_POPUP_LIMITS.badge).replace(/\n/g, " "),
      title,
      body: cleanText(raw.body, SITE_POPUP_LIMITS.body),
      imageUrl,
      imageLayout: (SITE_POPUP_IMAGE_LAYOUTS as readonly unknown[]).includes(raw.imageLayout) ? raw.imageLayout as SitePopupImageLayout : "tile",
      buttonLabel: linkUrl ? (buttonText || SITE_POPUP_DEFAULT_BUTTON) : buttonText,
      linkUrl,
      theme: (SITE_POPUP_THEMES as readonly unknown[]).includes(raw.theme) ? raw.theme as SitePopupTheme : "green",
      startDate: startDate as string | null,
      endDate: endDate as string | null,
      isActive: raw.isActive !== false
    }
  };
}

export function sitePopupStatus(popup: Pick<SitePopup, "isActive" | "startDate" | "endDate">, today: string = popupTodayKey()): SitePopupStatus {
  if (!popup.isActive) return "off";
  if (popup.startDate && today < popup.startDate) return "scheduled";
  if (popup.endDate && today > popup.endDate) return "ended";
  return "live";
}

/** 정해진 순서(작은 순서 먼저 → 최근에 고친 것 먼저) */
export function sortSitePopups<T extends Pick<SitePopup, "sortOrder" | "updatedAt">>(popups: T[]): T[] {
  return [...popups].sort((first, second) => first.sortOrder - second.sortOrder || second.updatedAt.localeCompare(first.updatedAt));
}

/** 그곳에 지금 띄울 팝업(게시 중인 것만, 순서대로) */
export function livePopupsFor(popups: SitePopup[], audience: SitePopupAudience, today: string = popupTodayKey()): SitePopupView[] {
  return sortSitePopups(popups.filter((popup) => popup.audiences.includes(audience) && sitePopupStatus(popup, today) === "live"))
    .map(({ id, badge, title, body, imageUrl, imageLayout, buttonLabel, linkUrl, theme, updatedAt }) => ({ id, badge, title, body, imageUrl, imageLayout, buttonLabel, linkUrl, theme, updatedAt }));
}

/** 게시 기간 글자(예: "12.14 ~ 12.31" · "12.14부터" · "12.31까지" · "기간 없음") */
export function sitePopupPeriodText(popup: Pick<SitePopup, "startDate" | "endDate">) {
  const short = (value: string) => `${Number(value.slice(5, 7))}.${Number(value.slice(8, 10))}`;
  if (popup.startDate && popup.endDate) return `${short(popup.startDate)} ~ ${short(popup.endDate)}`;
  if (popup.startDate) return `${short(popup.startDate)}부터`;
  if (popup.endDate) return `${short(popup.endDate)}까지`;
  return "기간 없음";
}
