// 품절·가격 변동 카톡 안내(2026-12-27 관리자 요청 "하루하루 품절 처리한 것도 카톡으로 보내는데, 품절 상품 공지 + 가격 변동 메시지를 각각 —
// 가격 변동은 가격을 다 넣으면 너무 길어 가격 변동 페이지 링크와 '가격이 바뀌었다'는 링크 미리보기 그림으로, 품절도 품절 그림으로 · 공지·팝업에서").
// 관리자 공지·팝업 > '품절·가격 카톡'(/admin/kakaoNotices)이 고른 날짜의 카톡 글 두 개를 만듭니다.
//   ① 품절 안내: 그날 품절된 상품 이름 + 품절 페이지 링크(/sold-out?day=YYYY-MM-DD)
//   ② 가격 변동 안내: 가격은 넣지 않고 바뀐 상품 수(인상·인하) + 가격 변동 페이지 링크(/notices?day=YYYY-MM-DD)
// 링크 미리보기 그림은 빌드 때 만드는 sold-out.html·notices.html의 og 그림(apps/client/scripts/pick-share-page.mjs)이고,
// 관리자 미리보기(단톡방에 보일 모습)도 같은 그림을 씁니다. 날짜는 한국 날짜이고, 공개 화면은 ?day=로 그 날짜 탭을 먼저 보여 줍니다.

export const KAKAO_NOTICE_SITE = "https://doogofood.site";
export const SOLD_OUT_SHARE_PATH = "/sold-out";
export const PRICE_CHANGE_SHARE_PATH = "/notices";
/** 관리자 미리보기 그림 — 공유 페이지 og 그림과 같은 파일·숫자(그림을 바꾸면 pick-share-page.mjs와 함께 올림) */
export const SOLD_OUT_OG_IMAGE = "/og-soldout.jpg?v=1";
export const PRICE_CHANGE_OG_IMAGE = "/og-price.jpg?v=1";
/** 품절 카톡 글에 이름을 넣는 상품 수 — 넘으면 "외 N개는 링크에서 확인해 주세요" */
export const SOLD_OUT_SHARE_MAX_NAMES = 30;

export type KakaoNoticeDirection = "인상" | "인하" | "변동";
export type KakaoNoticePriceCounts = { total: number; up: number; down: number; mixed: number };

export type KakaoNoticeDay = {
  /** 한국 날짜 YYYY-MM-DD */
  day: string;
  /** 그날 품절된 상품 이름(옵션은 "상품명 · 옵션명") — 공개 품절이슈와 같은 규칙(아직 품절인 상품만 · 지운 상품 빼고), 가나다순 */
  soldOut: string[];
  /** 그날 가격이 바뀐 상품 수 — 가격변동 공지 엑셀(카톡 공지용)과 같은 기준(수강생 단가·일반공급가 · 같은 날 여러 번이면 처음 → 마지막 · 제자리로 돌아간 것은 뺌) */
  price: KakaoNoticePriceCounts;
};

export type KakaoNoticesAdminView = {
  /** 오늘(한국 날짜) */
  today: string;
  /** 오늘부터 지난 날짜 순서(오늘 포함 4일 — 공개 가격변동 화면과 같은 범위) */
  days: KakaoNoticeDay[];
  /** 가격 회원 잠금이 걸렸는지 — 가격 변동 카톡 글 끝 줄을 '회원 로그인하고 바뀐 가격 확인'으로 */
  membersOnly: boolean;
};

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 달력에 있는 날짜인 YYYY-MM-DD인지(2026-02-30 같은 날짜는 아님) */
export function isNoticeDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, date] = value.split("-").map(Number);
  const at = new Date(Date.UTC(year, month - 1, date));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === date;
}

/** 주소 쿼리(?day=YYYY-MM-DD)의 날짜 — 없거나 틀리면 "" */
export function noticeDayParam(search: string) {
  const day = new URLSearchParams(search).get("day") ?? "";
  return isNoticeDayKey(day) ? day : "";
}

/** "2026-12-27" → "12월 27일(일)" */
export function kakaoNoticeDayText(day: string) {
  if (!isNoticeDayKey(day)) return day;
  const [year, month, date] = day.split("-").map(Number);
  return `${month}월 ${date}일(${WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()]})`;
}

export function soldOutShareUrl(day: string) {
  return `${KAKAO_NOTICE_SITE}${SOLD_OUT_SHARE_PATH}?day=${encodeURIComponent(day)}`;
}

export function priceChangeShareUrl(day: string) {
  return `${KAKAO_NOTICE_SITE}${PRICE_CHANGE_SHARE_PATH}?day=${encodeURIComponent(day)}`;
}

/** 가격변동 공지 엑셀 줄의 방향(인상·인하·변동) → 수 */
export function priceCountsOf(directions: readonly KakaoNoticeDirection[]): KakaoNoticePriceCounts {
  return {
    total: directions.length,
    up: directions.filter((direction) => direction === "인상").length,
    down: directions.filter((direction) => direction === "인하").length,
    mixed: directions.filter((direction) => direction === "변동").length
  };
}

const count = (value: number) => value.toLocaleString("ko-KR");

/** ① 품절 안내 카톡 글 */
export function soldOutShareText(input: { day: string; names: readonly string[]; url?: string; maxNames?: number }) {
  const url = input.url ?? soldOutShareUrl(input.day);
  const max = Math.max(1, input.maxNames ?? SOLD_OUT_SHARE_MAX_NAMES);
  const lines = [`[두고푸드 품절 안내] ${kakaoNoticeDayText(input.day)}`];
  if (input.names.length === 0) {
    lines.push("이 날 품절된 상품은 없어요.");
  } else {
    lines.push(`아래 상품 ${count(input.names.length)}개가 품절됐어요. 주문 전에 꼭 확인해 주세요.`, "");
    for (const name of input.names.slice(0, max)) lines.push(`• ${name}`);
    const rest = input.names.length - max;
    if (rest > 0) lines.push(`외 ${count(rest)}개는 링크에서 확인해 주세요.`);
  }
  lines.push("", "▶ 품절 상품 자세히 보기", url);
  return lines.join("\n");
}

/** ② 가격 변동 안내 카톡 글 — 가격은 넣지 않고 바뀐 상품 수만(바뀐 가격은 링크에서) */
export function priceChangeShareText(input: { day: string; price: KakaoNoticePriceCounts; url?: string; membersOnly?: boolean }) {
  const url = input.url ?? priceChangeShareUrl(input.day);
  const { total, up, down, mixed } = input.price;
  const lines = [`[두고푸드 가격 변동 안내] ${kakaoNoticeDayText(input.day)}`];
  if (total === 0) {
    lines.push("이 날 가격이 바뀐 상품은 없어요.");
  } else {
    const parts = [up > 0 ? `인상 ${count(up)}개` : "", down > 0 ? `인하 ${count(down)}개` : "", mixed > 0 ? `변동 ${count(mixed)}개` : ""].filter(Boolean);
    lines.push(`가격이 바뀐 상품이 ${count(total)}개 있어요.${parts.length > 0 ? ` (${parts.join(" · ")})` : ""}`, "주문 전에 바뀐 가격을 꼭 확인해 주세요.");
  }
  lines.push("", input.membersOnly ? "▶ 회원 로그인하고 바뀐 가격 확인" : "▶ 바뀐 가격 확인하기", url);
  return lines.join("\n");
}
