// 이번 달 추천 상품(2026-12-25 관리자 요청 — 오픈채팅 단톡방에 일주일에 한 번 보내는 '두고푸드 PICK' 링크):
// 공용 규칙(회차 검사·같은 상품·묶음마다 3개) · 자동 추천(이번 달 판매 + 최근 7일 × 2 + 가격 인하 + 제철, 사진 있는 상품,
// 한 카테고리 2개까지, 해외직구 빼기, 품절·시즌종료 빼기, 옵션 묶음은 카드 하나) · 회차 저장(만들기·고치기·게시·지우기, 관리자만) ·
// 공개 읽기(주소의 회차 → 이번 달 마지막 게시 회차 → 자동 추천, 게시 전 회차는 관리자 미리보기만) · 가격 잠금 · 공개 단가표 바뀜 표시 안 올림.
// 로컬 테스트 DB에서만 돌립니다(운영 DB를 건드리지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  latestPublishedIssue,
  normalizePickIssueInput,
  pickGroupOfCategory,
  pickIssueIdOf,
  pickPagePath,
  pickShareText,
  type PickAdminView,
  type PickCandidate,
  type PickIssue,
  type PublicPicksView
} from "@repo/shared/monthly-picks";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "monthly-picks-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, openSellerGates, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const picks = await import("../services/monthly-picks");
const { resetSellerMembersForTest } = await import("../services/seller-members");

// 서비스 시험은 날짜를 2026-12-20(한국 정오)로 고정 — 이번 달 = 12/1~12/20, 최근 7일 = 12/14~12/20
const NOW = Date.parse("2026-12-20T03:00:00Z");
const MONTH_DAY = "2026-12-05";
const WEEK_DAY = "2026-12-18";

type View = PublicPicksView<{ id: string; generalPrice: number; aPrice: number; salePrice?: number | null; costPrice?: number }, { id: string; productIds: string[] }, { id: string }, { id: string }>;

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["product_group_items", "product_groups", "price_histories", "baljuora_sales_lines", "products", "shipping_policies", "categories"]) {
    await executeSql(`DELETE FROM ${table}`);
  }
  await executeSql("DELETE FROM baljuora_sync_store WHERE key = ?", [picks.MONTHLY_PICKS_KEY]);
  await executeSql("DELETE FROM content_settings WHERE key = 'seller_gate'");
  resetSellerMembersForTest();
  picks.resetMonthlyPicksForTest();
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
}

const call = (token: string, path: string, method = "GET", body?: unknown) =>
  fetchWithAuth(app, token, path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

const addCategory = (id: string, name: string, shippingType: string, sortOrder: number) =>
  executeSql("INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES (?, ?, ?, ?, 1)", [id, name, shippingType, sortOrder]);

type Seed = {
  id: string;
  name: string;
  categoryId: string;
  price: number;
  student?: number;
  image?: boolean;
  soldOut?: boolean;
  visible?: boolean;
  deleted?: boolean;
  season?: [number, number];
  policy?: string | null;
  order: number;
};
const addProduct = (seed: Seed) => executeSql(
  `INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId,
    isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, saleStartMonth, saleEndMonth, shippingPolicyId, displayOrder, deletedAt)
   VALUES (?, ?, ?, ?, '봄날농원', ?, ?, ?, ?, 'fixed', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
  [
    seed.id, seed.id.toUpperCase(), seed.name, seed.image === false ? null : `https://img.example/${seed.id}.jpg`,
    Math.round(seed.price * 0.8), seed.student ?? seed.price - 1000, seed.price, seed.price + 5000,
    seed.categoryId.startsWith("c-ovs") || seed.categoryId === "c-direct" ? "overseas" : "domestic", seed.categoryId,
    seed.visible === false ? 0 : 1, seed.soldOut ? 1 : 0, seed.season ? 0 : 1, seed.season?.[0] ?? null, seed.season?.[1] ?? null,
    seed.policy ?? null, seed.order, seed.deleted ? "2026-12-01T00:00:00.000Z" : null
  ]
);

let lineSeq = 0;
async function addSales(productId: string, monthOnly: number, week = 0) {
  const days = [...Array(monthOnly).fill(MONTH_DAY), ...Array(week).fill(WEEK_DAY)];
  for (const day of days) {
    lineSeq += 1;
    await executeSql(
      "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, quantity, netQuantity, unitPrice, amount, sellerId) VALUES (?, ?, ?, 'delivered', ?, ?, 1, 1, 10000, 10000, ?)",
      [`line-${lineSeq}`, `order-${lineSeq}`, day, productId, productId, `seller-${lineSeq % 4}`]
    );
  }
}

const addPriceChange = (productId: string, oldPrice: number, newPrice: number, changedAt: string) => executeSql(
  "INSERT INTO price_histories (id, productId, productName, field, oldPrice, newPrice, changedBy, changedAt) VALUES (?, ?, ?, 'generalPrice', ?, ?, 'test', ?)",
  [`ph-${productId}-${changedAt}`, productId, productId, oldPrice, newPrice, changedAt]
);

/**
 * 농·축·수산물(판매중): 신고배 이번 달 8 + 가격 인하 = 11 · 부사 사과 5(최근 7일 3) = 11 · 한우(사진 없음) 10 ·
 * 제주 감귤 묶음 4(최근 7일 1) = 6 · 오징어 2(최근 7일 2) = 6 · 청매실(12월 제철) 1 / 절임배추 품절 · 숨긴 귤 · 지운 수박.
 * 가공·건강식품: 간장게장 4(최근 7일 4) = 12 · 백명란젓 9(최근 7일 1) = 11 · 캐나다 비타민 6 · 홍삼정 1 + 가격 인하 = 4 · 단백질 쉐이크 0 /
 * 미국 직구 오메가3(해외직구 — 추천에서 뺌) 50.
 */
async function seedCatalog() {
  await addCategory("c-farm", "🥕 농산", "domestic", 10);
  await addCategory("c-sea", "🐟 수산", "domestic", 20);
  await addCategory("c-meat", "🥩 축산", "domestic", 30);
  await addCategory("c-food", "🥫 식품", "domestic", 50);
  await addCategory("c-health", "🚚 국내 건강식품", "domestic", 60);
  await addCategory("c-ovs", "✈️ 해외 건강식품", "overseas", 70);
  await addCategory("c-direct", "🛒 해외직구", "overseas", 80);
  await executeSql("INSERT INTO shipping_policies (id, name, shippingType, fee, feeLabel, feeType) VALUES ('sp-farm', '산지 택배', 'domestic', 3500, '3,500원', 'paid')");
  await executeSql("INSERT INTO shipping_policies (id, name, shippingType, fee, feeLabel, feeType) VALUES ('sp-unused', '안 쓰는 정책', 'domestic', 0, '무료배송', 'free')");

  const seeds: Seed[] = [
    { id: "p-apple", name: "부사 사과 5kg", categoryId: "c-farm", price: 30000, order: 10, policy: "sp-farm" },
    { id: "p-pear", name: "신고배 7.5kg", categoryId: "c-farm", price: 30000, order: 20, policy: "sp-farm" },
    { id: "p-beef", name: "한우 불고기 500g", categoryId: "c-meat", price: 25000, order: 30, image: false },
    { id: "p-citrus3", name: "제주 감귤 3kg", categoryId: "c-farm", price: 15000, student: 14000, order: 40 },
    { id: "p-citrus5", name: "제주 감귤 5kg", categoryId: "c-farm", price: 22000, student: 21000, order: 41 },
    { id: "p-squid", name: "동해 오징어 1kg", categoryId: "c-sea", price: 12000, order: 50 },
    { id: "p-plum", name: "청매실 10kg", categoryId: "c-farm", price: 40000, order: 60, season: [12, 12] },
    { id: "p-cabbage", name: "해남 절임배추 20kg", categoryId: "c-farm", price: 35000, order: 70, soldOut: true },
    { id: "p-hidden", name: "숨긴 귤 5kg", categoryId: "c-farm", price: 9000, order: 80, visible: false },
    { id: "p-gone", name: "지운 수박 8kg", categoryId: "c-farm", price: 20000, order: 90, deleted: true, visible: false },
    { id: "p-crab", name: "간장게장 1kg", categoryId: "c-food", price: 32000, order: 110 },
    { id: "p-jeot", name: "백명란젓 400g", categoryId: "c-food", price: 18000, order: 120 },
    { id: "p-vita", name: "캐나다 비타민C 500정", categoryId: "c-ovs", price: 21000, order: 130 },
    { id: "p-ginseng", name: "홍삼정 240g", categoryId: "c-health", price: 45000, order: 140 },
    { id: "p-shake", name: "단백질 쉐이크 1통", categoryId: "c-health", price: 27000, order: 150 },
    { id: "p-direct", name: "미국 직구 오메가3", categoryId: "c-direct", price: 33000, order: 160 }
  ];
  for (const seed of seeds) await addProduct(seed);
  // 저장한 옵션 묶음: 제주 감귤 3kg · 5kg → 카드 하나
  await executeSql("INSERT INTO product_groups (id, name, imageUrl, categoryId, displayOrder) VALUES ('g-citrus', '제주 감귤', 'https://img.example/g-citrus.jpg', 'c-farm', 40)");
  await executeSql("INSERT INTO product_group_items (id, groupId, productId, sortOrder) VALUES ('gi-1', 'g-citrus', 'p-citrus3', 0), ('gi-2', 'g-citrus', 'p-citrus5', 1)");

  await addSales("p-pear", 8);
  await addSales("p-apple", 2, 3);
  await addSales("p-beef", 10);
  await addSales("p-citrus5", 2, 1);
  await addSales("p-citrus3", 1);
  await addSales("p-squid", 0, 2);
  await addSales("p-cabbage", 20);
  await addSales("p-hidden", 30);
  await addSales("p-crab", 0, 4);
  await addSales("p-jeot", 8, 1);
  await addSales("p-vita", 6);
  await addSales("p-ginseng", 1);
  await addSales("p-direct", 50);
  // 지난달 판매는 세지 않음
  await executeSql("INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, quantity, netQuantity, unitPrice, amount) VALUES ('old-1', 'old-1', '2026-11-28', 'delivered', 'p-shake', 'p-shake', 1, 1, 1, 1)");

  // 가격 인하: 신고배 35,000 → 30,000(12/10) · 홍삼정 50,000 → 45,000(12/12) / 오징어는 올림 · 사과는 30일 전 일이라 빼기
  await addPriceChange("p-pear", 35000, 30000, "2026-12-10T01:00:00.000Z");
  await addPriceChange("p-ginseng", 50000, 45000, "2026-12-12T01:00:00.000Z");
  await addPriceChange("p-squid", 10000, 12000, "2026-12-15T01:00:00.000Z");
  await addPriceChange("p-apple", 40000, 30000, "2026-10-01T01:00:00.000Z");
}

const ids = (view: View, group: "fresh" | "processed") => view.sections.find((section) => section.key === group)!.items.map((item) => item.productId);
const itemOf = (view: View, productId: string) => view.sections.flatMap((section) => section.items).find((item) => item.productId === productId)!;

async function saveIssue(issue: Partial<PickIssue> & { id: string; items: PickIssue["items"] }) {
  return picks.createPickIssue({ title: "", subtitle: "", published: true, ...issue }, "테스트", NOW);
}

describe("이번 달 추천 상품 공용 규칙", () => {
  it("묶음 나누기 · 회차 번호 · 입력 검사(같은 상품 · 묶음마다 3개 · 빈 회차) · 가장 최근 게시 회차 · 카톡 문구", () => {
    expect(pickGroupOfCategory("🥕 농산")).toBe("fresh");
    expect(pickGroupOfCategory("🎁 선물세트")).toBe("fresh");
    expect(pickGroupOfCategory("🥩 축산")).toBe("fresh");
    expect(pickGroupOfCategory("🥬 김치류")).toBe("processed");
    expect(pickGroupOfCategory("✈️ 해외 건강식품")).toBe("processed");
    expect(pickGroupOfCategory("🛒 해외직구")).toBeNull();
    expect(pickIssueIdOf(new Date("2026-12-24T16:00:00Z"))).toBe("20261225");
    expect(pickPagePath("20261225")).toBe("/pick?set=20261225");
    expect(pickPagePath("2026-13-01")).toBe("/pick");

    const ok = normalizePickIssueInput({ id: "2026-12-25", title: "  이번 주  추천  ", items: [{ productId: "a", group: "fresh", note: " 산지 직송 " }] }, "20261220");
    expect(ok).toEqual({ ok: true, value: { id: "20261225", title: "이번 주 추천", subtitle: expect.any(String), items: [{ productId: "a", group: "fresh", note: "산지 직송" }], published: true } });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "processed" }], published: false }, "20261220")).toMatchObject({ ok: true, value: { id: "20261220", published: false } });
    expect(normalizePickIssueInput({ id: "20261332", items: [{ productId: "a", group: "fresh" }] })).toEqual({ ok: false, message: "회차 날짜를 확인해 주세요(예: 2026-12-25)." });
    expect(normalizePickIssueInput({ items: [] })).toEqual({ ok: false, message: "추천할 상품을 한 개 이상 골라 주세요." });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "fresh" }, { productId: "a", group: "processed" }] })).toEqual({ ok: false, message: "같은 상품을 두 번 골랐어요." });
    expect(normalizePickIssueInput({ items: ["a", "b", "c", "d"].map((productId) => ({ productId, group: "fresh" })) })).toEqual({ ok: false, message: "농·축·수산물은 3개까지 고를 수 있어요." });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "meat" }] })).toEqual({ ok: false, message: "추천할 상품을 다시 골라 주세요." });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "fresh", note: "가".repeat(61) }] })).toEqual({ ok: false, message: "한 줄 메모는 60자까지 쓸 수 있어요." });

    const issues = [{ id: "20261218", published: true }, { id: "20261224", published: false }, { id: "20261105", published: true }];
    expect(latestPublishedIssue(issues)?.id).toBe("20261218");
    expect(latestPublishedIssue(issues, "202611")?.id).toBe("20261105");
    expect(latestPublishedIssue(issues, "202701")).toBeNull();

    const share = pickShareText({ title: "지금 잘 나가는 상품", month: 12, url: "https://doogofood.site/pick?set=20261225", names: { fresh: ["신고배 7.5kg", "부사 사과 5kg"], processed: ["간장게장 1kg"] } });
    expect(share).toContain("12월");
    expect(share).toContain("1. 신고배 7.5kg");
    expect(share).toContain("2. 부사 사과 5kg");
    expect(share).toContain("1. 간장게장 1kg");
    expect(share.trim().endsWith("https://doogofood.site/pick?set=20261225")).toBe(true);
  });
});

describe("자동 추천 · 관리자 후보(서비스, 2026-12-20 기준)", () => {
  it("점수 순 · 사진 있는 상품 · 한 카테고리 2개까지 · 품절/숨김/해외직구 빼기 · 옵션 묶음은 카드 하나 · 까닭(순위·가격 인하·제철)", async () => {
    await seedCatalog();
    const admin = await picks.getPicksAdmin(NOW);
    expect(admin).toMatchObject({ today: "20261220", month: 12, sales: { monthFrom: "2026-12-01", weekFrom: "2026-12-14", to: "2026-12-20" }, issues: [] });
    // 신고배(11, 이번 달 8) · 사과(11, 5) · 한우(10) · 감귤 묶음(6, 4) · 오징어(6, 2) · 청매실(1) — 절임배추(품절)·숨긴 귤·지운 수박 없음
    expect(admin.candidates.fresh.map((item) => item.productId)).toEqual(["p-pear", "p-apple", "p-beef", "p-citrus5", "p-squid", "p-plum"]);
    expect(admin.candidates.processed.map((item) => item.productId)).toEqual(["p-crab", "p-jeot", "p-vita", "p-ginseng", "p-shake"]);
    // 자동 추천: 한우는 사진이 없고 감귤은 농산이 이미 2개 → 오징어 · 가공은 식품 2개 + 해외 건강식품
    expect(admin.auto).toEqual({ fresh: ["p-pear", "p-apple", "p-squid"], processed: ["p-crab", "p-jeot", "p-vita"] });

    const citrus = admin.candidates.fresh.find((item) => item.cardKey === "group:g-citrus") as PickCandidate;
    expect(citrus).toMatchObject({
      productId: "p-citrus5", name: "제주 감귤", optionCount: 2, imageUrl: "https://img.example/g-citrus.jpg", categoryName: "🥕 농산",
      generalPrice: 15000, studentPrice: 14000, status: "on_sale", monthOrders: 4, weekOrders: 1, monthRank: 4, weekRank: 3
    });
    expect(citrus.reasons.map((reason) => reason.label)).toEqual(["이번 달 판매 4위", "최근 7일 판매 3위"]);
    const pear = admin.candidates.fresh[0];
    expect(pear).toMatchObject({ monthOrders: 8, weekOrders: 0, monthRank: 2, weekRank: null, previousPrice: 35000, score: 11 });
    expect(pear.reasons.map((reason) => reason.kind)).toEqual(["month_rank", "price_down"]);
    const plum = admin.candidates.fresh.find((item) => item.productId === "p-plum")!;
    expect(plum).toMatchObject({ inSeason: true, monthOrders: 0, score: 1 });
    expect(plum.reasons).toEqual([{ kind: "in_season", label: "12월 제철" }]);
    // 오징어는 가격을 올렸고, 사과는 30일 전 인하라 '가격 인하' 없음
    expect(admin.candidates.fresh.find((item) => item.productId === "p-squid")!.previousPrice).toBeNull();
    expect(admin.candidates.fresh.find((item) => item.productId === "p-apple")!.previousPrice).toBeNull();
    expect(admin.candidates.processed.find((item) => item.productId === "p-ginseng")).toMatchObject({ previousPrice: 50000, monthOrders: 1, score: 4 });
    // 지난달 판매(단백질 쉐이크)는 세지 않음
    expect(admin.candidates.processed.find((item) => item.productId === "p-shake")).toMatchObject({ monthOrders: 0, monthRank: null, reasons: [] });

    // 상품 찾기: 옵션 이름까지 · 품절도 상태와 함께 · 해외직구는 빼기
    expect((await picks.searchPickCandidates("3kg", NOW)).map((item) => item.cardKey)).toEqual(["group:g-citrus"]);
    expect(await picks.searchPickCandidates("절임배추", NOW)).toMatchObject([{ productId: "p-cabbage", status: "sold_out" }]);
    expect(await picks.searchPickCandidates("오메가3", NOW)).toEqual([]);
    expect((await picks.searchPickCandidates("수산", NOW)).map((item) => item.productId)).toEqual(["p-squid"]);
    expect(await picks.searchPickCandidates("   ", NOW)).toEqual([]);
  });

  it("공개: 회차가 없으면 자동 추천(가격 · 내리기 전 가격 · 쓰는 배송 정책만) · 가격 잠금이면 0", async () => {
    await seedCatalog();
    const view = (await picks.getPublicPicks({ now: NOW })) as View;
    expect(view).toMatchObject({ mode: "auto", issue: null, requested: null, fallback: false, month: 12, issues: [] });
    expect(ids(view, "fresh")).toEqual(["p-pear", "p-apple", "p-squid"]);
    expect(ids(view, "processed")).toEqual(["p-crab", "p-jeot", "p-vita"]);
    expect(itemOf(view, "p-pear")).toMatchObject({ rank: 1, previousPrice: 35000, status: "on_sale", note: "" });
    expect(itemOf(view, "p-pear").reasons.map((reason) => reason.label)).toEqual(["이번 달 판매 2위", "가격 인하"]);
    expect(itemOf(view, "p-apple").reasons.map((reason) => reason.label)).toEqual(["이번 달 판매 3위", "최근 7일 판매 1위"]);
    expect(view.sections.map((section) => section.label)).toEqual(["농·축·수산물", "가공·건강식품"]);
    expect(view.products.map((product) => product.id).sort()).toEqual(["p-apple", "p-crab", "p-jeot", "p-pear", "p-squid", "p-vita"]);
    expect(view.products.find((product) => product.id === "p-pear")).toMatchObject({ generalPrice: 30000, aPrice: 29000 });
    expect(view.products.some((product) => "costPrice" in product)).toBe(false);
    expect(view.shippingPolicies.map((policy) => policy.id)).toEqual(["sp-farm"]);

    const locked = picks.lockPicksView(view) as View;
    expect(locked.pricesLocked).toBe(true);
    expect(locked.products.every((product) => product.generalPrice === 0 && product.aPrice === 0 && (product.salePrice ?? null) === null)).toBe(true);
    expect(locked.sections.flatMap((section) => section.items).every((item) => item.previousPrice === null)).toBe(true);
    // 원래 응답은 그대로(같은 서버 기억을 고치지 않음)
    expect(view.products.find((product) => product.id === "p-pear")!.generalPrice).toBe(30000);
  });

  it("공개: 이번 달 마지막 게시 회차 · 옵션 묶음 카드(같은 카드 두 번 빼기) · 메모 · 게시 전 회차는 미리보기만 · 지난달 회차 · 모두 숨긴 상품이면 자동", async () => {
    await seedCatalog();
    await saveIssue({ id: "20261105", title: "11월 추천", items: [{ productId: "p-apple", group: "fresh", note: "" }] });
    // 11월 회차만 있으면 12월에는 자동 추천(주소 없이)
    expect((await picks.getPublicPicks({ now: NOW })).mode).toBe("auto");

    await saveIssue({
      id: "20261218",
      title: "연말 선물 추천",
      items: [
        { productId: "p-citrus3", group: "fresh", note: "새콤달콤 제철 감귤" },
        { productId: "p-citrus5", group: "fresh", note: "" },
        { productId: "p-beef", group: "fresh", note: "" },
        { productId: "p-ginseng", group: "processed", note: "명절 선물로 좋아요" },
        { productId: "p-shake", group: "processed", note: "" }
      ]
    });
    await saveIssue({ id: "20261219", title: "준비 중", published: false, items: [{ productId: "p-plum", group: "fresh", note: "" }] });

    const latest = (await picks.getPublicPicks({ now: NOW })) as View;
    expect(latest).toMatchObject({ mode: "issue", title: "연말 선물 추천", month: 12, fallback: false, issue: { id: "20261218", published: true } });
    // 감귤 3kg·5kg는 같은 카드 → 하나만, 순번은 다시 1부터
    expect(ids(latest, "fresh")).toEqual(["p-citrus3", "p-beef"]);
    expect(itemOf(latest, "p-citrus3")).toMatchObject({ rank: 1, note: "새콤달콤 제철 감귤" });
    expect(itemOf(latest, "p-beef")).toMatchObject({ rank: 2 });
    expect(ids(latest, "processed")).toEqual(["p-ginseng", "p-shake"]);
    expect(itemOf(latest, "p-ginseng")).toMatchObject({ note: "명절 선물로 좋아요", previousPrice: 50000 });
    // 옵션 묶음이면 옵션 상품 모두 + 묶음
    expect(latest.products.map((product) => product.id).sort()).toEqual(["p-beef", "p-citrus3", "p-citrus5", "p-ginseng", "p-shake"]);
    expect(latest.groups).toMatchObject([{ id: "g-citrus", productIds: ["p-citrus3", "p-citrus5"] }]);
    // 지난 회차 목록은 게시한 것만(최근 것부터)
    expect(latest.issues.map((issue) => issue.id)).toEqual(["20261218", "20261105"]);

    // 게시 전 회차: 주소로 열면 마지막 게시 회차로(fallback) · 관리자 미리보기만 그 회차
    const hidden = (await picks.getPublicPicks({ set: "20261219", now: NOW })) as View;
    expect(hidden).toMatchObject({ requested: "20261219", fallback: true, issue: { id: "20261218" } });
    const preview = (await picks.getPublicPicks({ set: "20261219", preview: true, now: NOW })) as View;
    expect(preview).toMatchObject({ requested: "20261219", fallback: false, mode: "issue", issue: { id: "20261219", published: false } });
    expect(ids(preview, "fresh")).toEqual(["p-plum"]);
    expect(itemOf(preview, "p-plum").reasons).toEqual([{ kind: "in_season", label: "12월 제철" }]);

    // 지난달 회차를 주소로 · 잘못된 주소는 이번 달 마지막 게시 회차
    const november = (await picks.getPublicPicks({ set: "20261105", now: NOW })) as View;
    expect(november).toMatchObject({ mode: "issue", month: 11, issue: { id: "20261105" }, fallback: false });
    expect(await picks.getPublicPicks({ set: "abc", now: NOW })).toMatchObject({ requested: null, fallback: true, issue: { id: "20261218" } });

    // 모두 숨긴·지운·없는 상품이면 자동 추천으로(fallback)
    await saveIssue({ id: "20261220", items: [{ productId: "p-hidden", group: "fresh", note: "" }, { productId: "p-gone", group: "fresh", note: "" }, { productId: "nope", group: "processed", note: "" }] });
    const empty = (await picks.getPublicPicks({ set: "20261220", now: NOW })) as View;
    expect(empty).toMatchObject({ mode: "auto", fallback: true, issue: null, requested: "20261220" });
    expect(ids(empty, "fresh")).toEqual(["p-pear", "p-apple", "p-squid"]);

    // 관리자 화면: 회차 상품 요약(숨김·지운 상품도 이름으로)
    const admin = (await picks.getPicksAdmin(NOW)) as PickAdminView;
    expect(admin.issues.map((issue) => issue.id)).toEqual(["20261220", "20261219", "20261218", "20261105"]);
    expect(admin.products["p-hidden"]).toMatchObject({ name: "숨긴 귤 5kg", status: "hidden", group: "fresh" });
    expect(admin.products["p-gone"]).toMatchObject({ name: "지운 수박 8kg", status: "hidden" });
    expect(admin.products["nope"]).toMatchObject({ name: "지운 상품", status: "hidden", group: null });
    expect(admin.products["p-citrus3"]).toMatchObject({ name: "제주 감귤", optionCount: 2, status: "on_sale", group: "fresh" });
  });
});

describe("추천 상품 API(관리자 회차 · 공개)", () => {
  it("관리자만 · 만들기 201 · 같은 날짜 409 · 검사 400 · 고치기(날짜 바꾸기) · 게시 켜기/끄기 · 지우기 · 후보 찾기 · 공개 단가표 바뀜 표시 그대로", async () => {
    await seedCatalog();
    await openSellerGates();
    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/picks"))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await call(user.token, "/api/catalog/admin/picks")).status).toBe(403);

    const token = await adminToken();
    const versionBefore = await json<{ version: string | null }>(await app.fetch(new Request("http://localhost/api/catalog/version")));
    const today = pickIssueIdOf();

    const bad = await call(token, "/api/catalog/admin/picks", "POST", { items: [] });
    expect(bad.status).toBe(400);
    expect((await json(bad)).error?.message).toBe("추천할 상품을 한 개 이상 골라 주세요.");
    const four = await call(token, "/api/catalog/admin/picks", "POST", { items: ["p-crab", "p-jeot", "p-vita", "p-shake"].map((productId) => ({ productId, group: "processed" })) });
    expect(four.status).toBe(400);
    expect((await json(four)).error?.message).toBe("가공·건강식품은 3개까지 고를 수 있어요.");
    expect((await call(token, "/api/catalog/admin/picks", "POST", "nope")).status).toBe(400);

    const created = await call(token, "/api/catalog/admin/picks", "POST", {
      title: "이번 주 두고푸드 PICK",
      items: [{ productId: "p-pear", group: "fresh", note: "당도 좋아요" }, { productId: "p-crab", group: "processed" }]
    });
    expect(created.status).toBe(201);
    const issue = (await json<{ issue: PickIssue }>(created)).data.issue;
    expect(issue).toMatchObject({ id: today, title: "이번 주 두고푸드 PICK", published: true, updatedBy: "Test User", items: [{ productId: "p-pear", group: "fresh", note: "당도 좋아요" }, { productId: "p-crab", group: "processed", note: "" }] });
    expect(issue.publishedAt).toBeTruthy();
    const again = await call(token, "/api/catalog/admin/picks", "POST", { items: [{ productId: "p-pear", group: "fresh" }] });
    expect(again.status).toBe(409);

    // 다른 날짜 회차(게시 전)
    const draft = await call(token, "/api/catalog/admin/picks", "POST", { id: "2026-11-01", published: false, items: [{ productId: "p-apple", group: "fresh" }] });
    expect(draft.status).toBe(201);
    expect((await json<{ issue: PickIssue }>(draft)).data.issue).toMatchObject({ id: "20261101", published: false, publishedAt: null });

    // 고치기: 게시 끄기 → publishedAt 없음 · 날짜를 이미 있는 회차로 바꾸면 409
    const edited = await call(token, `/api/catalog/admin/picks/${today}`, "PUT", { title: "고친 제목", published: false, items: [{ productId: "p-apple", group: "fresh" }] });
    expect(edited.status).toBe(200);
    expect((await json<{ issue: PickIssue }>(edited)).data.issue).toMatchObject({ id: today, title: "고친 제목", published: false, publishedAt: null, items: [{ productId: "p-apple" }] });
    expect((await call(token, `/api/catalog/admin/picks/${today}`, "PUT", { id: "20261101", items: [{ productId: "p-apple", group: "fresh" }] })).status).toBe(409);
    expect((await call(token, "/api/catalog/admin/picks/20990101", "PUT", { items: [{ productId: "p-apple", group: "fresh" }] })).status).toBe(404);

    // 게시 켜기
    expect((await call(token, `/api/catalog/admin/picks/${today}/published`, "PUT", { published: "yes" })).status).toBe(400);
    const published = await call(token, `/api/catalog/admin/picks/${today}/published`, "PUT", { published: true });
    expect((await json<{ issue: PickIssue }>(published)).data.issue).toMatchObject({ published: true, publishedAt: expect.any(String) });

    // 목록 · 후보 찾기
    const listed = await json<PickAdminView>(await call(token, "/api/catalog/admin/picks"));
    expect(listed.data.issues.map((item) => item.id)).toEqual([today, "20261101"]);
    expect(listed.data.candidates.fresh.length).toBeGreaterThan(0);
    const found = await json<{ items: PickCandidate[] }>(await call(token, `/api/catalog/admin/picks/candidates?q=${encodeURIComponent("감귤")}`));
    expect(found.data.items.map((item) => item.cardKey)).toEqual(["group:g-citrus"]);

    // 지우기
    expect((await call(token, "/api/catalog/admin/picks/20261101", "DELETE")).status).toBe(200);
    expect((await call(token, "/api/catalog/admin/picks/20261101", "DELETE")).status).toBe(404);

    const versionAfter = await json<{ version: string | null }>(await app.fetch(new Request("http://localhost/api/catalog/version")));
    expect(versionAfter.data.version).toBe(versionBefore.data.version);
  });

  it("공개 /api/catalog/picks: 손님은 가격 잠금(0 · 앞단 재사용 끔) · 잠금을 끄면 가격 · 게시 전 회차 미리보기는 관리자만", async () => {
    await seedCatalog();
    const token = await adminToken();
    const today = pickIssueIdOf();
    await call(token, "/api/catalog/admin/picks", "POST", { id: today, items: [{ productId: "p-pear", group: "fresh" }, { productId: "p-jeot", group: "processed", note: "밥도둑" }] });
    const draftId = "20261102";
    await call(token, "/api/catalog/admin/picks", "POST", { id: draftId, published: false, items: [{ productId: "p-squid", group: "fresh" }] });

    // 회원 잠금(기본 켜짐) — 손님은 가격 0
    const guest = await app.fetch(new Request("http://localhost/api/catalog/picks"));
    expect(guest.status).toBe(200);
    expect(guest.headers.get("cache-control")).toBe("private, no-store");
    const guestView = (await json<View>(guest)).data;
    expect(guestView).toMatchObject({ mode: "issue", pricesLocked: true, issue: { id: today } });
    expect(ids(guestView, "processed")).toEqual(["p-jeot"]);
    expect(itemOf(guestView, "p-jeot").note).toBe("밥도둑");
    expect(guestView.products.every((product) => product.generalPrice === 0 && product.aPrice === 0)).toBe(true);
    // 관리자 계정은 잠금과 상관없이 가격
    const adminView = (await json<View>(await call(token, "/api/catalog/picks"))).data;
    expect(adminView.pricesLocked).toBeUndefined();
    expect(adminView.products.find((product) => product.id === "p-pear")!.generalPrice).toBe(30000);

    // 잠금을 끄면 누구나 가격 · 앞단 30초 재사용
    await openSellerGates();
    const open = await app.fetch(new Request("http://localhost/api/catalog/picks"));
    expect(open.headers.get("cache-control")).toContain("s-maxage=30");
    const openView = (await json<View>(open)).data;
    expect(openView.pricesLocked).toBeUndefined();
    expect(openView.products.find((product) => product.id === "p-jeot")!.generalPrice).toBe(18000);

    // 게시 전 회차: 손님 미리보기는 무시(마지막 게시 회차) · 관리자는 그 회차 + 재사용 끔
    const guestPreview = (await json<View>(await app.fetch(new Request(`http://localhost/api/catalog/picks?set=${draftId}&preview=1`)))).data;
    expect(guestPreview).toMatchObject({ requested: draftId, fallback: true });
    expect(guestPreview.issue?.id).not.toBe(draftId);
    const adminPreviewRes = await call(token, `/api/catalog/picks?set=${draftId}&preview=1`);
    expect(adminPreviewRes.headers.get("cache-control")).toBe("private, no-store");
    const adminPreview = (await json<View>(adminPreviewRes)).data;
    expect(adminPreview).toMatchObject({ mode: "issue", issue: { id: draftId, published: false }, fallback: false });
    expect(ids(adminPreview, "fresh")).toEqual(["p-squid"]);
  });
});
