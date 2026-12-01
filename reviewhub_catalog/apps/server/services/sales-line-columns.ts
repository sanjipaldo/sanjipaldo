/**
 * 판매 줄의 migration 039 칸(주문 상태·발주오라 취소·반품 요청 금액, 2026-11-29 3차)이 이 DB에 있는지.
 *
 * 마이그레이션은 운영 배포 때만 돌아(deploy/vercel/build.mjs), 운영 DB를 같이 쓰는 미리보기 서버에서는 039 전까지 칸이 없습니다.
 * drizzle은 INSERT에 표의 모든 칸을 넣으므로 칸이 없으면 판매 줄 저장이 실패합니다 — 그래서 한 번 확인해 두고
 * 칸이 없으면 예전 모양(baljuoraSalesLinesBefore039)으로 저장하고, 읽기·계산도 예전 규칙(공급가 × 취소·반품 수량)을 씁니다.
 * 같은 서버(프로세스) 안에서는 결과를 기억합니다(마이그레이션은 새 배포 = 새 서버에서만 바뀜).
 */
import { getDb } from "../_core/db";
import { baljuoraSalesLines } from "../db/schema";

let cache: boolean | null = null;

/** 039 칸이 없어서 난 오류인지(읽기 "no such column: …" · 쓰기 "table … has no column named …") */
export function isMissingSalesCsColumn(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => (text.includes("no such column") || text.includes("has no column named")) && /orderStatus|csJson|csSalesAmount|csSalesShipping|csPurchaseAmount|csPurchaseShipping/.test(text));
}

/** 039 칸이 있으면 true. 판매 줄 표가 없으면(036 전) 그 오류를 그대로 던집니다(부르는 쪽이 이미 처리). */
export async function salesCsColumnsReady(): Promise<boolean> {
  if (cache !== null) return cache;
  try {
    await getDb().select({ value: baljuoraSalesLines.csSalesAmount, status: baljuoraSalesLines.orderStatus }).from(baljuoraSalesLines).limit(1);
    cache = true;
  } catch (error) {
    if (!isMissingSalesCsColumn(error)) throw error;
    cache = false;
    console.warn("[baljuora-sales] migration 039 칸이 아직 없어 예전 규칙으로 계산해요(운영 배포 뒤 자동으로 바뀜)");
  }
  return cache;
}

// ── migration 042 칸(발주 시각 purchasedAt, 2026-12-01 '발주일 기준 주 정산') ─────────────────────────────
// 같은 이유(마이그레이션은 운영 배포 때만)로 한 번 확인해 두고, 칸이 없으면 발주 시각 없이 저장하고 공급사 정산은 예전처럼 주문일로 셉니다.
let purchaseCache: boolean | null = null;

/** 042 칸이 없어서 난 오류인지 */
export function isMissingSalesPurchaseColumn(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => (text.includes("no such column") || text.includes("has no column named")) && text.includes("purchasedAt"));
}

/** 042 칸(발주 시각)이 있으면 true. 판매 줄 표가 없으면(036 전) 그 오류를 그대로 던집니다. */
export async function salesPurchaseColumnReady(): Promise<boolean> {
  if (purchaseCache !== null) return purchaseCache;
  try {
    await getDb().select({ value: baljuoraSalesLines.purchasedAt }).from(baljuoraSalesLines).limit(1);
    purchaseCache = true;
  } catch (error) {
    if (!isMissingSalesPurchaseColumn(error)) throw error;
    purchaseCache = false;
    console.warn("[baljuora-sales] migration 042 칸(발주 시각)이 아직 없어 공급사 정산은 주문일로 셈해요(운영 배포 뒤 자동으로 바뀜)");
  }
  return purchaseCache;
}

/** 테스트용(칸을 지운 DB로 바꿀 때) */
export function resetSalesCsColumnsForTest() {
  cache = null;
  purchaseCache = null;
}
