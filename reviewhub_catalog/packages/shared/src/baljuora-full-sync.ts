// 운영 홈 '전체 동기화'(2026-11-30 관리자 요청 "주문이고 상품이고 카테고리고 배송정책이고 매출처·매입처, DB센터 <> 발주오라에서 가져올 수 있는
// 모든 것을 다 연동하는 전체 동기화(노란색) 버튼") — 서버·화면이 함께 쓰는 규칙.
//
// 한 번 읽고(발주오라 창 책갈피 한 번) 양쪽으로 맞춥니다:
//   발주오라 → DB센터: 주문·매출처·매입처(새 매입처만 공급사 관리에 등록) · 발주오라에서 바뀐 상품 칸 · 발주오라에만 있는 새 상품 ·
//                      발주오라에만 있는 카테고리·카테고리 순서·자리 · 발주오라에서 바꾼 카테고리 이름 · 배송 정책(연결·없으면 만듦)
//   DB센터 → 발주오라: DB센터에서 바뀐 상품 칸(양쪽에서 바뀐 칸은 DB센터 값) · 신규 등록 · 지운 상품 미노출·품절 ·
//                      DB센터에만 있는 카테고리 · DB센터에서 바꾼 카테고리 이름
// '처음부터 다른 값'(어느 쪽이 바꿨는지 모르는 상품 정보 칸·카테고리 이름)은 관리자가 고른 방향으로만 바꿉니다(기본: 그대로 둠).

/** 처음부터 다른 값(상품 정보 칸 · 카테고리 이름): 그대로 두기 · DB센터 값으로(발주오라에 보냄) · 발주오라 값으로(DB센터에 가져옴) */
export type FullSyncInitialPolicy = "keep" | "doogo" | "baljuora";
/** 발주오라에만 있는 새 상품을 DB센터에 넣을 때: 발주오라 도매몰 노출·품절 그대로 · 숨김으로 */
export type FullSyncImportVisibility = "baljuora" | "hidden";

export type FullSyncOptions = { initial: FullSyncInitialPolicy; importVisibility: FullSyncImportVisibility };

export const DEFAULT_FULL_SYNC_OPTIONS: FullSyncOptions = { initial: "keep", importVisibility: "baljuora" };

export const FULL_SYNC_INITIAL_LABELS: Record<FullSyncInitialPolicy, string> = {
  keep: "그대로 두기",
  doogo: "DB센터 값으로",
  baljuora: "발주오라 값으로"
};

export const FULL_SYNC_IMPORT_LABELS: Record<FullSyncImportVisibility, string> = {
  baljuora: "발주오라 노출·품절 그대로",
  hidden: "숨김으로 등록"
};

export function normalizeFullSyncOptions(input: Partial<FullSyncOptions> | null | undefined): FullSyncOptions {
  const initial = input?.initial === "doogo" || input?.initial === "baljuora" || input?.initial === "keep" ? input.initial : DEFAULT_FULL_SYNC_OPTIONS.initial;
  const importVisibility = input?.importVisibility === "hidden" || input?.importVisibility === "baljuora" ? input.importVisibility : DEFAULT_FULL_SYNC_OPTIONS.importVisibility;
  return { initial, importVisibility };
}

/**
 * 연결된 카테고리 한 쌍(DB센터 칸 ↔ 발주오라 칸)의 이름이 다를 때 어느 쪽 이름으로 맞출지.
 * agreed = 마지막으로 두 이름이 같았던 때의 이름(카테고리 이름 기준 — 비교·맞추기·보내기 때마다 같은 쌍을 적어 둠).
 *   null    = 이름이 같음(할 일 없음)
 *   "push"  = DB센터에서 바꿈 → 발주오라에 보냄(양쪽에서 바꿨으면 상품 칸처럼 DB센터 이름)
 *   "pull"  = 발주오라에서 바꿈 → DB센터에 가져옴
 *   "initial" = 기준이 없어 누가 바꿨는지 모름(관리자가 고른 방향으로만)
 */
export type CategoryNameSide = "push" | "pull" | "initial" | null;

export function categoryNameSide(doogoName: string, baljuoraName: string, agreed: string | null | undefined): CategoryNameSide {
  const doogo = doogoName.trim();
  const baljuora = baljuoraName.trim();
  if (doogo === baljuora) return null;
  if (typeof agreed !== "string") return "initial";
  const base = agreed.trim();
  if (doogo !== base) return "push";
  return baljuora !== base ? "pull" : "initial";
}

/** 처음부터 다른 이름을 고른 방향으로 맞출지(side가 initial일 때만 정책을 봄) */
export function categoryNameGoes(side: CategoryNameSide, initial: FullSyncInitialPolicy): "push" | "pull" | null {
  if (side === "push" || side === "pull") return side;
  if (side === "initial") return initial === "doogo" ? "push" : initial === "baljuora" ? "pull" : null;
  return null;
}

// ─── 진행 단계(운영 홈 진행 칸·책갈피 패널 문구) ───────────────────────────────────

export type FullSyncApplyStep = "link" | "categories" | "products" | "initial" | "imports" | "done";

export const FULL_SYNC_APPLY_STEP_LABELS: Record<FullSyncApplyStep, string> = {
  link: "이름 같은 상품 연결",
  categories: "발주오라 카테고리 반영",
  products: "발주오라에서 바뀐 상품 반영",
  initial: "처음부터 다른 칸 발주오라 값으로",
  imports: "발주오라에만 있는 상품 등록",
  done: "DB센터 반영 끝"
};

export type FullSyncApplyTotals = {
  linked: number;
  categoriesCreated: number;
  categoriesRenamed: number;
  categoriesMoved: number;
  categoriesReordered: number;
  productsUpdated: number;
  productsUnchanged: number;
  initialUpdated: number;
  imported: number;
  failed: number;
  skippedFields: number;
};

export function emptyFullSyncTotals(): FullSyncApplyTotals {
  return { linked: 0, categoriesCreated: 0, categoriesRenamed: 0, categoriesMoved: 0, categoriesReordered: 0, productsUpdated: 0, productsUnchanged: 0, initialUpdated: 0, imported: 0, failed: 0, skippedFields: 0 };
}
