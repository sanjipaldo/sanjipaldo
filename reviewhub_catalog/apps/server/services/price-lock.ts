// 가격 잠금(2026-12-19 관리자 요청 "가격은 로그인한 사람만"): 관리자 > 셀러 회원에서 '가격은 로그인한 회원만'을 켜면
// 로그인한 셀러 회원·관리자·공급사 계정이 아닌 사람에게는 공개 응답의 가격 칸을 0으로 바꿔 보냅니다(실제 가격은 응답에 없음).
// 화면은 응답의 pricesLocked를 보고 가격 자리에 '로그인하고 가격 보기'를 그립니다. 잠금이 꺼져 있으면 예전과 똑같습니다.
import type { ProductOptionsDetail } from "@repo/shared/product-groups";

type PriceFields = { aPrice?: number; generalPrice?: number; salePrice?: number | null; costPrice?: number };

function lockItem<T extends PriceFields>(item: T): T {
  const next = { ...item } as T & PriceFields;
  if ("aPrice" in next) next.aPrice = 0;
  if ("generalPrice" in next) next.generalPrice = 0;
  if ("salePrice" in next) next.salePrice = null;
  delete next.costPrice;
  return next;
}

type LockableProduct = PriceFields & { options?: PriceFields[] };
type LockableHistory = { oldPrice?: number; newPrice?: number };

export function lockPriceHistoryRows<T extends LockableHistory>(rows: T[]): T[] {
  return rows.map((row) => ({ ...row, oldPrice: 0, newPrice: 0 }));
}

// 공개 단가표(/api/catalog · /initial) 응답 데이터
export function lockCatalogData<T extends { products?: LockableProduct[]; priceHistory?: LockableHistory[] }>(data: T): T & { pricesLocked: true } {
  return {
    ...data,
    products: data.products?.map((product) => ({ ...lockItem(product), options: product.options?.map(lockItem) })),
    priceHistory: data.priceHistory ? lockPriceHistoryRows(data.priceHistory) : data.priceHistory,
    pricesLocked: true
  };
}

// 옵션 팝업: 최근 7일 가격 흐름을 비움(옵션 이름·묶음 안내는 그대로)
export function lockOptionsDetail(detail: ProductOptionsDetail): ProductOptionsDetail & { pricesLocked: true } {
  return { ...detail, trends: {}, pricesLocked: true };
}

// /api/catalog 응답 글자(서버가 만들어 둔 JSON)를 잠근 글자로 — 같은 버전이면 한 번만 바꿉니다.
let lockedBodyCache: { source: string; body: string } | null = null;

export function lockedCatalogBody(body: string): string {
  if (lockedBodyCache && lockedBodyCache.source === body) return lockedBodyCache.body;
  const parsed = JSON.parse(body) as { ok?: boolean; data?: Parameters<typeof lockCatalogData>[0] };
  const locked = JSON.stringify(parsed.data ? { ...parsed, data: lockCatalogData(parsed.data) } : parsed);
  lockedBodyCache = { source: body, body: locked };
  return locked;
}
