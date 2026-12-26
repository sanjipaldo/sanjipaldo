// 위탁셀러 키워드 분석(2026-12-19 관리자 요청 "키워드 검색을 밖으로 — 네이버에서 언제 잘 팔리는지, 지금 검색량, 연간 추이,
// 경쟁률, 남자·여자 누가 많이 사는지 · 막대 말고 곡선 그래프로 · 셀러라이프·아이템스카우트처럼").
// 서버(apps/server/services/keyword-analysis.ts)가 네이버에서 받은 자료 모양과, 화면(KeywordAnalysis.tsx)이 쓰는 계산(시즌·경쟁강도)을
// 한곳에 둡니다. 계산은 모두 순수 함수라 서버·화면·테스트가 같은 결과를 냅니다.

import type { SellerGeoSummary, SellerMemberGeo } from "./seller-geo";

export const KEYWORD_MAX_LENGTH = 30;
// 회원 한 명이 하루(한국 날짜)에 분석할 수 있는 검색어 수(같은 검색어를 다시 보면 세지 않음). 관리자는 제한 없음.
export const KEYWORD_DAILY_LIMIT = 50;
// 같은 검색어는 이 시간 동안 네이버에 다시 묻지 않고 저장한 결과를 보여 줍니다(일부 자료를 못 받았으면 더 짧게).
export const KEYWORD_CACHE_HOURS = 24;
export const KEYWORD_RETRY_HOURS = 2;
// 검색량 추이: 지난달까지 36개월(1년·3년 보기) · 쇼핑 클릭(성별·연령): 지난달까지 12개월
export const KEYWORD_TREND_MONTHS = 36;
export const KEYWORD_SHOPPING_MONTHS = 12;
// 네이버 쇼핑 '식품' 분야(농산물·수산물·축산물·건강식품·가공식품이 모두 이 아래)
export const NAVER_FOOD_CATEGORY = "50000006";

export const KEYWORD_SOURCE_KEYS = ["searchAd", "trend", "shopping", "shop", "content"] as const;
export type KeywordSourceKey = (typeof KEYWORD_SOURCE_KEYS)[number];
export const KEYWORD_SOURCE_LABELS: Record<KeywordSourceKey, string> = {
  searchAd: "월간 검색수·광고 지표(네이버 검색광고)",
  trend: "검색량 추이(네이버 데이터랩 검색어 트렌드)",
  shopping: "성별·연령·쇼핑 클릭(네이버 데이터랩 쇼핑인사이트)",
  shop: "상품 수·가격(네이버 쇼핑 검색)",
  content: "블로그·카페 글 수(네이버 검색)"
};
// ok 받음 · empty 받았지만 자료가 없음(검색이 너무 적은 검색어 등) · missing 키가 없음 · failed 네이버가 거절·오류
export type KeywordSourceState = { status: "ok" | "empty" | "missing" | "failed"; message?: string };

export type KeywordRelated = { keyword: string; pc: number; mobile: number; total: number; compIdx: string | null };
export type KeywordShopItem = { title: string; price: number; mall: string; image: string | null; link: string | null; category: string | null };
export type KeywordMonthPoint = { month: string; ratio: number };

export type KeywordAnalysisData = {
  keyword: string;
  key: string;
  fetchedAt: string;
  sources: Record<KeywordSourceKey, KeywordSourceState>;
  // 최근 30일 검색수(네이버 검색광고 '월간 검색수')
  volume: { pc: number; mobile: number; total: number } | null;
  // 광고 지표: 경쟁 정도(낮음·중간·높음) · 월평균 클릭수 · 클릭률(%) · 평균 노출 광고 수
  ads: { compIdx: string | null; pcClicks: number; mobileClicks: number; pcCtr: number; mobileCtr: number; depth: number } | null;
  // 검색량 추이(지난달까지, 그 안에서 가장 많은 달 = 100)
  trend: KeywordMonthPoint[] | null;
  // 네이버 쇼핑 클릭 추이(식품 분야, 지난달까지 12개월, 가장 많은 달 = 100)
  clicks: KeywordMonthPoint[] | null;
  // 쇼핑 클릭 성별·연령 나눔(%)
  gender: { female: number; male: number } | null;
  ages: Array<{ group: string; share: number }> | null;
  // 네이버 쇼핑 검색: 상품 수 · 앞쪽 상품 가격 · 많이 나온 분류 · 앞쪽 상품 5개
  shop: {
    total: number;
    prices: { min: number; max: number; avg: number; median: number; count: number } | null;
    categories: Array<{ name: string; count: number }>;
    items: KeywordShopItem[];
  } | null;
  content: { blog: number | null; cafe: number | null } | null;
  related: KeywordRelated[];
};

// 두고푸드 상품(검색어가 이름에 든 공개 상품). 가격은 가격을 볼 수 있을 때만.
export type KeywordProductView = {
  id: string;
  name: string;
  imageUrl: string | null;
  categoryName: string | null;
  isSoldOut: boolean;
  generalPrice: number | null;
  aPrice: number | null;
};

export type KeywordAnalysisView = KeywordAnalysisData & {
  cached: boolean;
  usage: { used: number; limit: number | null };
  products: KeywordProductView[];
  pricesLocked: boolean;
};

export type KeywordPopularView = { keywords: Array<{ keyword: string; count: number }>; days: number };

// 검색어 정리: 앞뒤 공백·줄바꿈 정리, 겹친 띄어쓰기 하나로, 네이버가 받지 않는 기호 빼기, 30자까지.
export function cleanKeyword(input: unknown): string {
  const text = String(input ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>"'`{}[\]\\|^~#$%*=;]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...text].slice(0, KEYWORD_MAX_LENGTH).join("").trim();
}

// 같은 검색어 판단: 띄어쓰기를 빼고 영문은 소문자로(네이버 검색광고도 띄어쓰기 없는 검색어만 받음).
export function keywordKeyOf(keyword: string): string {
  return cleanKeyword(keyword).replace(/\s+/g, "").toLowerCase();
}

// 데이터랩 비율 → 추정 검색수: 마지막 달(지난달) 비율을 최근 30일 검색수에 맞추고 다른 달은 비율만큼 늘리거나 줄입니다.
// 마지막 달 비율이 0이면 0이 아닌 달의 평균에 맞춥니다.
export function estimateTrendVolumes(total: number, ratios: number[]): number[] | null {
  if (!total || ratios.length === 0) return null;
  const last = ratios[ratios.length - 1];
  const nonZero = ratios.filter((value) => value > 0);
  const base = last > 0 ? last : nonZero.length ? nonZero.reduce((sum, value) => sum + value, 0) / nonZero.length : 0;
  if (!base) return null;
  return ratios.map((ratio) => Math.round((total * ratio) / base));
}

export const monthOfKey = (month: string) => Number(month.slice(5, 7));

export type KeywordSeason = {
  // 1~12월 평균 비율(같은 달이 여러 해면 평균)
  monthly: number[];
  peaks: number[];
  // 판매 준비를 시작하면 좋은 달(검색이 많아지기 한 달 전) · 그 성수기 첫 달
  start: number | null;
  peakStart: number | null;
  steady: boolean;
  now: number;
  nowLevel: "peak" | "rising" | "low" | "normal";
  // 최근 12개월 합 ÷ 그 전 12개월 합 − 1(%), 24개월이 안 되면 null
  yoy: number | null;
};

const prevMonth = (month: number) => (month === 1 ? 12 : month - 1);
const nextMonth = (month: number) => (month === 12 ? 1 : month + 1);

export function keywordSeason(trend: KeywordMonthPoint[] | null | undefined, now: number): KeywordSeason | null {
  if (!trend || trend.length === 0) return null;
  const sums = Array.from({ length: 12 }, () => 0);
  const counts = Array.from({ length: 12 }, () => 0);
  for (const point of trend) {
    const month = monthOfKey(point.month);
    if (month < 1 || month > 12) continue;
    sums[month - 1] += Number(point.ratio) || 0;
    counts[month - 1] += 1;
  }
  const monthly = sums.map((sum, index) => (counts[index] ? Math.round((sum / counts[index]) * 10) / 10 : 0));
  const max = Math.max(...monthly);
  if (max <= 0) return null;
  const min = Math.min(...monthly.filter((_, index) => counts[index] > 0));
  const peaks = monthly.map((value, index) => (value >= max * 0.7 ? index + 1 : 0)).filter((month) => month > 0);
  const steady = peaks.length >= 10 || min >= max * 0.6;
  const peakSet = new Set(peaks);
  // 성수기 묶음(이어진 달) 중 가장 높은 달이 든 묶음의 첫 달
  const top = monthly.indexOf(max) + 1;
  let peakStart: number | null = null;
  if (!steady) {
    let month = top;
    for (let step = 0; step < 12 && peakSet.has(prevMonth(month)); step += 1) month = prevMonth(month);
    peakStart = month;
  }
  const start = peakStart ? prevMonth(peakStart) : null;
  const value = monthly[now - 1] ?? 0;
  const next = monthly[nextMonth(now) - 1] ?? 0;
  const nowLevel: KeywordSeason["nowLevel"] = value >= max * 0.7
    ? "peak"
    : next >= max * 0.7 || (value > 0 && next > value * 1.2)
      ? "rising"
      : value <= max * 0.35
        ? "low"
        : "normal";
  let yoy: number | null = null;
  if (trend.length >= 24) {
    const recent = trend.slice(-12).reduce((sum, point) => sum + (Number(point.ratio) || 0), 0);
    const before = trend.slice(-24, -12).reduce((sum, point) => sum + (Number(point.ratio) || 0), 0);
    if (before > 0) yoy = Math.round((recent / before - 1) * 1000) / 10;
  }
  return { monthly, peaks, start, peakStart, steady, now, nowLevel, yoy };
}

// 이어진 달 묶음을 "8~1월"처럼(12월 → 1월로 넘어가도 하나로)
export function formatMonthSpan(months: number[]): string {
  if (months.length === 0) return "";
  if (months.length >= 12) return "1년 내내";
  const set = new Set(months);
  const starts = months.filter((month) => !set.has(prevMonth(month)));
  return starts.map((first) => {
    let last = first;
    while (set.has(nextMonth(last)) && nextMonth(last) !== first) last = nextMonth(last);
    return first === last ? `${first}월` : `${first}~${last}월`;
  }).join(" · ");
}

export type CompetitionLevel = "very-low" | "low" | "mid" | "high" | "very-high";
export const COMPETITION_LABELS: Record<CompetitionLevel, string> = {
  "very-low": "매우 낮음",
  low: "낮음",
  mid: "보통",
  high: "높음",
  "very-high": "매우 높음"
};

// 상품 경쟁강도 = 네이버 쇼핑 상품 수 ÷ 월간 검색수(낮을수록 찾는 사람에 비해 파는 상품이 적음 = 들어가기 좋음).
export function productCompetition(products: number | null | undefined, searches: number | null | undefined) {
  if (!products || !searches) return null;
  const ratio = Math.round((products / searches) * 100) / 100;
  const level: CompetitionLevel = ratio < 0.5 ? "very-low" : ratio < 1.5 ? "low" : ratio < 5 ? "mid" : ratio < 15 ? "high" : "very-high";
  return { ratio, level, label: COMPETITION_LABELS[level] };
}

// 콘텐츠 경쟁강도 = 블로그(카페) 글 수 ÷ 월간 검색수
export function contentCompetition(documents: number | null | undefined, searches: number | null | undefined) {
  if (documents === null || documents === undefined || !searches) return null;
  const ratio = Math.round((documents / searches) * 100) / 100;
  const level: CompetitionLevel = ratio < 0.3 ? "very-low" : ratio < 1 ? "low" : ratio < 3 ? "mid" : ratio < 10 ? "high" : "very-high";
  return { ratio, level, label: COMPETITION_LABELS[level] };
}

// 네이버 검색광고 경쟁 정도(compIdx) → 화면 단계
export function adCompetitionLevel(compIdx: string | null | undefined): CompetitionLevel | null {
  if (compIdx === "낮음") return "low";
  if (compIdx === "중간") return "mid";
  if (compIdx === "높음") return "high";
  return null;
}

export const AGE_GROUP_LABELS: Record<string, string> = { "10": "10대", "20": "20대", "30": "30대", "40": "40대", "50": "50대", "60": "60대 이상" };

// 성별·연령 그룹 비율 합 → %(소수 첫째 자리, 합이 100이 되게 마지막 칸에서 맞춤)
export function shareOf(totals: Array<[string, number]>): Array<{ group: string; share: number }> {
  const sum = totals.reduce((acc, [, value]) => acc + Math.max(0, value), 0);
  if (sum <= 0) return [];
  const rows = totals.map(([group, value]) => ({ group, share: Math.round((Math.max(0, value) / sum) * 1000) / 10 }));
  const drift = Math.round((100 - rows.reduce((acc, row) => acc + row.share, 0)) * 10) / 10;
  if (drift !== 0 && rows.length > 0) {
    const biggest = rows.reduce((best, row) => (row.share > best.share ? row : best), rows[0]);
    biggest.share = Math.round((biggest.share + drift) * 10) / 10;
  }
  return rows;
}

// 지난달까지 n개월의 시작일·끝일(한국 날짜 기준 'YYYY-MM-DD')과 달 목록
export function trailingMonths(now: Date, count: number) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const end = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), 0));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (count - 1), 1));
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const months: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1));
    months.push(date.toISOString().slice(0, 7));
  }
  return { startDate: day(start), endDate: day(end), months };
}

// 한국 날짜(YYYY-MM-DD)와 그날 0시(UTC ISO) — 하루 한도 세기용
export function seoulDayStart(now: Date) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const day = kst.toISOString().slice(0, 10);
  return { day, startIso: new Date(Date.parse(`${day}T00:00:00Z`) - 9 * 60 * 60 * 1000).toISOString() };
}

// 셀러 회원(카카오 1초 회원가입)

// 잠금 설정(관리자 > 셀러 회원 · content_settings seller_gate)
// 2026-12-19 네 번째 요청("로그인 전에는 가격이 안 보이고, 키워드 분석·백과사전도 못 보게. 입점도 회원가입하고 신청")부터
// 네 가지 모두 기본 켬. 2026-12-20부터 아이디·비밀번호 일반 회원가입(seller-account.ts)이 있어 회원 표(046)만 있으면 누구나
// 가입·로그인할 수 있으므로 잠금이 바로 걸립니다(sellerAccess — 카카오 키와 상관없이). 표가 없으면(046 전 DB) 잠그지 않습니다.
export type SellerGateSettings = {
  // 가격(공급가)을 로그인한 회원(+ 관리자·공급사 계정)에게만
  prices: boolean;
  // 키워드 분석을 로그인한 회원에게만
  keyword: boolean;
  // 백과사전(농축수산·건강식품)을 로그인한 회원에게만
  encyclopedia: boolean;
  // 입점 신청을 회원가입 뒤에만
  partner: boolean;
  // 격주 추천 TOP 10(/pick)을 로그인한 회원에게만(2026-12-26 관리자 요청 "TOP 10은 회원 가입한 사람만 — 가입 유도").
  // 이 칸이 없는 예전 저장 값(v 2)은 기본값(켬)으로 봅니다.
  picks: boolean;
};
export const DEFAULT_SELLER_GATE: SellerGateSettings = { prices: true, keyword: true, encyclopedia: true, partner: true, picks: true };
/** 저장된 잠금 설정의 판(v). 2026-12-19 네 번째 요청 전에 저장한 설정(v 없음 — 가격 잠금 기본 꺼짐 때)은 새 기본으로 봅니다. */
export const SELLER_GATE_VERSION = 2;

/** 화면·관리자 입력을 다섯 칸으로(모르는 칸은 기본값) */
export function cleanSellerGate(input: unknown): SellerGateSettings {
  const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const flag = (key: keyof SellerGateSettings) => (typeof value[key] === "boolean" ? (value[key] as boolean) : DEFAULT_SELLER_GATE[key]);
  return { prices: flag("prices"), keyword: flag("keyword"), encyclopedia: flag("encyclopedia"), partner: flag("partner"), picks: flag("picks") };
}

/** DB에 저장된 값 → 잠금 설정(예전 판이면 새 기본) */
export function storedSellerGate(input: unknown): SellerGateSettings {
  const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return value.v === SELLER_GATE_VERSION ? cleanSellerGate(value) : { ...DEFAULT_SELLER_GATE };
}

export type SellerMeView = {
  id: string;
  // 가입 방법: "local" 아이디·비밀번호(2026-12-20 일반 회원가입) · "kakao" 카카오 간편 가입
  provider: string;
  // 아이디(아이디 가입 회원만)
  username: string | null;
  name: string | null;
  nickname: string | null;
  email: string | null;
  phone: string | null;
  profileImage: string | null;
  // 관리자가 만든 임시 비밀번호로 들어왔으면 true(내 정보에서 새 비밀번호로 바꾸라고 안내)
  tempPassword: boolean;
  // 가입 마무리(필수 동의) 전이면 false — 그 전에는 로그인하지 않은 것으로 봅니다.
  consented: boolean;
  marketingAgreed: boolean;
  channelRelation: string | null;
  createdAt: string;
};

export type SellerStatusView = {
  // 아이디·비밀번호 회원가입·로그인을 쓸 수 있는지(회원 표가 있으면 true — 046 전 DB만 false)
  signupReady: boolean;
  // 카카오 로그인 키가 서버에 있는지(있을 때만 가입 창에 '카카오로 간편 가입' 버튼)
  kakaoReady: boolean;
  gate: SellerGateSettings;
  member: SellerMeView | null;
  // 관리자·공급사 계정으로 들어온 경우(가격·키워드 분석을 그대로 씀)
  staff: "admin" | "supplier" | null;
  // 두고푸드 카카오톡 채널 친구 추가 주소(있을 때만)
  channelUrl: string | null;
  // 이 화면 사람이 가격을 볼 수 있는지 · 키워드 분석을 쓸 수 있는지 · 백과사전을 볼 수 있는지 · 입점 신청을 할 수 있는지 ·
  // 격주 추천 TOP 10을 볼 수 있는지(예전 서버 응답에는 없음 — 화면은 없으면 볼 수 있는 것으로)
  canSeePrices: boolean;
  canUseKeyword: boolean;
  canReadEncyclopedia: boolean;
  canApplyPartner: boolean;
  canSeePicks?: boolean;
};

export const SELLER_MEMBER_STATUSES = ["active", "blocked", "withdrawn"] as const;
export type SellerMemberStatus = (typeof SELLER_MEMBER_STATUSES)[number];
export const SELLER_MEMBER_STATUS_LABELS: Record<SellerMemberStatus, string> = { active: "이용 중", blocked: "이용 막음", withdrawn: "탈퇴" };

export type SellerAdminMember = {
  id: string;
  provider: string;
  // 아이디(아이디 가입 회원만)
  username: string | null;
  nickname: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  gender: string | null;
  ageRange: string | null;
  status: SellerMemberStatus;
  consented: boolean;
  marketingAgreed: boolean;
  marketingAgreedAt: string | null;
  channelRelation: string | null;
  memo: string | null;
  loginCount: number;
  lastLoginAt: string | null;
  keywordCount: number;
  lastKeywordAt: string | null;
  createdAt: string;
  // 가입·최근 접속 지역(접속 IP·Vercel 위치 머리글, 2026-12-21) — 예전 응답·이 기능 전 가입 회원은 비어 있음
  geo?: SellerMemberGeo;
  // 관리자가 초기화한 임시 비밀번호를 아직 바꾸지 않은 아이디 회원(2026-12-24) — 예전 응답은 비어 있음
  tempPassword?: boolean;
};

// 카카오톡 채널 웹훅을 받은 기록(2026-12-20 — 관리자 '셀러 회원' 카카오 칸의 '마지막 알림'). 회원 번호는 남기지 않습니다.
export type KakaoChannelWebhookStatus = {
  count: number;
  added: number;
  blocked: number;
  // 그중 두고푸드 회원과 이어진 알림 수(채널 상태 동의를 한 카카오 회원)
  matched: number;
  lastAt: string | null;
  lastEvent: "added" | "blocked" | null;
};

// 연결 해제 웹훅(2026-12-21) 한 건을 어떻게 처리했는지:
//   withdrawn = 카카오에 다시 물어 정말 끊긴 것을 확인하고 두고푸드에서도 탈퇴 처리 · linked = 카카오에서는 아직 이어져 있음(웹훅 테스트 등 — 그대로 둠)
//   no-member = 그 카카오 회원이 두고푸드 회원이 아님(또는 이미 탈퇴) · unverified = 카카오에 확인하지 못해 로그인만 끝냄
export type KakaoUnlinkResult = "withdrawn" | "linked" | "no-member" | "unverified";
export type KakaoUnlinkWebhookStatus = {
  count: number;
  withdrawn: number;
  linked: number;
  noMember: number;
  unverified: number;
  lastAt: string | null;
  lastResult: KakaoUnlinkResult | null;
};

// 관리자 '채널 친구 다시 확인'(어드민 키로 카카오에 다시 물음) 결과
export type SellerChannelRefreshView = {
  // 카카오로 가입한 회원(탈퇴 제외) 수 · 카카오가 관계를 알려 준 회원 수
  members: number;
  checked: number;
  added: number;
  blocked: number;
  none: number;
  // 예전에 적어 둔 관계와 달라 고친 회원 수 · 카카오가 알려 주지 않은 회원 수(채널 상태 동의를 하지 않은 회원 등)
  changed: number;
  unknown: number;
  checkedAt: string;
};

// kakao = 이용 중인 카카오 가입 회원 · channel = 이용 중이면서 두고푸드 카카오톡 채널 친구(가입할 때 동의 화면에서 추가 · 나중에 추가)
// channelKnown = 이용 중인 카카오 회원 중 채널 관계(친구·차단·아님)를 카카오에서 읽은 회원 — 0이면 앱에 채널이 아직 연결되지 않은 것(2026-12-21)
export type SellerMemberCounts = { all: number; active: number; blocked: number; withdrawn: number; marketing: number; today: number; pending: number; kakao: number; channel: number; channelKnown: number };

// 관리자 회원 목록 '가입 방법' 거르기(2026-12-24 "카카오 로그인과 일반 회원을 분류할 수 있는 장치") — 카카오 1초 가입 / 아이디·비밀번호 가입
export type SellerProviderFilter = "all" | "kakao" | "local";
export const SELLER_PROVIDER_FILTERS: SellerProviderFilter[] = ["all", "kakao", "local"];

export type SellerAdminListView = {
  ready: boolean;
  members: SellerAdminMember[];
  total: number;
  page: number;
  size: number;
  // 위 숫자 카드용 — 가입 방법·상태 탭과 상관없이 늘 전체
  counts: SellerMemberCounts;
  // 가입 방법 거르기(2026-12-24): 지금 고른 가입 방법 · 지금 상태 탭 안에서 가입 방법마다 회원 수 · 지금 가입 방법 안에서 상태 탭마다 회원 수
  provider?: SellerProviderFilter;
  providerCounts?: Record<SellerProviderFilter, number>;
  tabCounts?: SellerMemberCounts;
  gate: SellerGateSettings;
  kakao: {
    ready: boolean;
    missing: string[];
    redirectUri: string | null;
    // 채널 프로필 ID를 넣었는지 · 그 값(공개 값 '_abcd' — 채널 URL에 그대로 보임)
    channel: boolean;
    channelId: string | null;
    adminKey: boolean;
    // 카카오톡 채널 웹훅 주소([앱] > [웹훅] > [카카오톡 채널 웹훅]에 넣을 값)와 받은 기록
    webhookUrl: string | null;
    webhook: KakaoChannelWebhookStatus | null;
    // 연결 해제 웹훅 주소([앱] > [웹훅] > [연결 해제 웹훅]에 넣을 값)와 받은 기록(2026-12-21)
    unlinkWebhookUrl: string | null;
    unlinkWebhook: KakaoUnlinkWebhookStatus | null;
  };
  popular: Array<{ keyword: string; count: number }>;
  // 가입 지역별 회원 수(2026-12-21) — unknown = 가입 지역 기록이 없는 회원
  geo?: SellerGeoSummary;
};

// 전화번호 모양: 카카오는 "+82 10-1234-5678"로 줌 → "010-1234-5678"
export function koreanPhone(value: string | null | undefined): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const local = text.replace(/^\+82\s*/, "0").replace(/[^\d-]/g, "");
  const digits = local.replace(/-/g, "");
  if (/^01\d{8,9}$/.test(digits)) return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}` : `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  return local || null;
}

// 로그인 뒤 돌아갈 주소: 이 사이트 안 경로만(다른 사이트로 보내지 않게)
export function safeReturnPath(value: unknown, fallback = "/keyword"): string {
  const text = String(value ?? "").trim();
  if (!text.startsWith("/") || text.startsWith("//") || text.startsWith("/\\") || text.length > 300) return fallback;
  if (/[\u0000-\u001f]/.test(text)) return fallback;
  if (text.startsWith("/api/") || text.startsWith("/admin") || text.startsWith("/supplier")) return fallback;
  return text;
}
