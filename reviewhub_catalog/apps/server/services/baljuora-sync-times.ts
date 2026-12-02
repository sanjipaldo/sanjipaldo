// 발주오라 동기화 화면 '동기화' 칸 머리의 마지막 동기화 시각(2026-12-02 관리자 요청 "최근에 몇월 몇일날 DB센터에서 > 발주오라에 넘겼는지 …
// 반대로도, 발주오라에서 > 이쪽으로 넘어가는 것 몇월 몇시에 동기화했는지"). 마이그레이션 없음: 이미 있는 기록(발주오라 작업 표·baljuora_sync_store)에서
// 방향마다 가장 늦은 시각을 고릅니다. 그래서 배포 직후에도 예전 동기화 시각이 바로 보입니다.
//   DB센터 → 발주오라(push): 끝난 보내기 작업(상품·카테고리·묶음상품 — 동기화 칸·운영 홈·동기화 화면 어디서든)
//                           · 상품 동기화 회차(동기화 칸 DB센터 → 발주오라도 같은 흐름 — 보낼 것이 없었던 회차 포함) · 전체 동기화
//   발주오라 → DB센터(pull): 발주오라 값 가져오기(pullFromBaljuora — 동기화 칸·목록 탭·전체 동기화 반영·아침 동기화가 부름, last_pull_sync)
//                           · 동기화 칸 반영 끝(바꿀 것이 없었던 회차 포함, POST /admin/sync-times/pull) · 전체 동기화
//                           · 발주오라와 똑같이 맞추기(상품 수 align_all · 카테고리 category_align) · 예전 아침 동기화(daily_sync)
// 실패로 끝난 회차(error)는 세지 않습니다.
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../_core/db";
import { baljuoraSyncJobs, baljuoraSyncStore } from "../db/schema";

export const STORE_LAST_PULL = "last_pull_sync";

export type BaljuoraSyncTimes = { push: string | null; pull: string | null };
type LastPull = { at: string; source: "pull" | "simple" };
type Finished = { finishedAt?: unknown; error?: unknown } | null | undefined;

const STORE_KEYS = [STORE_LAST_PULL, "ops_sync", "ops_full_sync", "align_all", "category_align", "daily_sync"];

// 서버 시각(ISO 또는 SQLite 형식 "YYYY-MM-DD HH:MM:SS", UTC) → ms
function timeOf(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isFinite(ms) ? ms : null;
}

function latest(values: unknown[]) {
  let best: number | null = null;
  for (const value of values) {
    const ms = timeOf(value);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best === null ? null : new Date(best).toISOString();
}

// 끝난 회차 요약 → 끝난 시각(실패로 끝났으면 없음)
function finishedOk(summary: Finished) {
  if (!summary || typeof summary !== "object") return null;
  if (typeof summary.error === "string" && summary.error) return null;
  return summary.finishedAt;
}

function parse(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export async function getBaljuoraSyncTimes(): Promise<BaljuoraSyncTimes> {
  try {
    const db = getDb();
    const [pushJob, rows] = await Promise.all([
      db.select({ finishedAt: baljuoraSyncJobs.finishedAt }).from(baljuoraSyncJobs)
        .where(and(eq(baljuoraSyncJobs.type, "push"), eq(baljuoraSyncJobs.status, "done")))
        .orderBy(desc(baljuoraSyncJobs.finishedAt)).limit(1),
      db.select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(inArray(baljuoraSyncStore.key, STORE_KEYS))
    ]);
    const store = new Map(rows.map((row) => [row.key, parse(row.value)]));
    const ops = store.get("ops_sync") as { products?: { last?: Finished } } | null;
    const full = finishedOk((store.get("ops_full_sync") as { last?: Finished } | null)?.last);
    const lastPull = store.get(STORE_LAST_PULL) as Partial<LastPull> | null;
    return {
      push: latest([pushJob[0]?.finishedAt, finishedOk(ops?.products?.last), full]),
      pull: latest([
        lastPull?.at,
        full,
        finishedOk((store.get("align_all") as { last?: Finished } | null)?.last),
        finishedOk((store.get("category_align") as { last?: Finished } | null)?.last),
        finishedOk((store.get("daily_sync") as { last?: Finished } | null)?.last)
      ])
    };
  } catch {
    // 034 전 DB 등: 시각을 못 읽어도 동기화 화면은 그대로 열리게
    return { push: null, pull: null };
  }
}

// 발주오라 → DB센터를 맞춘 때를 적습니다(pullFromBaljuora 끝·동기화 칸 반영 끝). 적지 못해도 가져오기는 그대로 성공으로 둡니다.
export async function recordBaljuoraPull(source: LastPull["source"]) {
  const at = new Date().toISOString();
  try {
    const value = JSON.stringify({ at, source } satisfies LastPull);
    await getDb().insert(baljuoraSyncStore).values({ key: STORE_LAST_PULL, value, updatedAt: at })
      .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt: at } });
  } catch {
    // 기록용 — 무시
  }
  return at;
}
