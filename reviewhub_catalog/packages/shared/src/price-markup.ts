// 원가 기준 가격 자동 계산(2026-11-30 관리자 요청 "상품 등록할 때 10%·20% 버튼 — 원가 기준으로 10% = 수강생 단가, 20% = 일반공급가,
// 클릭하면 자동으로 셋팅 · 상품 일괄 변경도 같은 버튼으로 빠르게"). 상품 창(CatalogAdmin) · 일괄 변경 창 · 서버 일괄 변경이 같은 규칙을 씁니다.
// 가격 = 원가 × (100 + %) ÷ 100, 10원 단위로 올림(예: 원가 23,900원 → +10% 26,290원 · +20% 28,680원 / 23,950원 → +10% 26,350원).

/** 수강생 단가 기본 10% · 일반공급가 기본 20%(원가 기준) */
export const DEFAULT_MARKUP = { aPrice: 10, generalPrice: 20 } as const;
export type MarkupField = keyof typeof DEFAULT_MARKUP;
export const MARKUP_LABELS: Record<MarkupField, string> = { aPrice: "수강생 단가", generalPrice: "일반공급가" };
/** 고를 수 있는 %(0 초과 300 이하, 소수 첫째 자리까지) */
export const MAX_MARKUP_PERCENT = 300;

export function isValidMarkupPercent(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_MARKUP_PERCENT && Math.round(value * 10) === value * 10;
}

/** 원가에 %를 더한 가격(10원 단위 올림). 원가가 없거나 0원 이하면 null */
export function costMarkupPrice(cost: number | null | undefined, percent: number): number | null {
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost <= 0 || !isValidMarkupPercent(percent)) return null;
  // 정수로 계산(% 소수 첫째 자리까지 → ×10): 원가 × (1000 + % × 10) ÷ 10000 ÷ 10원 → 올림
  const numerator = Math.round(cost) * (1000 + Math.round(percent * 10));
  return Math.ceil(numerator / 10000) * 10;
}

/** 원가 대비 % (가격이 원가보다 얼마나 높은지, 소수 첫째 자리) — 원가가 없으면 null */
export function markupPercentOf(price: number | null | undefined, cost: number | null | undefined): number | null {
  if (typeof price !== "number" || typeof cost !== "number" || !Number.isFinite(price) || !Number.isFinite(cost) || cost <= 0 || price <= 0) return null;
  return Math.round(((price - cost) / cost) * 1000) / 10;
}
