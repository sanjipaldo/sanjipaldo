// 동기화 취소 표시(2026-12-05 관리자 요청 "동기화가 작동이 안 되면 동기화 취소가 있거나, 동기화하고 있는 도중에 동기화 취소 버튼이 생기게 —
// 발주오라에서 책갈피가 돌 때 오른쪽 아래에서도 쉽게 동기화 취소").
//
// 운영 홈 주문·상품·전체 동기화는 단계마다 붙잡을 것이 다릅니다:
//   기다림·읽기(판매·비교 작업) · 보내기(보내기 작업) → 그 작업을 '취소'로 바꿈(발주오라 창은 다음 진행·결과 요청에서 409로 멈춤)
//   전체 동기화가 DB센터에 반영하는 중 · 보내기 작업을 만들기 전(이어 가기) → 작업이 없어 회차에 '취소 표시'를 남김:
//     반영(applyFor)은 다음 묶음 전에 보고 멈추고, 이어 가기(/runner/:code/next·운영 홈 '이어서')·보내기 작업 만들기는 409로 거절합니다.
// 취소 표시는 baljuora_sync_store `ops_cancel` = { orders?, products?, full? }에 따로 둡니다 — 반영하는 요청이 회차 기록(ops_full_sync)을
// 통째로 다시 써도 지워지지 않게. id는 그 회차의 첫 작업 id(주문 = 판매 작업, 상품·전체 = 비교 작업)라 새 회차를 시작하면 저절로 풀립니다.
// 이미 DB센터에 반영한 것(취소 전까지)·발주오라에 보낸 것은 되돌리지 않습니다(취소 = 남은 일을 하지 않음).
// 이 파일은 회차 기록(baljuora-ops-sync·baljuora-full-sync)을 읽지 않습니다 — 그 둘이 이 파일을 불러 쓰므로(서로 부르면 순환).
import { and, eq, inArray } from "drizzle-orm";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncJobs } from "../db/schema";
import { readSyncStore, writeSyncStore } from "./baljuora-sync";

export const STORE_CANCEL = "ops_cancel";

export type SyncCancelKind = "orders" | "products" | "full";
// from: 누른 곳(운영 홈 · 발주오라 창 오른쪽 아래) · phase: 누를 때 단계(waiting·reading·applying·linking·sending)
export type SyncCancelMark = { id: string; at: string; by: string | null; from: "admin" | "runner"; phase: string };
type CancelStore = Partial<Record<SyncCancelKind, SyncCancelMark | null>>;

export const SYNC_CANCEL_LABELS: Record<SyncCancelKind, string> = { orders: "주문 동기화", products: "상품 동기화", full: "전체 동기화" };

export async function readCancelMarks(): Promise<CancelStore> {
  const store = await readSyncStore<CancelStore | null>(STORE_CANCEL, null);
  return store && typeof store === "object" ? store : {};
}

/** 그 회차(runId)에 남긴 취소 표시(없으면 null). */
export async function cancelMarkFor(kind: SyncCancelKind, runId: string | null | undefined): Promise<SyncCancelMark | null> {
  if (!runId) return null;
  const mark = (await readCancelMarks())[kind];
  return mark && mark.id === runId ? mark : null;
}

export async function writeCancelMark(kind: SyncCancelKind, mark: SyncCancelMark) {
  const store = await readCancelMarks();
  store[kind] = mark;
  await writeSyncStore(STORE_CANCEL, store);
}

export function cancelledError(kind: SyncCancelKind, mark: Pick<SyncCancelMark, "from">) {
  const where = mark.from === "runner" ? "발주오라 창에서" : "DB센터 운영 홈에서";
  return new DatabaseError("DATABASE_QUERY_FAILED", `${where} 취소한 ${SYNC_CANCEL_LABELS[kind]}예요. 이어서 하지 않았어요.`, 409);
}

/** 이어 가기·반영·보내기 작업 만들기 전에: 그 회차를 취소했으면 409. */
export async function assertNotCancelled(kind: SyncCancelKind, runId: string | null | undefined) {
  const mark = await cancelMarkFor(kind, runId);
  if (mark) throw cancelledError(kind, mark);
}

/** 기다리거나 진행 중인 작업이면 '취소'로 바꿉니다(바꿨으면 true). 끝난 작업은 그대로. */
export async function cancelJobIfActive(jobId: string | null | undefined): Promise<boolean> {
  if (!jobId) return false;
  const rows = await getDb().update(baljuoraSyncJobs)
    .set({ status: "cancelled", finishedAt: new Date().toISOString() })
    .where(and(eq(baljuoraSyncJobs.id, jobId), inArray(baljuoraSyncJobs.status, ["waiting", "running"])))
    .returning({ id: baljuoraSyncJobs.id });
  return rows.length > 0;
}

export function logCancel(data: Record<string, unknown>) {
  console.info(`[baljuora-sync] cancel ${JSON.stringify(data)}`);
}
