// 환불 송금 표시(2026-12-17 '환불 송금' — seller-refunds.ts)만 읽는 작은 모듈. 세금계산서 계산(baljuora-sales.ts hometaxData)이
// "DB센터에서 이미 환불(송금했어요 · 송금 안 함 = 예치금 등)한 요청"을 알아야 해서(2026-12-24) 따로 뗐어요(seller-refunds.ts는 barobill.ts를 거쳐
// baljuora-sales.ts를 다시 불러 순환이 생겨서). 저장: baljuora_sync_store "seller_refund_marks" = { 환불 건 열쇠: 표시 }.
import { eq } from "drizzle-orm";
import { getDb } from "../_core/db";
import { baljuoraSyncStore } from "../db/schema";

export const REFUND_MARKS_KEY = "seller_refund_marks";

export type StoredRefundMark = { status: "sent" | "skipped"; transferId: string | null; reason: string | null; by: string | null; at: string };

export async function readRefundMarks(): Promise<Record<string, StoredRefundMark>> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, REFUND_MARKS_KEY)).limit(1))[0];
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, StoredRefundMark> : {};
  } catch {
    return {};
  }
}

/** DB센터에서 환불로 처리한 요청인지(송금했어요 · 통장 확인 · 송금 안 함) */
export function refundMarked(mark: StoredRefundMark | undefined) {
  return mark?.status === "sent" || mark?.status === "skipped";
}
