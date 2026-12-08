// 운영 배포 때 한 번만 하는 데이터 작업(마이그레이션처럼 운영 빌드가 부름: deploy/vercel/build.mjs → run-deploy-tasks.mjs).
// 관리자가 명시적으로 요청한 1회성 작업만 넣고, 작업마다 고유한 이름(taskKey)으로 한 번만 돌립니다
// (2026-11-27 작업은 baljuora_sync_store align_all.deployTasks, 그 뒤 작업은 baljuora_sync_store `deploy_task:<이름>`).
// 실패하거나 시간 안에 못 끝내도 배포는 계속하고, 결과는 빌드 기록과 관리자 화면에 남습니다.
import { eq } from "drizzle-orm";
import { getDb } from "../_core/db";
import { baljuoraSyncStore } from "../db/schema";
import { runAlignOnDeploy } from "./baljuora-align";
import { runCategoryCleanupTask } from "./category-deploy-task";
import { runSettlementStartCleanup } from "./settlement-start-task";
import { runFeeIssuedRevertTask } from "./tax-invoice-deploy-task";
import { runSupplierPurgeTask } from "./supplier-purge";

export async function runOnce(taskKey: string, work: () => Promise<unknown>) {
  const key = `deploy_task:${taskKey}`;
  const rows = await getDb().select().from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1);
  if (rows[0]) return { task: taskKey, skipped: "already done" };
  let result: string;
  try {
    result = `done: ${JSON.stringify(await work()).slice(0, 3000)}`;
  } catch (error) {
    result = `skipped: ${error instanceof Error ? error.message.slice(0, 300) : "unknown error"}`;
  }
  const value = JSON.stringify({ at: new Date().toISOString(), result });
  await getDb().insert(baljuoraSyncStore).values({ key, value, updatedAt: new Date().toISOString() })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt: new Date().toISOString() } });
  return { task: taskKey, result };
}

export async function runDeployTasks() {
  if (process.env.VERCEL_ENV !== "production") return [{ skipped: "not a production build" }];
  return [
    // 2026-11-27 관리자 요청: 발주오라 2,998개 전체를 DB센터로 가져와 판매중·품절·미노출·전체 수를 똑같이(1차 맞추기)
    await runAlignOnDeploy({ taskKey: "2026-11-27-baljuora-align-all", maxMs: 12 * 60_000 }),
    // 2026-11-30 관리자 요청: 📦 기타(국내·해외)·💊 국내 건강식품 지우기(상품은 옮김) · 💊 건강식품 → 🚚 국내 건강식품 · 1차 순서 = 발주오라 최종 순서
    await runOnce("2026-11-30-category-cleanup", () => runCategoryCleanupTask()),
    // 2026-12-01 관리자 요청: 정산 첫 시작은 2026년 11월 — 10월(그 전) 정산 기간의 지급·수수료 상태·입금 기록 지우기(판매 줄은 그대로)
    await runOnce("2026-12-01-settlement-start-november", () => runSettlementStartCleanup()),
    // 2026-12-06 관리자 요청: 2026년 11월 매입처 판매 수수료 '발행 완료'를 잘못 누른 것 되돌리기 — 클로브·홈택스에 발행 내역이 없는 4곳만
    // 발행 전(클로브 발행 대기)으로, 대현에벤에셀(12월 1일 클로브로 실제 발행)은 그대로
    await runOnce("2026-12-06-tax-invoice-november-fee-revert", () => runFeeIssuedRevertTask()),
    // 2026-12-08 관리자 요청: 브로식당 공급사 전체 영구 삭제 + 브로식당 정산서(정산 기록·입금 기록·발급한 정산서·세금계산서 기록·발송내역 등) 전체 삭제
    // — 발주오라 주문 줄·상품은 그대로, 주문 동기화가 공급사를 다시 만들거나 정산에 다시 나오지 않게 영구 삭제 목록에 적음(supplier-purge.ts)
    await runOnce("2026-12-08-supplier-purge-broshikdang", () => runSupplierPurgeTask())
  ];
}
