// 원가 기준 가격(2026-11-30 관리자 요청 "상품 등록·일괄 변경 때 10%·20% 버튼 — 원가 기준 10% = 수강생 단가, 20% = 일반공급가"):
// 공용 계산(10원 단위 올림) + 상품 일괄 변경 API(원가 없는 상품은 가격을 건너뜀, 가격변동 이력 남김).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MARKUP, ceilMarginPercent, costMarkupPrice, isValidMarkupPercent, markupPercentOf } from "@repo/shared/price-markup";

// 상품 저장(updateProduct)은 트랜잭션을 써서 임시 파일 DB를 씁니다(:memory:는 트랜잭션 연결에서 내용이 사라짐).
process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "bulk-pricing-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const CATEGORY = "cat-domestic-farm";
const IDS = ["bp-1", "bp-2", "bp-3", "bp-4"];

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  const list = IDS.map(() => "?").join(", ");
  await executeSql(`DELETE FROM price_histories WHERE productId IN (${list})`, IDS);
  await executeSql(`DELETE FROM catalog_activity_logs WHERE productId IN (${list})`, IDS);
  await executeSql(`DELETE FROM product_options WHERE productId IN (${list})`, IDS);
  await executeSql(`DELETE FROM products WHERE id IN (${list})`, IDS);
  const insert = "INSERT INTO products (id, productCode, name, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES (?, ?, ?, ?, ?, ?, NULL, 'autonomous', 'domestic', ?, 1, 0, 1, ?)";
  await executeSql(insert, ["bp-1", "BP-1", "원가 23,900 사과", 23900, 25000, 27000, CATEGORY, 1]);
  await executeSql(insert, ["bp-2", "BP-2", "원가 23,950 배", 23950, 25000, 27000, CATEGORY, 2]);
  await executeSql(insert, ["bp-3", "BP-3", "원가 없는 감귤", 0, 12000, 13000, CATEGORY, 3]);
  await executeSql(insert, ["bp-4", "BP-4", "이미 맞는 키위", 10000, 11000, 12000, CATEGORY, 4]);
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

const bulk = (token: string, body: unknown) => fetchWithAuth(app, token, "/api/catalog/admin/products/bulk-update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function prices() {
  const result = await executeSql(`SELECT id, costPrice, aPrice, generalPrice, isVisible FROM products WHERE id IN (${IDS.map(() => "?").join(", ")}) ORDER BY id`, IDS);
  return Object.fromEntries(result.rows.map((row) => [String(row.id), { cost: Number(row.costPrice), a: Number(row.aPrice), g: Number(row.generalPrice), visible: Number(row.isVisible) }]));
}

describe("원가 기준 가격 계산(공용)", () => {
  it("원가 + %, 10원 단위 올림 · 원가가 없으면 계산 안 함 · % 범위", () => {
    expect(DEFAULT_MARKUP).toEqual({ aPrice: 10, generalPrice: 20 });
    expect(costMarkupPrice(23900, 10)).toBe(26290);
    expect(costMarkupPrice(23900, 20)).toBe(28680);
    expect(costMarkupPrice(23950, 10)).toBe(26350); // 26,345 → 26,350
    expect(costMarkupPrice(23950, 20)).toBe(28740);
    expect(costMarkupPrice(1001, 10)).toBe(1110); // 1,101.1 → 1,110
    expect(costMarkupPrice(9999, 12.5)).toBe(11250); // 11,248.875 → 11,250
    expect(costMarkupPrice(0, 10)).toBeNull();
    expect(costMarkupPrice(null, 10)).toBeNull();
    expect(costMarkupPrice(10000, 0)).toBeNull();
    expect(costMarkupPrice(10000, 301)).toBeNull();
    expect(isValidMarkupPercent(10.5)).toBe(true);
    expect(isValidMarkupPercent(10.55)).toBe(false);
    expect(markupPercentOf(26290, 23900)).toBe(10);
    expect(markupPercentOf(28680, 23900)).toBe(20);
    expect(markupPercentOf(12000, 0)).toBeNull();
  });
});

describe("마진율 표시는 소수점 올림(2026-12-24 \"9.20%면 올림 → 10%\")", () => {
  it("9.09%·9.2% → 10% · 딱 떨어지는 10%는 그대로 · 손해는 크기를 올림 · 0·이상한 값은 0", () => {
    const rate = (price: number, cost: number) => ((price - cost) / price) * 100;
    // 원가 59,000원 → 원가 +10% 수강생 단가 64,900원: 판매가 기준 9.09% → 10%
    expect(ceilMarginPercent(rate(64900, 59000))).toBe(10);
    expect(ceilMarginPercent(9.2)).toBe(10);
    expect(ceilMarginPercent(9.0001)).toBe(10);
    // 딱 떨어지는 마진이 부동소수점 오차로 하나 더 올라가지 않음(70 ÷ 1,000 × 100 = 7.000000000000001 → 7%)
    expect(rate(1000, 930)).toBeGreaterThan(7);
    expect(ceilMarginPercent(rate(1000, 930))).toBe(7);
    expect(ceilMarginPercent(rate(1050, 903))).toBe(14);
    expect(ceilMarginPercent(rate(10000, 9000))).toBe(10);
    expect(ceilMarginPercent(17)).toBe(17);
    expect(ceilMarginPercent(16.01)).toBe(17);
    expect(ceilMarginPercent(-5.3)).toBe(-6);
    expect(ceilMarginPercent(0)).toBe(0);
    expect(ceilMarginPercent(1e-12)).toBe(0);
    expect(ceilMarginPercent(Number.NaN)).toBe(0);
  });
});

describe("상품 일괄 변경: 원가 기준 가격", () => {
  it("수강생 단가 = 원가 +10% · 일반공급가 = 원가 +20% · 원가 없는 상품은 건너뜀 · 가격변동 이력", async () => {
    const admin = await adminToken();
    const res = await bulk(admin, { ids: IDS, changes: { pricing: { aPercent: 10, generalPercent: 20 } } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { updated: number; pricing: { changed: number; skipped: number; skippedNames: string[] } } };
    expect(body.data).toEqual({ updated: 3, pricing: { changed: 2, skipped: 1, skippedNames: ["원가 없는 감귤"] } });
    expect(await prices()).toEqual({
      "bp-1": { cost: 23900, a: 26290, g: 28680, visible: 1 },
      "bp-2": { cost: 23950, a: 26350, g: 28740, visible: 1 },
      "bp-3": { cost: 0, a: 12000, g: 13000, visible: 1 },
      "bp-4": { cost: 10000, a: 11000, g: 12000, visible: 1 }
    });
    // bp-4는 이미 +10%·+20%라 값이 같음 → changed에 세지 않음
    // 가격변동 이력: 바뀐 상품만
    const history = await executeSql(`SELECT DISTINCT productId FROM price_histories WHERE productId IN (${IDS.map(() => "?").join(", ")})`, IDS);
    expect(history.rows.map((row) => String(row.productId)).sort()).toEqual(["bp-1", "bp-2"]);
  });

  it("한쪽만(일반공급가만) · 다른 항목과 함께면 원가 없는 상품도 다른 항목은 바뀜", async () => {
    const admin = await adminToken();
    const res = await bulk(admin, { ids: ["bp-1", "bp-3"], changes: { pricing: { aPercent: null, generalPercent: 15 }, isVisible: false } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { updated: number; pricing: { skipped: number } } };
    expect(body.data.updated).toBe(2);
    expect(body.data.pricing.skipped).toBe(1);
    const after = await prices();
    expect(after["bp-1"]).toEqual({ cost: 23900, a: 25000, g: 27490, visible: 0 }); // 23,900 × 1.15 = 27,485 → 27,490
    expect(after["bp-3"]).toEqual({ cost: 0, a: 12000, g: 13000, visible: 0 });
  });

  it("원가 없는 상품만 고르면 아무것도 저장하지 않음 · 잘못된 % 400 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    const none = await bulk(admin, { ids: ["bp-3"], changes: { pricing: { aPercent: 10, generalPercent: 20 } } });
    expect(none.status).toBe(200);
    expect(((await none.json()) as { data: { updated: number } }).data.updated).toBe(0);
    expect((await prices())["bp-3"]).toEqual({ cost: 0, a: 12000, g: 13000, visible: 1 });
    for (const pricing of [{ aPercent: 0, generalPercent: 20 }, { aPercent: 10, generalPercent: 301 }, { aPercent: null, generalPercent: null }, { aPercent: 10.55 }]) {
      const res = await bulk(admin, { ids: ["bp-1"], changes: { pricing } });
      expect(res.status).toBe(400);
    }
    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/products/bulk-update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ["bp-1"], changes: { pricing: { aPercent: 10 } } }) }))).status).toBe(401);
  });
});
