// 발주오라 동기화 화면 '동기화' 칸 머리의 마지막 동기화 시각(2026-12-02, services/baljuora-sync-times.ts — 마이그레이션 없음).
// - 읽기(비교)만으로는 동기화 시각이 생기지 않음
// - 발주오라 → DB센터: 발주오라 값 가져오기(/admin/pull)가 상품을 맞추면 적고, 동기화 칸이 반영을 마치면(바꿀 것이 없어도) POST /admin/sync-times/pull
// - DB센터 → 발주오라: 끝난 보내기 작업 · 상품 동기화 회차(보낼 것이 없었던 회차 포함) · 전체 동기화(양쪽) — 실패로 끝난 회차는 세지 않음
// - 개요(/admin/overview)에도 같은 값, 기록은 공개 단가표 바뀜 표시를 올리지 않음, 로그인 없으면 401
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BaljuoraProductSnapshot } from "@repo/shared/baljuora-sync";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "baljuora-sync-times-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const TREE = [{ id: "bj-farm", name: "🥕 농산", children: [] }];

function snapshot(partial: Partial<BaljuoraProductSnapshot> & { id: string }): BaljuoraProductSnapshot {
  return { kind: "product", code: null, name: "", supplyPrice: null, consumerPrice: null, purchaseCost: null, imageUrls: [], isVisible: true, isSoldOut: false, updatedAt: "2026-12-01T00:00:00Z", ...partial };
}

const APPLE = snapshot({ id: "bj-st-1", code: "ST-001", name: "시각 사과 5kg", supplyPrice: 26000, groupPrice: 24000, purchaseCost: 20000, categoryIds: ["bj-farm"], imageUrls: ["https://doogo.test/st.jpg"] });

describe("동기화 칸 머리: 마지막 동기화 시각", () => {
  beforeAll(async () => {
    await applyMigrations();
    await executeSql("INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES ('st-1', 'ST-001', '시각 사과 5kg', 'https://doogo.test/st.jpg', '봄날농원', 20000, 24000, 26000, NULL, 'autonomous', 'domestic', 'cat-domestic-farm', 1, 0, 1, 1)");
  });

  beforeEach(async () => {
    await resetDatabase();
    // 이 파일만 쓰는 임시 DB: 시험마다 발주오라 작업·기록을 비움(resetDatabase는 이 표를 비우지 않음)
    await executeSql("DELETE FROM baljuora_sync_jobs");
    await executeSql("DELETE FROM baljuora_sync_store");
    await executeSql("DELETE FROM external_product_links");
  });

  async function adminToken() {
    const user = await signUpAndGetToken(app);
    await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
    return user.token;
  }

  async function call<T>(admin: string, path: string, method = "GET", body?: unknown) {
    const res = await fetchWithAuth(app, admin, `/api/baljuora${path}`, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
    if (!parsed.ok) throw new Error(`${path}: ${parsed.error?.message}`);
    return parsed.data;
  }

  async function runner(path: string, body?: unknown) {
    const init: RequestInit = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) };
    const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${path}`, init));
    expect(res.status).toBe(200);
  }

  async function compare(admin: string, snapshots: BaljuoraProductSnapshot[]) {
    const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "compare" });
    await runner(`${created.code}/results`, { final: true, categories: TREE, group: { id: "grp-1", name: "황금농부 수강생" }, snapshots });
  }

  async function writeStore(key: string, value: unknown) {
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt", [key, JSON.stringify(value), new Date().toISOString()]);
  }

  const times = (admin: string) => call<{ push: string | null; pull: string | null }>(admin, "/admin/sync-times");
  const ms = (value: string | null) => (value ? Date.parse(value) : 0);

  it("읽기만 하면 없음 → 가져오기·보내기 작업이 끝나면 방향마다 그 시각 · 개요에도 같은 값", async () => {
    const admin = await adminToken();
    expect(await times(admin)).toEqual({ push: null, pull: null });
    await compare(admin, [APPLE]);
    expect(await times(admin)).toEqual({ push: null, pull: null });

    // 발주오라 → DB센터: 발주오라에서 공급가를 바꾼 뒤 가져오기
    await compare(admin, [{ ...APPLE, supplyPrice: 27000 }]);
    const beforePull = Date.now();
    const pulled = await call<{ updated: number }>(admin, "/admin/pull", "POST", { productIds: ["st-1"], onlyPulled: true });
    expect(pulled.updated).toBe(1);
    const afterPull = await times(admin);
    expect(afterPull.push).toBeNull();
    expect(ms(afterPull.pull)).toBeGreaterThanOrEqual(beforePull - 1000);

    // DB센터 → 발주오라: 보내기 작업 → 책갈피 결과 → 끝난 시각
    await executeSql("UPDATE products SET generalPrice = 28000 WHERE id = 'st-1'");
    await compare(admin, [{ ...APPLE, supplyPrice: 27000 }]);
    const push = await call<{ job: { id: string }; code: string }>(admin, "/admin/jobs", "POST", { type: "push", productIds: ["st-1"] });
    await runner(push.code);
    await runner(`${push.code}/results`, { final: true, items: [{ productId: "st-1", ok: true, applied: ["supplyPrice"], snapshot: { ...APPLE, supplyPrice: 28000 } }] });
    const job = await executeSql("SELECT status, finishedAt FROM baljuora_sync_jobs WHERE id = ?", [push.job.id]);
    expect(job.rows[0]?.status).toBe("done");
    const afterPush = await times(admin);
    expect(afterPush.push).toBe(new Date(String(job.rows[0]?.finishedAt)).toISOString());
    expect(afterPush.pull).toBe(afterPull.pull);

    const overview = await call<{ syncTimes: { push: string | null; pull: string | null } }>(admin, "/admin/overview");
    expect(overview.syncTimes).toEqual(afterPush);
  });

  it("상품 동기화 회차(보낼 것 없음 포함)·전체 동기화·발주오라와 똑같이 맞추기도 세고, 실패로 끝난 회차는 세지 않아요", async () => {
    const admin = await adminToken();
    // 상품 동기화: 비교 뒤 보낼 것이 없어 끝난 회차 → DB센터 → 발주오라
    await writeStore("ops_sync", { orders: { run: null, last: null }, products: { run: null, last: { finishedAt: "2026-12-01T01:00:00.000Z", nothing: true, error: null } }, all: { run: null, last: null } });
    // 전체 동기화가 실패로 끝남 → 세지 않음
    await writeStore("ops_full_sync", { run: null, last: { finishedAt: "2026-12-01T05:00:00.000Z", error: "발주오라 값을 다 읽지 못했어요" } });
    // 발주오라와 똑같이 맞추기 → 발주오라 → DB센터 (SQLite 형식도 읽음)
    await writeStore("align_all", { run: null, last: { finishedAt: "2026-11-30 09:05:00" } });
    expect(await times(admin)).toEqual({ push: "2026-12-01T01:00:00.000Z", pull: "2026-11-30T09:05:00.000Z" });

    // 전체 동기화가 끝나면 양쪽 다
    await writeStore("ops_full_sync", { run: null, last: { finishedAt: "2026-12-02T00:30:00.000Z", error: null } });
    expect(await times(admin)).toEqual({ push: "2026-12-02T00:30:00.000Z", pull: "2026-12-02T00:30:00.000Z" });

    // 카테고리 맞추기가 더 늦으면 발주오라 → DB센터는 그 시각
    await writeStore("category_align", { run: null, last: { startedAt: "2026-12-02T01:00:00.000Z", finishedAt: "2026-12-02T01:02:00.000Z" } });
    expect((await times(admin)).pull).toBe("2026-12-02T01:02:00.000Z");
  });

  it("동기화 칸 반영 끝(바꿀 것 없음) 기록 · 공개 단가표 바뀜 표시는 그대로 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    await writeStore("catalog_revision", "rev-before");
    const before = Date.now();
    const marked = await call<{ push: string | null; pull: string | null }>(admin, "/admin/sync-times/pull", "POST");
    expect(ms(marked.pull)).toBeGreaterThanOrEqual(before - 1000);
    expect(marked.push).toBeNull();
    const revision = await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'catalog_revision'");
    expect(revision.rows[0]?.value).toBe(JSON.stringify("rev-before"));

    const anonymousGet = await app.fetch(new Request("http://localhost/api/baljuora/admin/sync-times"));
    expect(anonymousGet.status).toBe(401);
    const anonymousPost = await app.fetch(new Request("http://localhost/api/baljuora/admin/sync-times/pull", { method: "POST" }));
    expect(anonymousPost.status).toBe(401);
  });
});
