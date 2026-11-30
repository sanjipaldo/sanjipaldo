// 옵션 묶음 관리의 발주오라 묶음상품 작업(2026-11-30): '발주오라 묶음 읽고 비교'(비교 작업 + 묶음상품 모두 읽기)와
// '발주오라로 보내기'(묶음상품만 보내는 작업). 둘 다 발주오라 관리자 창에서 책갈피를 한 번 누릅니다(서버는 발주오라에 대신 로그인하지 않음).
import { DatabaseError } from "../_core/db";
import { readBundleSnapshots } from "./baljuora-bundles";
import { assertNothingRunning } from "./baljuora-ops-sync";
import { createBaljuoraJob } from "./baljuora-sync";

/** 발주오라 상품(연결 확인)과 묶음상품(묶음마다 든 상품까지)을 모두 읽는 비교 작업 — 판매·매출처는 읽지 않습니다. */
export async function startBundleRead(createdBy: string | null) {
  await assertNothingRunning();
  const created = await createBaljuoraJob({ type: "compare", sales: false, bundles: "all" }, createdBy);
  return { job: created.job, code: created.code, consoleUrl: created.consoleUrl };
}

/**
 * 저장한 묶음을 발주오라 묶음상품으로 보냅니다: 발주오라에 없는 묶음 새로 등록 + DB센터에서 바꾼 연결 묶음 고치기(저절로),
 * adopt = DB센터대로 발주오라 묶음 바꾸기(처음부터 다르거나 발주오라에서 바꾼 묶음), create = 다른 발주오라 묶음과 겹쳐도 새로 등록.
 * groupIds를 주면 그 묶음만. 묶음에 든 상품이 발주오라에 아직 없으면 보내지 않습니다(운영 홈 '상품 동기화'가 상품을 등록하며 함께 묶음).
 */
export async function startBundlePush(input: { groupIds?: string[] | null; adopt?: string[]; create?: string[] }, createdBy: string | null) {
  await assertNothingRunning();
  if (!await readBundleSnapshots()) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 묶음상품을 아직 읽지 않았어요. '발주오라 묶음 읽고 비교'를 먼저 해 주세요(같은 묶음을 두 번 만들지 않게).", 400);
  }
  const created = await createBaljuoraJob({
    type: "push",
    productIds: [],
    skipCategoryTree: true,
    bundles: { auto: true, groupIds: input.groupIds && input.groupIds.length > 0 ? input.groupIds : null, adopt: input.adopt ?? [], create: input.create ?? [] },
    bundlesOnly: true
  }, createdBy);
  return { job: created.job, code: created.code, consoleUrl: created.consoleUrl, counts: created.counts };
}
