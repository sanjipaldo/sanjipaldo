/**
 * 견적표 · 단가표 (VAT 별도)
 * 가격을 바꾸려면 이 파일의 숫자만 고치면 견적표 페이지·계산기·메일에 모두 반영돼요.
 */

export type Pkg = {
  id: string;
  group: "photo" | "video" | "combo";
  /** 견적 항목 이름 (메일·관리자 화면에 표시) */
  label: string;
  name: string;
  desc: string;
  price: number;
  /** 가격 아래 한 줄 (영상 분량 등) */
  sub?: string;
  /** 할인 문구 */
  discount?: string;
  features: string[];
  /** 강조 표시할 마지막 줄 */
  strongLast?: boolean;
  best?: boolean;
  /** 1~5회 수량 선택 가능 */
  qty?: boolean;
};

const RETOUCH = "리터칭 별도 30,000원/컷 (단체컷 50,000원/컷)";

export const PHOTO_PACKAGES: Pkg[] = [
  {
    id: "photo-half",
    group: "photo",
    label: "[사진] Half-day",
    name: "HALF-DAY",
    desc: "4시간 촬영 · 소규모 촬영에 적합",
    price: 2_000_000,
    features: ["촬영 시간 4시간", "촬영 원본 전체 제공", RETOUCH],
    strongLast: true,
    qty: true,
  },
  {
    id: "photo-one",
    group: "photo",
    label: "[사진] One-day",
    name: "ONE-DAY",
    desc: "8시간 촬영 · 대량 촬영 · 다양한 연출",
    price: 3_500_000,
    features: ["촬영 시간 8시간", "촬영 원본 전체 제공", RETOUCH],
    strongLast: true,
    qty: true,
  },
];

export const VIDEO_PACKAGES: Pkg[] = [
  {
    id: "video-half",
    group: "video",
    label: "[영상] Half-day Standard",
    name: "Standard",
    desc: "Half-day · 4시간",
    price: 2_000_000,
    sub: "15초 1편 or 5초 3종",
    features: ["촬영 시간 4시간", "컷편집 + 컬러 그레이딩", "자막 + 로고 삽입", "2회 수정 포함"],
    best: true,
  },
  {
    id: "video-one",
    group: "video",
    label: "[영상] One-day Standard",
    name: "Standard",
    desc: "One-day · 8시간",
    price: 3_500_000,
    sub: "30초 1편 or 15초 2편",
    features: ["촬영 시간 8시간", "컷편집 + 컬러 그레이딩", "자막 + 로고 삽입", "2회 수정 포함"],
  },
];

export const COMBO_HALF: Pkg[] = [
  {
    id: "combo-half-light",
    group: "combo",
    label: "[사진+영상] Half-day Light All-in-One",
    name: "Light All-in-One",
    desc: "사진 촬영 + 세로형 영상 1편",
    price: 2_500_000,
    sub: "입문용 패키지",
    features: ["영상 세로형 15초 1편 (수정 불가)", "촬영 원본 전체 제공", RETOUCH],
    strongLast: true,
    qty: true,
  },
  {
    id: "combo-half-standard",
    group: "combo",
    label: "[사진+영상] Half-day Standard All-in-One",
    name: "Standard All-in-One",
    desc: "사진 + 영상 Half-day",
    price: 3_500_000,
    discount: "50만원 할인 적용",
    features: ["영상 15초 1편 or 5초 3종", "촬영 원본 전체 제공", RETOUCH],
    strongLast: true,
    qty: true,
  },
];

export const COMBO_ONE: Pkg[] = [
  {
    id: "combo-one-standard",
    group: "combo",
    label: "[사진+영상] One-day Standard All-in-One",
    name: "Standard All-in-One",
    desc: "사진 + 영상 One-day · 하이엔드 풀패키지",
    price: 6_000_000,
    discount: "정가 7,000,000원 → 1,000,000원 할인",
    features: ["영상 30초 1편 or 15초 2편", "촬영 원본 전체 제공", RETOUCH],
    strongLast: true,
    qty: true,
    best: true,
  },
];

export const ALL_PACKAGES: Pkg[] = [...PHOTO_PACKAGES, ...VIDEO_PACKAGES, ...COMBO_HALF, ...COMBO_ONE];

export type Opt = {
  id: string;
  name: string;
  note: string;
  price: number;
  unit?: string; // 수량형 (컷/초/편/시간)
  kind: "qty" | "toggle" | "percent";
  /** percent 옵션: 계산 기준 */
  percent?: number;
  base?: "package" | "total";
};

export const OPTION_GROUPS: Array<{ title: string; items: Opt[] }> = [
  {
    title: "이미지 후반 작업",
    items: [
      { id: "retouch", name: "리터칭", note: "30,000원/컷 · 2회 수정 포함", price: 30_000, unit: "컷", kind: "qty" },
      { id: "retouch-group", name: "단체컷 리터칭", note: "50,000원/컷 · 2회 수정 포함", price: 50_000, unit: "컷", kind: "qty" },
    ],
  },
  {
    title: "누끼컷 (배경 제거)",
    items: [
      { id: "nukki-basic", name: "기본 누끼컷", note: "100,000원/컷 · 제품 정면", price: 100_000, unit: "컷", kind: "qty" },
      { id: "nukki-box", name: "단상자 누끼컷", note: "50,000원/컷 · 단상자 정면", price: 50_000, unit: "컷", kind: "qty" },
      { id: "nukki-45", name: "45도·측면 입체 누끼컷", note: "100,000원/컷", price: 100_000, unit: "컷", kind: "qty" },
      { id: "nukki-gloss", name: "유광·반사재질 누끼컷", note: "100,000원/컷", price: 100_000, unit: "컷", kind: "qty" },
      { id: "nukki-special", name: "특수재질 누끼컷", note: "150,000원/컷 · 투명·유리·홀로그램 등", price: 150_000, unit: "컷", kind: "qty" },
    ],
  },
  {
    title: "영상 추가 작업",
    items: [
      { id: "over-length", name: "분량 초과 편집", note: "100,000원/초", price: 100_000, unit: "초", kind: "qty" },
      { id: "resize", name: "포맷 리사이징", note: "가로↔세로 · 300,000원/편", price: 300_000, unit: "편", kind: "qty" },
      { id: "raw", name: "영상 원본(Raw) 제공", note: "패키지 금액의 30%", price: 0, kind: "percent", percent: 30, base: "package" },
    ],
  },
  {
    title: "기타",
    items: [
      { id: "overtime", name: "오버타임", note: "400,000원/시간", price: 400_000, unit: "시간", kind: "qty" },
      { id: "rush", name: "급행 납품", note: "7영업일 단축 시 · 총 견적의 10%", price: 0, kind: "percent", percent: 10, base: "total" },
      { id: "travel-seoul", name: "출장비 (서울권)", note: "100,000원", price: 100_000, kind: "toggle" },
      { id: "travel-gyeonggi", name: "출장비 (경기권)", note: "200,000원", price: 200_000, kind: "toggle" },
    ],
  },
];

export const ALL_OPTIONS: Opt[] = OPTION_GROUPS.flatMap((g) => g.items);

export const PHOTO_GUIDE = [
  "일반 제품 (단순 배경): 4시간 기준 약 10~15컷 촬영 가능",
  "고난이도 제품 (유광/메탈/투명): 4시간 기준 약 4~6컷 촬영 가능",
  "촬영 컷 수 제한 없음, 리터칭 컷은 브랜드 측 셀렉 기준",
];

export const VIDEO_INCLUDES = "기본 컷편집, 컬러 그레이딩, 라이선스 BGM, 자막(기본), 로고 삽입";
export const VIDEO_EXCLUDES = "※ 모션그래픽, 3D 효과, 성우 녹음, 유료 폰트는 별도 협의";

export const POLICIES = [
  { icon: "💳", title: "결제 조건", lines: ["예약금 50% 입금 시 일정 확정", "잔금 50%는 납품 후 정산", "VAT 별도"] },
  { icon: "📅", title: "납품 일정", lines: ["촬영 원본: 촬영 익일 전달", "리터칭/편집본: 약 7영업일", "데이터 보관: 납품 후 1개월"] },
  { icon: "🚫", title: "취소 규정", lines: ["7일 전: 100% 환불", "3일 전: 50% 환불", "전일/당일: 환불 불가"] },
  { icon: "©️", title: "저작권", lines: ["온라인·인쇄물·사내 용도 영구 사용 가능", "TVCF, 옥외광고, 해외 송출 시 별도 협의"] },
];

export const EXTRA_NEGOTIATION = "모델 섭외 · 헤어/메이크업 · 의상 스타일리스트 · 대형 세트/특수 장비 · 3D 제작 · 저작권 음악/폰트";

export const PRICE_NOTES = [
  "본 견적은 기획(Creative Directing) 비용이 제외된 실행 견적입니다.",
  "브랜드 측 레퍼런스와 톤앤매너를 기준으로 현장 연출 및 구현 중심으로 진행됩니다.",
  "촬영 당일 현장 참관 가능 (인원/시간 제한 없음)",
];

export type QuoteSelection = {
  packages: Record<string, number>; // id -> 수량(회)
  options: Record<string, number>; // id -> 수량 (toggle/percent는 1)
};

export type QuoteLine = { label: string; qty?: number; unit?: string; amount: number };

/** 견적 계산 (원본 견적표와 같은 규칙: 원본 제공 = 패키지 합계의 30%, 급행 = 그때까지 합계의 10%) */
export function calculateQuote(sel: QuoteSelection): { total: number; lines: QuoteLine[] } {
  const lines: QuoteLine[] = [];
  let packageTotal = 0;
  let optionTotal = 0;
  let percentTotal = 0;

  for (const p of ALL_PACKAGES) {
    const q = clampInt(sel.packages?.[p.id], 0, p.qty ? 5 : 1);
    if (q > 0) {
      const amount = p.price * q;
      packageTotal += amount;
      lines.push({ label: p.label, qty: q > 1 ? q : undefined, unit: q > 1 ? "회" : undefined, amount });
    }
  }
  for (const o of ALL_OPTIONS) {
    if (o.kind === "percent") continue;
    const q = clampInt(sel.options?.[o.id], 0, o.kind === "toggle" ? 1 : 999);
    if (q > 0) {
      const amount = o.price * q;
      optionTotal += amount;
      lines.push({ label: o.name, qty: o.kind === "qty" ? q : undefined, unit: o.unit, amount });
    }
  }
  const raw = ALL_OPTIONS.find((o) => o.id === "raw")!;
  if (clampInt(sel.options?.raw, 0, 1)) {
    const amount = Math.round((packageTotal * (raw.percent ?? 0)) / 100);
    percentTotal += amount;
    lines.push({ label: `${raw.name} (+${raw.percent}%)`, amount });
  }
  const rush = ALL_OPTIONS.find((o) => o.id === "rush")!;
  if (clampInt(sel.options?.rush, 0, 1)) {
    const base = packageTotal + optionTotal + percentTotal;
    const amount = Math.round((base * (rush.percent ?? 0)) / 100);
    percentTotal += amount;
    lines.push({ label: `${rush.name} (+${rush.percent}%)`, amount });
  }
  return { total: packageTotal + optionTotal + percentTotal, lines };
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = Math.floor(Number(v) || 0);
  return Math.max(min, Math.min(max, n));
}

export function won(n: number): string {
  return `${n.toLocaleString("ko-KR")}원`;
}
