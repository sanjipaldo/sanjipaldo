// 2026-12-05 관리자 요청 — "동기화가 작동이 안 되면 동기화 취소가 있거나, 동기화하고 있는 도중에 동기화 취소 버튼이 생기게 ·
// 발주오라에서 책갈피가 돌 때 오른쪽 아래에서도 쉽게 동기화 취소":
//   운영 홈 POST /api/baljuora/admin/ops-sync/cancel { kind: orders | products | full } · 발주오라 창 POST /api/baljuora/runner/:code/cancel.
//   어느 단계든 멈춤: 기다림·읽기·보내기 = 작업 취소(발주오라 창은 다음 요청에서 409) · DB센터 반영 중·보내기 작업 만들기 전 = 취소 표시(ops_cancel)로
//   반영·이어 가기·보내기 작업 만들기를 409로 거절. 이미 끝난 동기화는 409, 이미 취소한 동기화는 already.
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BaljuoraProductSnapshot } from "@repo/shared/baljuora-sync";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "baljuora-cancel-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const CATEGORY = "cat-domestic-farm";
const TREE = [
  { id: "bj-farm", name: "🥕 농산", children: [{ id: "bj-fruit", name: "과일류", children: [] }] },
  { id: "bj-sea", name: "🐟 수산", children: [] },
  { id: "bj-meat", name: "🥩 축산", children: [] },
  { id: "bj-gift", name: "🎁 선물세트", children: [] },
  { id: "bj-food", name: "🥫 식품", children: [] },
  { id: "bj-health", name: "💊 건강식품", children: [] },
  { id: "bj-ovs", name: "✈️ 해외 건강식품", children: [] }
];
const ROOT_NAMES: Record<string, string> = {
  "cat-domestic-farm": "🥕 농산",
  "cat-domestic-seafood": "🐟 수산",
  "cat-domestic-livestock": "🥩 축산",
  "cat-domestic-gift": "🎁 선물세트",
  "cat-domestic-food": "🥫 식품",
  "cat-domestic-health": "💊 건강식품",
  "cat-overseas-health": "✈️ 해외 건강식품"
};

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sync_jobs", "baljuora_sync_store", "external_product_links", "baljuora_sales_lines", "baljuora_buyers", "supplier_sales", "product_categories", "subcategories"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM products WHERE id LIKE 'cx-%' OR productCode LIKE 'CX-%'");
  for (const [id, name] of Object.entries(ROOT_NAMES)) await executeSql("UPDATE categories SET name = ? WHERE id = ?", [name, id]);
  // 처음 설치 때 들어간 예시 상품은 지운 상품으로(이 파일의 상품만 세게 — 테스트용 임시 DB)
  await executeSql("UPDATE products SET deletedAt = COALESCE(deletedAt, '2000-01-01T00:00:00.000Z'), isVisible = 0 WHERE id NOT LIKE 'cx-%'");
});

const insert = (id: string, code: string, name: string, price = 12000) => executeSql(
  "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES (?, ?, ?, NULL, '청도농원', 9000, ?, ?, NULL, 'autonomous', 'domestic', ?, 1, 0, 1, 1)",
  [id, code, name, price, price, CATEGORY]
);

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function api<T>(admin: string, path: string, method = "GET", body?: unknown) {
  const res = await fetchWithAuth(app, admin, path, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

async function runner<T>(code: string, path = "", body?: unknown) {
  const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

function snapshot(partial: Partial<BaljuoraProductSnapshot> & { id: string }): BaljuoraProductSnapshot {
  return { kind: "product", code: null, name: "", supplyPrice: 12000, consumerPrice: null, purchaseCost: 9000, groupPrice: null, imageUrls: [], isVisible: true, isSoldOut: false, updatedAt: "2026-12-05T00:00:00Z", categoryIds: ["bj-fruit"], ...partial };
}

// 동기화 화면의 일반 비교(연결·기준을 만듦)
async function compare(admin: string, snapshots: BaljuoraProductSnapshot[]) {
  const created = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
  expect(created.ok).toBe(true);
  await runner(created.data.code);
  expect((await runner(created.data.code, "/results", { final: true, categories: TREE, snapshots })).status).toBe(200);
}

type Mark = { at: string; from: "admin" | "runner"; phase: string } | null;
type Status = {
  orders: { job: { id: string; status: string } | null; cancelled: Mark };
  products: { phase: string; compareJob: { id: string; status: string } | null; pushJob: { id: string; status: string } | null; cancelled: Mark; last: unknown };
  full: { phase: string; compareJob: { id: string; status: string } | null; pushJob: { id: string; status: string } | null; apply: { startedAt: string | null } | null; cancelled: Mark; last: unknown };
};
type CancelResult = { kind: string | null; cancelled: boolean; already: boolean; phase: string; from: string; status?: string; message?: string | null };

const status = async (admin: string) => (await api<Status>(admin, "/api/baljuora/admin/ops-sync")).data;
const cancel = (admin: string, kind: string) => api<CancelResult>(admin, "/api/baljuora/admin/ops-sync/cancel", "POST", { kind });

// 상품 둘: 발주오라에서 바뀐 공급가(감귤, 반영할 것) · DB센터에서 바꾼 공급가(샤인머스캣, 보낼 것)
async function seedTwoProducts(admin: string) {
  await insert("cx-pull", "CX-PULL", "[본] 감귤 5kg");
  await insert("cx-push", "CX-PUSH", "[본] 샤인머스캣 2kg");
  await compare(admin, [snapshot({ id: "bj-pull", code: "CX-PULL", name: "[본] 감귤 5kg" }), snapshot({ id: "bj-push", code: "CX-PUSH", name: "[본] 샤인머스캣 2kg" })]);
  await executeSql("UPDATE products SET generalPrice = 13000, aPrice = 13000 WHERE id = 'cx-push'");
}
const readAgain = [snapshot({ id: "bj-pull", code: "CX-PULL", name: "[본] 감귤 5kg", supplyPrice: 12800 }), snapshot({ id: "bj-push", code: "CX-PUSH", name: "[본] 샤인머스캣 2kg" })];
const pullPrice = async () => Number(((await executeSql("SELECT generalPrice FROM products WHERE id = 'cx-pull'")).rows[0] as { generalPrice: number }).generalPrice);

describe("운영 홈 '동기화 취소' — 전체 동기화", () => {
  it("기다리는 중에 취소하면 발주오라 창이 작업을 받지 못하고, 다시 눌러도 already · 새 전체 동기화는 바로 시작돼요", async () => {
    const admin = await adminToken();
    const started = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    expect(started.status).toBe(200);
    expect((await status(admin)).full.phase).toBe("waiting");

    const res = await cancel(admin, "full");
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ kind: "full", cancelled: true, already: false, phase: "waiting", from: "admin" });
    const after = await status(admin);
    expect(after.full.phase).toBe("cancelled");
    expect(after.full.compareJob?.status).toBe("cancelled");
    expect(after.full.cancelled).toMatchObject({ from: "admin", phase: "waiting" });
    expect(after.full.last).toBeNull();
    // 발주오라 창: 작업을 받지 못하고(409) 상태 알림에도 '취소'가 돌아감 → 로그인 기다리기를 그만둠
    const claim = await runner(started.data.code);
    expect(claim.status).toBe(409);
    expect(claim.message).toContain("취소");
    expect((await runner<{ status: string }>(started.data.code, "/hello", { state: "login", version: "1.21.0" })).data.status).toBe("cancelled");
    // 다시 눌러도 오류가 아니라 already
    expect((await cancel(admin, "full")).data).toMatchObject({ cancelled: true, already: true });
    // 새 회차는 취소 표시와 상관없이 시작
    const again = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    expect(again.status).toBe(200);
    const fresh = await status(admin);
    expect(fresh.full.phase).toBe("waiting");
    expect(fresh.full.cancelled).toBeNull();
  });

  it("발주오라 창 오른쪽 아래에서 읽는 중에 취소: 그 창의 결과는 409, 운영 홈에는 '발주오라 창에서 취소'", async () => {
    const admin = await adminToken();
    await seedTwoProducts(admin);
    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    expect((await runner(started.data.code)).status).toBe(200);
    expect((await status(admin)).full.phase).toBe("reading");

    const res = await runner<CancelResult>(started.data.code, "/cancel", {});
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ kind: "full", cancelled: true, already: false, phase: "reading", from: "runner", status: "cancelled" });
    const results = await runner(started.data.code, "/results", { final: true, categories: TREE, snapshots: readAgain });
    expect(results.status).toBe(409);
    expect(results.message).toContain("취소");
    const after = await status(admin);
    expect(after.full.phase).toBe("cancelled");
    expect(after.full.cancelled).toMatchObject({ from: "runner", phase: "reading" });
    // 발주오라 값을 반영하지 않음
    expect(await pullPrice()).toBe(12000);
    // 한 번 더 누르면 already
    expect((await runner<CancelResult>(started.data.code, "/cancel", {})).data).toMatchObject({ cancelled: true, already: true });
  });

  it("다 읽고 DB센터에 반영하기 전·반영 중에 취소: /next·'이어서 맞추기'가 409로 멈추고 발주오라 값을 반영하지 않으며 보내기 작업도 만들지 않아요", async () => {
    const admin = await adminToken();
    await seedTwoProducts(admin);
    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    await runner(started.data.code);
    expect((await runner(started.data.code, "/results", { final: true, categories: TREE, snapshots: readAgain })).status).toBe(200);
    expect((await status(admin)).full.phase).toBe("applying");

    const res = await cancel(admin, "full");
    expect(res.data).toMatchObject({ kind: "full", cancelled: true, phase: "applying" });
    const next = await runner(started.data.code, "/next", {});
    expect(next.status).toBe(409);
    expect(next.message).toBe("DB센터 운영 홈에서 취소한 전체 동기화예요. 이어서 하지 않았어요.");
    expect((await api(admin, "/api/baljuora/admin/ops-sync/full/continue", "POST", {})).status).toBe(409);
    expect(await pullPrice()).toBe(12000);
    const after = await status(admin);
    expect(after.full.phase).toBe("cancelled");
    expect(after.full.pushJob).toBeNull();
    expect(after.full.apply?.startedAt).toBeNull();
  });

  it("반영은 끝났는데 보내기 작업을 만들기 전(이어 가기)에 취소하면 보내지 않아요 · 반영 중에 하던 묶음을 마무리하는 동안은 새 동기화를 잠깐 막아요", async () => {
    const admin = await adminToken();
    await seedTwoProducts(admin);
    const started = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    await runner(started.data.code);
    await runner(started.data.code, "/results", { final: true, categories: TREE, snapshots: readAgain });
    // 반영이 끝나고 보내기 작업을 만들기 전에 멈춘 상태(책갈피 창이 닫힘)를 흉내
    const now = new Date().toISOString();
    await executeSql(`UPDATE baljuora_sync_store SET value = json_set(value, '$.run.apply.step', 'done', '$.run.apply.startedAt', ?, '$.run.apply.finishedAt', ?) WHERE key = 'ops_full_sync'`, [now, now]);
    expect((await status(admin)).full.phase).toBe("linking");
    expect((await cancel(admin, "full")).data).toMatchObject({ cancelled: true, phase: "linking" });
    expect((await runner(started.data.code, "/next", {})).status).toBe(409);
    expect((await status(admin)).full).toMatchObject({ phase: "cancelled", pushJob: null });

    // 반영하던 요청이 아직 잠금을 쥐고 있으면(하던 묶음 마무리) 새 동기화는 '마무리하는 중' 안내로 잠깐 막힘 → 잠금이 풀리면 시작
    const soon = new Date(Date.now() + 40_000).toISOString();
    await executeSql(`UPDATE baljuora_sync_store SET value = json_set(value, '$.run.apply.lockUntil', ?) WHERE key = 'ops_full_sync'`, [soon]);
    const blocked = await api(admin, "/api/baljuora/admin/ops-sync/orders/start", "POST", {});
    expect(blocked.status).toBe(409);
    expect(blocked.message).toContain("취소한 전체 동기화가 DB센터에 반영하던 묶음을 마무리하는 중이에요");
    await executeSql(`UPDATE baljuora_sync_store SET value = json_set(value, '$.run.apply.lockUntil', NULL) WHERE key = 'ops_full_sync'`);
    expect((await api(admin, "/api/baljuora/admin/ops-sync/orders/start", "POST", {})).status).toBe(200);
  });

  it("보내는 중에 취소: 보내기 작업이 취소돼 발주오라 창의 결과는 409 · 이미 끝난 전체 동기화는 409", async () => {
    const admin = await adminToken();
    await seedTwoProducts(admin);
    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    await runner(started.data.code);
    await runner(started.data.code, "/results", { final: true, categories: TREE, snapshots: readAgain });
    let next: { next: { code: string } | null; wait?: boolean } | null = null;
    for (let round = 0; round < 10 && (!next || next.wait); round += 1) next = (await runner<{ next: { code: string } | null; wait?: boolean }>(started.data.code, "/next", {})).data;
    expect(next?.next?.code).toBeTruthy();
    // 반영은 끝남(발주오라에서 바뀐 감귤 12,800)
    expect(await pullPrice()).toBe(12800);
    const pushCode = next!.next!.code;
    expect((await runner(pushCode)).status).toBe(200);
    expect((await status(admin)).full.phase).toBe("sending");

    // 발주오라 창(보내기 작업 코드)에서 취소 → 전체 동기화 회차가 취소됨
    const res = await runner<CancelResult>(pushCode, "/cancel", {});
    expect(res.data).toMatchObject({ kind: "full", cancelled: true, phase: "sending", from: "runner" });
    expect((await runner(pushCode, "/results", { final: true, items: [] })).status).toBe(409);
    const after = await status(admin);
    expect(after.full).toMatchObject({ phase: "cancelled", pushJob: { status: "cancelled" }, last: null });

    // 끝난 회차를 취소하려 하면 409(완료 요약은 그대로)
    const done = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    await runner(done.data.code);
    await runner(done.data.code, "/results", { final: true, categories: TREE, snapshots: [snapshot({ id: "bj-pull", code: "CX-PULL", name: "[본] 감귤 5kg", supplyPrice: 12800 }), snapshot({ id: "bj-push", code: "CX-PUSH", name: "[본] 샤인머스캣 2kg", supplyPrice: 13000 })] });
    let finish: { next: { code: string } | null; wait?: boolean } | null = null;
    for (let round = 0; round < 10 && (!finish || finish.wait); round += 1) finish = (await runner<{ next: { code: string } | null; wait?: boolean }>(done.data.code, "/next", {})).data;
    if (finish?.next) await runner(finish.next.code).then(() => runner(finish!.next!.code, "/results", { final: true, items: [] }));
    expect((await status(admin)).full.phase).toBe("done");
    const late = await cancel(admin, "full");
    expect(late.status).toBe(409);
    expect(late.message).toBe("이미 끝난 전체 동기화예요.");
    expect((await status(admin)).full.phase).toBe("done");
  });
});

describe("운영 홈 '동기화 취소' — 상품·주문 동기화", () => {
  it("상품 동기화: 읽기가 끝나고 보내기로 넘어가기 전에 취소하면 /next가 409이고 보내기 작업을 만들지 않아요", async () => {
    const admin = await adminToken();
    await seedTwoProducts(admin);
    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/products/start", "POST", { options: { updates: true, creates: true, hides: true, categories: true } });
    await runner(started.data.code);
    expect((await runner(started.data.code, "/results", { final: true, categories: TREE, snapshots: readAgain })).status).toBe(200);
    expect((await status(admin)).products.phase).toBe("linking");

    expect((await cancel(admin, "products")).data).toMatchObject({ kind: "products", cancelled: true, phase: "linking", from: "admin" });
    const next = await runner(started.data.code, "/next", {});
    expect(next.status).toBe(409);
    expect(next.message).toBe("DB센터 운영 홈에서 취소한 상품 동기화예요. 이어서 하지 않았어요.");
    expect((await api(admin, "/api/baljuora/admin/ops-sync/products/continue", "POST", {})).status).toBe(409);
    expect((await status(admin)).products).toMatchObject({ phase: "cancelled", pushJob: null, cancelled: { from: "admin", phase: "linking" } });
  });

  it("상품 동기화: 보내는 중에 발주오라 창(보내기 작업 코드)에서 취소 → 보내기 작업 취소 · 운영 홈 '발주오라 창에서 취소'", async () => {
    const admin = await adminToken();
    await seedTwoProducts(admin);
    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/products/start", "POST", { options: { updates: true, creates: true, hides: true, categories: true } });
    await runner(started.data.code);
    await runner(started.data.code, "/results", { final: true, categories: TREE, snapshots: readAgain });
    const next = await runner<{ next: { code: string } | null }>(started.data.code, "/next", {});
    expect(next.data.next?.code).toBeTruthy();
    expect((await runner(next.data.next!.code)).status).toBe(200);
    expect((await status(admin)).products.phase).toBe("sending");

    const res = await runner<CancelResult>(next.data.next!.code, "/cancel", {});
    expect(res.data).toMatchObject({ kind: "products", cancelled: true, phase: "sending", from: "runner" });
    expect((await runner(next.data.next!.code, "/progress", { done: 1, total: 1, message: "보내는 중" })).status).toBe(409);
    expect((await status(admin)).products).toMatchObject({ phase: "cancelled", pushJob: { status: "cancelled" }, cancelled: { from: "runner", phase: "sending" }, last: null });
  });

  it("주문 동기화: 기다리는 중·읽는 중에 취소 → 작업 취소 · 이미 끝난 주문 동기화는 409 · 취소할 것이 없으면 409", async () => {
    const admin = await adminToken();
    expect((await cancel(admin, "orders")).status).toBe(409);
    const started = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/ops-sync/orders/start", "POST", {});
    expect((await runner(started.data.code)).status).toBe(200);
    const res = await cancel(admin, "orders");
    expect(res.data).toMatchObject({ kind: "orders", cancelled: true, phase: "reading", from: "admin" });
    const after = await status(admin);
    expect(after.orders.job?.status).toBe("cancelled");
    expect(after.orders.cancelled).toMatchObject({ from: "admin", phase: "reading" });
    expect((await runner(started.data.code, "/results", { final: true, salesDone: { complete: true } })).status).toBe(409);
    expect((await cancel(admin, "orders")).data).toMatchObject({ cancelled: true, already: true });

    // 끝난 주문 동기화
    const done = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/orders/start", "POST", {});
    await runner(done.data.code);
    expect((await runner(done.data.code, "/results", { final: true, salesDone: { complete: true } })).status).toBe(200);
    const late = await cancel(admin, "orders");
    expect(late.status).toBe(409);
    expect(late.message).toBe("이미 끝난 주문 동기화예요.");
    expect((await status(admin)).orders.cancelled).toBeNull();
  });
});

describe("발주오라 창 '동기화 취소' — 운영 홈 회차가 아닌 작업 · 잘못된 요청", () => {
  it("동기화 화면의 일반 작업은 그 작업만 취소 · 다시 누르면 '이미 취소한 작업' · 끝난 작업은 '이미 끝난 작업'(200)", async () => {
    const admin = await adminToken();
    const created = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
    await runner(created.data.code);
    const res = await runner<CancelResult>(created.data.code, "/cancel", {});
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ kind: null, cancelled: true, status: "cancelled", message: null });
    expect((await api<{ job: { status: string } }>(admin, `/api/baljuora/admin/jobs/${created.data.job.id}`)).data.job.status).toBe("cancelled");
    expect((await runner<CancelResult>(created.data.code, "/cancel", {})).data).toMatchObject({ cancelled: false, already: true, message: "이미 취소한 작업이에요." });

    const finished = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
    await runner(finished.data.code);
    await runner(finished.data.code, "/results", { final: true, categories: TREE, snapshots: [] });
    expect((await runner<CancelResult>(finished.data.code, "/cancel", {})).data).toMatchObject({ cancelled: false, already: false, status: "done", message: "이미 끝난 작업이에요." });
  });

  it("잘못된 종류 400 · 로그인 없음 401 · 이상한 코드 400 · 없는 코드 404", async () => {
    const admin = await adminToken();
    expect((await api(admin, "/api/baljuora/admin/ops-sync/cancel", "POST", { kind: "everything" })).status).toBe(400);
    expect((await api(admin, "/api/baljuora/admin/ops-sync/cancel", "POST", {})).status).toBe(400);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/ops-sync/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "full" }) }))).status).toBe(401);
    expect((await runner("short", "/cancel", {})).status).toBe(400);
    expect((await runner("ABCDEFGH23", "/cancel", {})).status).toBe(404);
  });
});
