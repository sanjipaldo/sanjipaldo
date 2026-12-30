// 주간 추천 상품(2026-12-25 관리자 요청 — 오픈채팅 단톡방에 보내는 '두고푸드 PICK' 링크, 같은 날 '이번 달'에서 '월요일마다 2주 회차'로,
// 2026-12-30 "매주 월요일 오전(점심 전)에 보내는 주 단위로" — 회차 = 월요일 ~ 그 주 일요일 7일):
// 공용 규칙(월요일 회차·한 주 기간·지금 회차·다음 보내는 날(매주 월요일)·새 회차 날짜·회차 검사·같은 상품·묶음마다 TOP 10(2026-12-26, 그 전 3개)) ·
// 자동 추천(최근 7일 주문 × 3 + 그 앞 7일 주문 + 가격 인하 + 제철 — 순위·까닭 칩은 최근 7일 판매만, 사진 있는 상품, 한 카테고리 절반(5개)까지 — 그 몫은 까닭 있는 상품만 →
// 모자라면 채움 → 점수 순, 해외직구 빼기, 품절·시즌종료 빼기, 옵션 묶음은 카드 하나) · 회차 저장(만들기·고치기·게시·지우기, 관리자만, 월요일만 —
// 예전에 만든 월요일이 아닌 회차는 날짜를 그대로 두면 고칠 수 있음) ·
// 공개 읽기(주소의 회차 → 오늘이 든 게시 회차 → 자동 추천, 게시 전 회차는 관리자 미리보기만, 앞날 회차는 그 월요일부터 메뉴에) ·
// 가격 잠금 · 공개 단가표 바뀜 표시 안 올림.
// 2026-12-26 세 번째 요청: 묶음 3개(농·축·수산물 / 가공식품 / 건강식품 — 예전 회차의 '가공·건강식품'은 지금 카테고리로 다시 나눔,
// 묶음마다 10개까지) · 카드마다 국내 배송 / 해외 배송 · 회원 전용(손님은 401, 상품 없음 — 회원·관리자는 그대로, 잠금은 관리자 > 셀러 회원).
// 로컬 테스트 DB에서만 돌립니다(운영 DB를 건드리지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PICK_DEFAULT_SUBTITLE,
  PICK_MONDAY_MESSAGE,
  PICK_ROUND_DAYS,
  activePickRound,
  isPickMonday,
  isPickRoundActive,
  newPickRoundId,
  nextPickRoundStart,
  normalizePickIssueInput,
  pickDayText,
  pickDaysBetween,
  pickDeliveryOf,
  pickGroupOfCategory,
  pickIdAddDays,
  pickIssueIdOf,
  pickMondayOf,
  pickMondayOnOrAfter,
  pickPagePath,
  pickRoundEnd,
  pickRoundPeriodText,
  pickRoundsOverlap,
  pickShareText,
  pickShareMoreLine,
  PICK_SHARE_SHOW,
  pickSubtitleOf,
  pickWeekdayOf,
  type PickAdminView,
  type PickCandidate,
  type PickGroupKey,
  type PickIssue,
  type PublicPicksView
} from "@repo/shared/monthly-picks";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "monthly-picks-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, openSellerGates, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const picks = await import("../services/monthly-picks");
const { resetSellerMembersForTest } = await import("../services/seller-members");

// 서비스 시험은 날짜를 2026-12-20(일요일, 한국 정오)로 고정 — 최근 7일 = 12/14~12/20(판매 순위), 점수에 함께 넣는 14일 = 12/7~12/20,
// 이번 주 월요일 = 12/14, 12/14(월) 회차는 오늘(12/20 일요일)까지 · 12/7(월) 회차는 12/13에 끝남
const NOW = Date.parse("2026-12-20T03:00:00Z");
// 그 앞 7일(점수에만 조금 · 순위·까닭 칩에는 안 셈) · 최근 7일(순위)
const EARLIER_DAY = "2026-12-09";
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
  return (await res.json()) as { ok: boolean; data: T; error?: { code?: string; message?: string } };
}

// 아이디·비밀번호 일반 회원가입 → 셀러 세션 쿠키(doogo_seller)
async function memberCookie(username = "pickfan01") {
  const res = await app.request("/api/seller-auth/signup", {
    method: "POST",
    headers: { host: "localhost", "Content-Type": "application/json" },
    body: JSON.stringify({ username, password: "pick2026!!", name: "김추천", email: `${username}@example.com`, phone: "01022223333", age14: true, terms: true, privacy: true, marketing: false })
  });
  expect(res.status).toBe(200);
  const line = res.headers.getSetCookie().find((value) => value.startsWith("doogo_seller="));
  expect(line).toBeTruthy();
  return line!.split(";")[0];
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
// earlier = 그 앞 7일(12/9) 판매 줄 수 · week = 최근 7일(12/18) 판매 줄 수
async function addSales(productId: string, earlier: number, week = 0) {
  const days = [...Array(earlier).fill(EARLIER_DAY), ...Array(week).fill(WEEK_DAY)];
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
 * 점수 = 최근 7일 주문 × 3 + 그 앞 7일 주문 + 가격 인하 3 + 제철 1(판매 순위·까닭 칩은 최근 7일 판매만).
 * 농·축·수산물(판매중): 부사 사과 최근 7일 3 + 그 앞 2 = 11 · 신고배 그 앞 8 + 가격 인하 = 11 · 한우(사진 없음) 그 앞 10 = 10 ·
 * 오징어 최근 7일 2 = 6 · 제주 감귤 묶음 최근 7일 1 + 그 앞 3 = 6 · 청매실(12월 제철) 1 / 절임배추 품절 · 숨긴 귤 · 지운 수박.
 * 가공식품: 간장게장 최근 7일 4 = 12 · 백명란젓 최근 7일 1 + 그 앞 8 = 11.
 * 건강식품: 캐나다 비타민(✈️ 해외 건강식품 — 해외 배송) 그 앞 6 = 6 · 홍삼정 그 앞 1 + 가격 인하 = 4 · 단백질 쉐이크 0(🚚 국내 건강식품 — 국내 배송) /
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
  // 14일(12/7~) 앞 판매는 세지 않음 — 같은 달(12/6)이어도
  await executeSql("INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, quantity, netQuantity, unitPrice, amount) VALUES ('old-1', 'old-1', '2026-12-06', 'delivered', 'p-shake', 'p-shake', 1, 1, 1, 1)");

  // 가격 인하: 신고배 35,000 → 30,000(12/10) · 홍삼정 50,000 → 45,000(12/12) / 오징어는 올림 · 사과는 30일 전 일이라 빼기
  await addPriceChange("p-pear", 35000, 30000, "2026-12-10T01:00:00.000Z");
  await addPriceChange("p-ginseng", 50000, 45000, "2026-12-12T01:00:00.000Z");
  await addPriceChange("p-squid", 10000, 12000, "2026-12-15T01:00:00.000Z");
  await addPriceChange("p-apple", 40000, 30000, "2026-10-01T01:00:00.000Z");
}

const ids = (view: View, group: PickGroupKey) => view.sections.find((section) => section.key === group)!.items.map((item) => item.productId);
const itemOf = (view: View, productId: string) => view.sections.flatMap((section) => section.items).find((item) => item.productId === productId)!;

async function saveIssue(issue: Partial<PickIssue> & { id: string; items: PickIssue["items"] }) {
  return picks.createPickIssue({ title: "", subtitle: "", published: true, ...issue }, "테스트", NOW);
}

describe("주간 추천 상품 공용 규칙", () => {
  it("묶음 나누기 · 회차 번호 · 입력 검사(월요일 · 같은 상품 · 묶음마다 TOP 10 · 빈 회차) · 카톡 문구", () => {
    expect(pickGroupOfCategory("🥕 농산")).toBe("fresh");
    expect(pickGroupOfCategory("🎁 선물세트")).toBe("fresh");
    expect(pickGroupOfCategory("🥩 축산")).toBe("fresh");
    expect(pickGroupOfCategory("🥬 김치류")).toBe("processed");
    expect(pickGroupOfCategory("🥫 식품")).toBe("processed");
    expect(pickGroupOfCategory("🌍 브랜드별")).toBe("processed");
    // 건강식품 = 국내·해외 함께(2026-12-26 세 번째 요청)
    expect(pickGroupOfCategory("✈️ 해외 건강식품")).toBe("health");
    expect(pickGroupOfCategory("🚚 국내 건강식품")).toBe("health");
    expect(pickGroupOfCategory("💊 건강식품")).toBe("health");
    expect(pickGroupOfCategory("🛒 해외직구")).toBeNull();
    // 국내 배송 / 해외 배송: 상품 배송 유형 → 카테고리 배송 유형 → 카테고리 이름('해외')
    expect(pickDeliveryOf({ productShippingType: "overseas", categoryShippingType: "domestic", categoryName: "🚚 국내 건강식품" })).toBe("overseas");
    expect(pickDeliveryOf({ productShippingType: "domestic", categoryShippingType: "overseas", categoryName: "✈️ 해외 건강식품" })).toBe("overseas");
    expect(pickDeliveryOf({ productShippingType: null, categoryShippingType: null, categoryName: "✈️ 해외 건강식품" })).toBe("overseas");
    expect(pickDeliveryOf({ productShippingType: "domestic", categoryShippingType: "domestic", categoryName: "🚚 국내 건강식품" })).toBe("domestic");
    expect(pickDeliveryOf({ categoryName: "" })).toBe("domestic");
    // 소개 글: 비었거나 예전 기본 글(두 묶음 · 격주 '2주마다')이면 지금 기본 글(매주 월요일) · 직접 쓴 글은 그대로
    expect(PICK_DEFAULT_SUBTITLE).toContain("가공식품 · 건강식품");
    expect(PICK_DEFAULT_SUBTITLE).toContain("매주 월요일");
    expect(PICK_DEFAULT_SUBTITLE).not.toContain("2주");
    expect(pickSubtitleOf("")).toBe(PICK_DEFAULT_SUBTITLE);
    expect(pickSubtitleOf("두고푸드 판매 기록과 지금 공급가로 고른 추천이에요. 농·축·수산물과 가공·건강식품 인기 순위를 확인해 보세요.")).toBe(PICK_DEFAULT_SUBTITLE);
    expect(pickSubtitleOf("두고푸드가 2주마다 판매 기록과 지금 공급가로 골라 드리는 추천이에요. 농·축·수산물 · 가공식품 · 건강식품 인기 순위를 확인해 보세요.")).toBe(PICK_DEFAULT_SUBTITLE);
    expect(pickSubtitleOf("  연말 선물 특집  ")).toBe("연말 선물 특집");
    expect(pickIssueIdOf(new Date("2026-12-24T16:00:00Z"))).toBe("20261225");
    expect(pickPagePath("20261228")).toBe("/pick?set=20261228");
    expect(pickPagePath("2026-13-01")).toBe("/pick");

    // 날짜를 안 주면 이번 주 월요일(오늘 12/20 일요일 → 12/14)
    const ok = normalizePickIssueInput({ id: "2026-12-28", title: "  이번 주  추천  ", items: [{ productId: "a", group: "fresh", note: " 산지 직송 " }] }, "20261220");
    expect(ok).toEqual({ ok: true, value: { id: "20261228", title: "이번 주 추천", subtitle: expect.any(String), items: [{ productId: "a", group: "fresh", note: "산지 직송" }], published: true } });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "processed" }], published: false }, "20261220")).toMatchObject({ ok: true, value: { id: "20261214", published: false } });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "processed" }] }, "20261214")).toMatchObject({ ok: true, value: { id: "20261214" } });
    // 월요일이 아닌 날은 거절 — 고치는 회차의 지금 번호(예전에 만든 월요일이 아닌 회차)는 그대로 둘 수 있음
    expect(normalizePickIssueInput({ id: "20261225", items: [{ productId: "a", group: "fresh" }] }, "20261220")).toEqual({ ok: false, message: PICK_MONDAY_MESSAGE });
    expect(normalizePickIssueInput({ id: "20261225", items: [{ productId: "a", group: "fresh" }] }, "20261220", { keepId: "20261225" })).toMatchObject({ ok: true, value: { id: "20261225" } });
    expect(normalizePickIssueInput({ id: "20261224", items: [{ productId: "a", group: "fresh" }] }, "20261220", { keepId: "20261225" })).toEqual({ ok: false, message: PICK_MONDAY_MESSAGE });
    expect(normalizePickIssueInput({ id: "20261332", items: [{ productId: "a", group: "fresh" }] })).toEqual({ ok: false, message: "회차 날짜를 확인해 주세요(예: 2026-12-28)." });
    expect(normalizePickIssueInput({ items: [] })).toEqual({ ok: false, message: "추천할 상품을 한 개 이상 골라 주세요." });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "fresh" }, { productId: "a", group: "processed" }] })).toEqual({ ok: false, message: "같은 상품을 두 번 골랐어요." });
    // 묶음마다 TOP 10(2026-12-26) — 10개는 되고 11개는 거절
    const tenFresh = Array.from({ length: 10 }, (_, index) => ({ productId: `f${index}`, group: "fresh" }));
    expect(normalizePickIssueInput({ items: tenFresh }, "20261220")).toMatchObject({ ok: true, value: { items: expect.arrayContaining([expect.objectContaining({ productId: "f9" })]) } });
    expect((normalizePickIssueInput({ items: tenFresh }, "20261220") as { value: { items: unknown[] } }).value.items).toHaveLength(10);
    expect(normalizePickIssueInput({ items: [...tenFresh, { productId: "f10", group: "fresh" }] })).toEqual({ ok: false, message: "농·축·수산물은 10개까지 고를 수 있어요." });
    const elevenHealth = Array.from({ length: 11 }, (_, index) => ({ productId: `h${index}`, group: "health" }));
    expect(normalizePickIssueInput({ items: elevenHealth })).toEqual({ ok: false, message: "건강식품은 10개까지 고를 수 있어요." });
    expect(normalizePickIssueInput({ items: [...tenFresh, ...elevenHealth.slice(0, 10)] }, "20261220")).toMatchObject({ ok: true });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "meat" }] })).toEqual({ ok: false, message: "추천할 상품을 다시 골라 주세요." });
    expect(normalizePickIssueInput({ items: [{ productId: "a", group: "fresh", note: "가".repeat(61) }] })).toEqual({ ok: false, message: "한 줄 메모는 60자까지 쓸 수 있어요." });

    const share = pickShareText({ title: "지금 잘 나가는 상품", period: pickRoundPeriodText("20261228"), url: "https://doogofood.site/pick?set=20261228", names: { fresh: ["신고배 7.5kg", "부사 사과 5kg"], processed: ["간장게장 1kg"], health: ["홍삼정 240g"] } });
    expect(share.split("\n")[0]).toBe("[두고푸드 PICK] 12.28(월) ~ 1.3(일) 추천 상품");
    // 묶음 머리 = 'TOP 고른 수' · 농·축·수산물 → 가공식품 → 건강식품
    expect(share).toContain("■ 농·축·수산물 TOP 2\n1. 신고배 7.5kg");
    expect(share).toContain("■ 가공식품 TOP 1\n1. 간장게장 1kg");
    expect(share).toContain("■ 건강식품 TOP 1\n1. 홍삼정 240g");
    expect(share.indexOf("■ 가공식품")).toBeLessThan(share.indexOf("■ 건강식품"));
    expect(share).toContain("▶ 가격·옵션·배송 확인");
    // 회원 전용이면 끝 줄로 가입 안내 · 빠진 묶음(예전 두 묶음 글)도 그대로 만듦
    const membersShare = pickShareText({ title: "t", period: "p", url: "u", names: { fresh: ["a"], processed: ["b"] }, membersOnly: true });
    expect(membersShare).toContain("▶ 회원 로그인하고 가격·옵션·배송 확인\nu");
    expect(membersShare).not.toContain("■ 건강식품");
    expect(share).toContain("1. 신고배 7.5kg");
    expect(share).toContain("2. 부사 사과 5kg");
    expect(share).toContain("1. 간장게장 1kg");
    expect(share.trim().endsWith("https://doogofood.site/pick?set=20261228")).toBe(true);
    // 회차 없이 자동 추천을 보낼 때는 오늘 날짜
    expect(pickShareText({ title: "t", period: pickDayText("20261225"), url: "u", names: { fresh: ["a"], processed: [], health: [] } }).split("\n")[0]).toBe("[두고푸드 PICK] 12.25(금) 추천 상품");
    // 카톡 글에는 묶음마다 3개까지 · 그 밑 줄 '… 4~10위는 아래 링크에서 더보기'(2026-12-28 관리자 요청) — 머리는 고른 수 그대로
    expect(PICK_SHARE_SHOW).toBe(3);
    const ten = Array.from({ length: 10 }, (_, index) => `상품 ${index + 1}`);
    const long = pickShareText({ title: "t", period: "p", url: "https://doogofood.site/pick", names: { fresh: ten, processed: ten.slice(0, 4), health: ten.slice(0, 3) } });
    expect(long).toContain("■ 농·축·수산물 TOP 10\n1. 상품 1\n2. 상품 2\n3. 상품 3\n… 4~10위는 아래 링크에서 더보기\n\n■ 가공식품");
    expect(long).toContain("■ 가공식품 TOP 4\n1. 상품 1\n2. 상품 2\n3. 상품 3\n… 4위는 아래 링크에서 더보기\n\n■ 건강식품");
    expect(long).toContain("■ 건강식품 TOP 3\n1. 상품 1\n2. 상품 2\n3. 상품 3\n\n▶ 가격·옵션·배송 확인\nhttps://doogofood.site/pick");
    expect(long).not.toContain("4. 상품 4");
    expect(long.split("\n").filter((line) => line.startsWith("… "))).toHaveLength(2);
    expect([pickShareMoreLine(0), pickShareMoreLine(3), pickShareMoreLine(4), pickShareMoreLine(10)]).toEqual([null, null, "… 4위는 아래 링크에서 더보기", "… 4~10위는 아래 링크에서 더보기"]);
  });

  it("날짜 계산 · 월요일 · 한 주 기간 글자 · 지금 회차(늦게 시작한 것) · 다음 보내는 날(매주 월요일) · 새 회차 날짜", () => {
    expect(PICK_ROUND_DAYS).toBe(7);
    expect(pickIdAddDays("20261228", 7)).toBe("20270104");
    expect(pickIdAddDays("20261228", 14)).toBe("20270111");
    expect(pickIdAddDays("20270101", -1)).toBe("20261231");
    expect(pickIdAddDays("nope", 1)).toBe("");
    expect(pickWeekdayOf("20261225")).toBe(5);
    expect(pickWeekdayOf("20261227")).toBe(0);
    expect(isPickMonday("20261228")).toBe(true);
    expect(isPickMonday("20261225")).toBe(false);
    expect(pickMondayOf("20261227")).toBe("20261221");
    expect(pickMondayOf("20261221")).toBe("20261221");
    expect(pickMondayOf("20270101")).toBe("20261228");
    expect(pickMondayOnOrAfter("20261225")).toBe("20261228");
    expect(pickMondayOnOrAfter("20261228")).toBe("20261228");
    expect(pickRoundEnd("20261228")).toBe("20270103");
    expect(pickDayText("20261228")).toBe("12.28(월)");
    expect(pickDayText("20261228", "long")).toBe("12월 28일(월)");
    expect(pickRoundPeriodText("20261228")).toBe("12.28(월) ~ 1.3(일)");
    expect(pickRoundPeriodText("20261228", "long")).toBe("12월 28일(월) ~ 1월 3일(일)");
    expect(pickRoundPeriodText("bad")).toBe("");
    expect(pickDaysBetween("20261225", "20261228")).toBe(3);
    expect(pickDaysBetween("20261228", "20261225")).toBe(-3);
    expect(Number.isNaN(pickDaysBetween("x", "20261225"))).toBe(true);
    // 한 주 기간: 시작 월요일 ~ 그 주 일요일
    expect(isPickRoundActive("20261214", "20261214")).toBe(true);
    expect(isPickRoundActive("20261214", "20261220")).toBe(true);
    expect(isPickRoundActive("20261214", "20261221")).toBe(false);
    expect(isPickRoundActive("20261214", "20261227")).toBe(false);
    expect(isPickRoundActive("20261214", "20261213")).toBe(false);
    // 월요일 회차끼리는 겹치지 않음 — 예전에 만든 월요일이 아닌 회차(12/16 수 ~ 12/22 화)만 앞뒤 월요일 회차와 겹침
    expect(pickRoundsOverlap("20261214", "20261221")).toBe(false);
    expect(pickRoundsOverlap("20261221", "20261214")).toBe(false);
    expect(pickRoundsOverlap("20261216", "20261221")).toBe(true);
    expect(pickRoundsOverlap("20261214", "20261216")).toBe(true);
    expect(pickRoundsOverlap("20261214", "20261228")).toBe(false);
    expect(pickRoundsOverlap("20261228", "20261214")).toBe(false);

    const issues = [
      { id: "20261228", published: true },
      { id: "20261221", published: false },
      { id: "20261214", published: true },
      { id: "20261207", published: true },
      { id: "20261130", published: true }
    ];
    // 12/25: 이번 주 12/21 회차는 게시 전이고 12/14 회차는 12/20에 끝나 지금 회차 없음 · 앞날 12/28은 아직
    expect(activePickRound(issues, "20261225")).toBeNull();
    expect(activePickRound(issues, "20261220")?.id).toBe("20261214");
    expect(activePickRound(issues, "20261213")?.id).toBe("20261207");
    expect(activePickRound(issues, "20261228")?.id).toBe("20261228");
    expect(activePickRound(issues, "20270103")?.id).toBe("20261228");
    expect(activePickRound(issues, "20270104")).toBeNull();
    expect(activePickRound([{ id: "20261214", published: false }], "20261220")).toBeNull();
    // 예전에 만든 월요일이 아닌 회차(12/16 수)와 월요일 회차가 겹치는 날에는 늦게 시작한 회차
    expect(activePickRound([{ id: "20261216", published: true }, { id: "20261214", published: true }], "20261220")?.id).toBe("20261216");
    expect(activePickRound([{ id: "20261216", published: true }, { id: "20261221", published: true }], "20261222")?.id).toBe("20261221");
    // 다음 보내는 날 = 매주 월요일: 지금 회차 다음 월요일(월요일 회차면 시작 + 7일), 지금 회차가 없으면 오늘(월요일) 또는 다음 월요일
    expect(nextPickRoundStart(issues, "20261225")).toBe("20261228");
    expect(nextPickRoundStart(issues, "20261220")).toBe("20261221");
    expect(nextPickRoundStart(issues, "20261228")).toBe("20270104");
    expect(nextPickRoundStart([], "20261225")).toBe("20261228");
    expect(nextPickRoundStart([], "20261228")).toBe("20261228");
    expect(nextPickRoundStart([{ id: "20261221", published: true }], "20261221")).toBe("20261228");
    expect(nextPickRoundStart([{ id: "20261221", published: true }], "20261225")).toBe("20261228");
    // 예전에 만든 월요일이 아닌 회차(12/23 수 ~ 12/29 화)가 지금 회차여도 그 안의 다음 월요일(12/28) — 월요일을 건너뛰지 않음
    expect(nextPickRoundStart([{ id: "20261223", published: true }], "20261225")).toBe("20261228");
    expect(nextPickRoundStart([{ id: "20261223", published: true }], "20261228")).toBe("20261228");
    // 새 회차 날짜 = 다음 보내는 날부터 한 주씩, 아직 없는 첫 월요일
    expect(newPickRoundId([], "20261225")).toBe("20261228");
    expect(newPickRoundId(issues, "20261225")).toBe("20270104");
    expect(newPickRoundId([{ id: "20261221", published: true }, { id: "20261228", published: false }], "20261225")).toBe("20270104");
    expect(newPickRoundId([{ id: "20261228", published: false }, { id: "20270104", published: true }], "20261225")).toBe("20270111");
  });
});

describe("자동 추천 · 관리자 후보(서비스, 2026-12-20 기준)", () => {
  it("점수 순 · 사진 있는 상품 먼저 · 한 카테고리 절반(5개)까지 · 품절/숨김/해외직구 빼기 · 옵션 묶음은 카드 하나 · 까닭(순위·가격 인하·제철)", async () => {
    await seedCatalog();
    const admin = await picks.getPicksAdmin(NOW);
    expect(admin).toMatchObject({ today: "20261220", sales: { twoWeekFrom: "2026-12-07", weekFrom: "2026-12-14", to: "2026-12-20" }, issues: [] });
    expect(admin).not.toHaveProperty("month");
    // 사과(11, 최근 7일 3) · 신고배(11, 최근 7일 0 — 점수가 같으면 최근 7일 주문이 많은 상품 먼저) · 한우(10) · 오징어(6, 최근 7일 2) ·
    // 감귤 묶음(6, 최근 7일 1) · 청매실(1) — 절임배추(품절)·숨긴 귤·지운 수박 없음
    expect(admin.candidates.fresh.map((item) => item.productId)).toEqual(["p-apple", "p-pear", "p-beef", "p-squid", "p-citrus5", "p-plum"]);
    expect(admin.candidates.processed.map((item) => item.productId)).toEqual(["p-crab", "p-jeot"]);
    expect(admin.candidates.health.map((item) => item.productId)).toEqual(["p-vita", "p-ginseng", "p-shake"]);
    // 자동 추천 TOP 10: 사진 있는 5개(농산 4 · 수산 1)로 모자라 사진 없는 한우까지 채우고 점수 순(한우 10점은 3위) ·
    // 가공식품 2개 · 건강식품 3개 모두(쉐이크는 0점이라 맨 뒤)
    expect(admin.auto).toEqual({
      fresh: ["p-apple", "p-pear", "p-beef", "p-squid", "p-citrus5", "p-plum"],
      processed: ["p-crab", "p-jeot"],
      health: ["p-vita", "p-ginseng", "p-shake"]
    });
    // 국내 배송 / 해외 배송(상품·카테고리 배송 유형)
    expect(admin.candidates.health.map((item) => [item.productId, item.delivery])).toEqual([["p-vita", "overseas"], ["p-ginseng", "domestic"], ["p-shake", "domestic"]]);
    expect(admin.candidates.fresh.every((item) => item.delivery === "domestic")).toBe(true);

    const citrus = admin.candidates.fresh.find((item) => item.cardKey === "group:g-citrus") as PickCandidate;
    expect(citrus).toMatchObject({
      productId: "p-citrus5", name: "제주 감귤", optionCount: 2, imageUrl: "https://img.example/g-citrus.jpg", categoryName: "🥕 농산",
      generalPrice: 15000, studentPrice: 14000, status: "on_sale", twoWeekOrders: 4, weekOrders: 1, weekRank: 3, score: 6
    });
    // 판매 순위·까닭 칩은 최근 7일 판매만(2026-12-30 주간 — '최근 2주 판매 N위' 칩은 없앰)
    expect(citrus).not.toHaveProperty("twoWeekRank");
    expect(citrus.reasons.map((reason) => reason.label)).toEqual(["최근 7일 판매 3위"]);
    const apple = admin.candidates.fresh[0];
    expect(apple).toMatchObject({ productId: "p-apple", twoWeekOrders: 5, weekOrders: 3, weekRank: 1, previousPrice: null, score: 11 });
    expect(apple.reasons.map((reason) => reason.label)).toEqual(["최근 7일 판매 1위"]);
    expect(admin.candidates.fresh.find((item) => item.productId === "p-squid")).toMatchObject({ weekOrders: 2, weekRank: 2, score: 6 });
    expect(admin.candidates.processed.map((item) => [item.productId, item.weekRank, item.score])).toEqual([["p-crab", 1, 12], ["p-jeot", 2, 11]]);
    // 그 앞 7일에만 팔린 상품은 판매 순위 칩 없음(점수에만 조금) — 신고배는 가격 인하만 · 한우·비타민은 까닭 없음
    const pear = admin.candidates.fresh.find((item) => item.productId === "p-pear")!;
    expect(pear).toMatchObject({ twoWeekOrders: 8, weekOrders: 0, weekRank: null, previousPrice: 35000, score: 11 });
    expect(pear.reasons.map((reason) => reason.kind)).toEqual(["price_down"]);
    expect(admin.candidates.fresh.find((item) => item.productId === "p-beef")).toMatchObject({ twoWeekOrders: 10, weekOrders: 0, weekRank: null, reasons: [] });
    expect(admin.candidates.health.find((item) => item.productId === "p-vita")).toMatchObject({ twoWeekOrders: 6, weekOrders: 0, weekRank: null, reasons: [] });
    const plum = admin.candidates.fresh.find((item) => item.productId === "p-plum")!;
    expect(plum).toMatchObject({ inSeason: true, twoWeekOrders: 0, score: 1 });
    expect(plum.reasons).toEqual([{ kind: "in_season", label: "12월 제철" }]);
    // 오징어는 가격을 올렸고, 사과는 30일 전 인하라 '가격 인하' 없음
    expect(admin.candidates.fresh.find((item) => item.productId === "p-squid")!.previousPrice).toBeNull();
    expect(admin.candidates.fresh.find((item) => item.productId === "p-apple")!.previousPrice).toBeNull();
    expect(admin.candidates.health.find((item) => item.productId === "p-ginseng")).toMatchObject({ previousPrice: 50000, twoWeekOrders: 1, score: 4 });
    // 14일 앞 판매(단백질 쉐이크 12/6)는 세지 않음
    expect(admin.candidates.health.find((item) => item.productId === "p-shake")).toMatchObject({ twoWeekOrders: 0, weekOrders: 0, weekRank: null, reasons: [] });

    // 상품 찾기: 옵션 이름까지 · 품절도 상태와 함께 · 해외직구는 빼기
    expect((await picks.searchPickCandidates("3kg", NOW)).map((item) => item.cardKey)).toEqual(["group:g-citrus"]);
    expect(await picks.searchPickCandidates("절임배추", NOW)).toMatchObject([{ productId: "p-cabbage", status: "sold_out" }]);
    expect(await picks.searchPickCandidates("오메가3", NOW)).toEqual([]);
    expect((await picks.searchPickCandidates("수산", NOW)).map((item) => item.productId)).toEqual(["p-squid"]);
    expect(await picks.searchPickCandidates("   ", NOW)).toEqual([]);
  });

  it("자동 추천 TOP 10: 한 카테고리는 절반(5개)까지 · 그 몫은 까닭(판매 10위 안·가격 인하·제철)이 있는 상품만 · 모자라면 사진 있는 상품으로 채움 · 사진 없는 상품은 빼기 · 01~10위는 점수 순", async () => {
    await addCategory("c-farm", "🥕 농산", "domestic", 10);
    await addCategory("c-sea", "🐟 수산", "domestic", 20);
    await addCategory("c-meat", "🥩 축산", "domestic", 30);
    // 농산 8개(최근 7일 10~3건 = 30~9점 · 판매 2~9위) · 수산 6개 · 축산 1개(사진 없음, 12건 = 36점 · 1위) — 이름이 비슷하면 옵션 카드 하나로 묶이므로 모두 다른 이름
    const farmNames = ["부사 사과", "신고배", "샤인머스캣", "한라봉", "꿀고구마", "대저 토마토", "성주 참외", "논산 딸기"];
    for (const [index, name] of farmNames.entries()) {
      await addProduct({ id: `f${index + 1}`, name: `${name} 2kg`, categoryId: "c-farm", price: 10000, order: 10 + index });
      await addSales(`f${index + 1}`, 0, 10 - index);
    }
    // 수산: s1 2건 6점(판매 10위) · s2 1건 3점(판매 11위 — 까닭 없음) · s3~s5 12월 제철(판매 없음, 1점) · s6 0점(까닭 없음)
    const sea: Array<[string, number, boolean]> = [
      ["완도 전복", 2, false], ["제주 갈치", 1, false], ["통영 굴", 0, true], ["여수 새조개", 0, true], ["포항 과메기", 0, true], ["남해 멸치", 0, false]
    ];
    for (const [index, [name, sold, season]] of sea.entries()) {
      await addProduct({ id: `s${index + 1}`, name: `${name} 1kg`, categoryId: "c-sea", price: 10000, order: 30 + index, season: season ? [12, 12] : undefined });
      await addSales(`s${index + 1}`, 0, sold);
    }
    await addProduct({ id: "m1", name: "한돈 삼겹살 1kg", categoryId: "c-meat", price: 10000, order: 40, image: false });
    await addSales("m1", 0, 12);

    const admin = await picks.getPicksAdmin(NOW);
    // 농산은 5개(f1~f5)까지 먼저 → 까닭이 있는 수산(s1 판매 10위 · s3~s5 제철) → 남은 한 칸은 사진 있는 상품 점수 순(f6) —
    // f7·f8(12·9점)은 수산 제철(1점)보다 높아도 농산 몫이 차서 빠지고, s2(3점)·s6(0점)은 까닭이 없어 빠지고, 사진 없는 축산(36점)도 빠짐
    expect(admin.auto.fresh).toEqual(["f1", "f2", "f3", "f4", "f5", "f6", "s1", "s3", "s4", "s5"]);
    expect(admin.auto.processed).toEqual([]);
    expect(admin.auto.health).toEqual([]);
    expect(admin.candidates.fresh.map((item) => item.productId).slice(0, 3)).toEqual(["m1", "f1", "f2"]);

    const view = (await picks.getPublicPicks({ now: NOW })) as View;
    expect(ids(view, "fresh")).toEqual(["f1", "f2", "f3", "f4", "f5", "f6", "s1", "s3", "s4", "s5"]);
    const fresh = view.sections.find((section) => section.key === "fresh")!;
    expect(fresh.items.map((item) => item.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // 고른 10개 모두 까닭 칩이 있음(빈 카드 없음)
    expect(fresh.items.every((item) => item.reasons.length > 0)).toBe(true);
    expect(itemOf(view, "s1").reasons.map((reason) => reason.label)).toEqual(["최근 7일 판매 10위"]);
    expect(itemOf(view, "s3").reasons.map((reason) => reason.label)).toEqual(["12월 제철"]);
    expect(ids(view, "processed")).toEqual([]);
  });

  it("자동 추천 TOP 10: 다른 카테고리에 까닭 있는 상품이 없으면 몫이 찬 카테고리라도 점수 순으로 채움 — 판매 없는 해외 건강식품(까닭 없음)보다 국내 건강식품 6~10위", async () => {
    await addCategory("c-food", "🥫 식품", "domestic", 50);
    await addCategory("c-health", "🚚 국내 건강식품", "domestic", 60);
    await addCategory("c-ovs", "✈️ 해외 건강식품", "overseas", 70);
    // 국내 건강식품 12개 중 사진 있는 11개(최근 7일 판매 12~2건 · 판매 1~11위) + 사진 없는 1개 · 해외 건강식품 3개(판매 없음 · 까닭 없음) · 식품 1개
    const healthNames = ["홍삼정", "녹용진액", "흑마늘즙", "도라지청", "양배추즙", "석류즙", "배도라지즙", "생강청", "유자청", "마카정", "프로폴리스", "쏘팔메토"];
    for (const [index, name] of healthNames.entries()) {
      await addProduct({ id: `h${index + 1}`, name: `${name} 1박스`, categoryId: "c-health", price: 30000, order: 10 + index, image: index !== 11 });
      await addSales(`h${index + 1}`, 0, 12 - index);
    }
    for (const [index, name] of ["캐나다 오메가3", "독일 유산균", "미국 비타민D"].entries()) {
      await addProduct({ id: `o${index + 1}`, name: `${name} 1통`, categoryId: "c-ovs", price: 20000, order: 40 + index });
    }
    await addProduct({ id: "d1", name: "간장게장 1kg", categoryId: "c-food", price: 20000, order: 60 });
    await addSales("d1", 0, 1);
    const admin = await picks.getPicksAdmin(NOW);
    // 국내 건강식품은 판매 10위 안 5개(h1~h5)만 먼저 → 해외 건강식품은 까닭이 없어 그 몫에 들지 않음 → 사진 있는 상품 점수 순(h6~h10)
    expect(admin.auto.health).toEqual(["h1", "h2", "h3", "h4", "h5", "h6", "h7", "h8", "h9", "h10"]);
    // 가공식품(식품)은 따로 — 건강식품 몫과 섞이지 않음
    expect(admin.auto.processed).toEqual(["d1"]);
    const view = (await picks.getPublicPicks({ now: NOW })) as View;
    const health = view.sections.find((section) => section.key === "health")!;
    expect(health).toMatchObject({ label: "건강식품" });
    expect(health.items.every((item) => item.reasons.length > 0 && item.delivery === "domestic")).toBe(true);
    expect(ids(view, "processed")).toEqual(["d1"]);
  });

  it("공개: 회차가 없으면 자동 추천(가격 · 내리기 전 가격 · 쓰는 배송 정책만) · 가격 잠금이면 0", async () => {
    await seedCatalog();
    const view = (await picks.getPublicPicks({ now: NOW })) as View;
    expect(view).toMatchObject({ mode: "auto", issue: null, requested: null, fallback: false, issues: [] });
    expect(view).not.toHaveProperty("month");
    expect(ids(view, "fresh")).toEqual(["p-apple", "p-pear", "p-beef", "p-squid", "p-citrus5", "p-plum"]);
    expect(ids(view, "processed")).toEqual(["p-crab", "p-jeot"]);
    expect(ids(view, "health")).toEqual(["p-vita", "p-ginseng", "p-shake"]);
    expect(itemOf(view, "p-apple")).toMatchObject({ rank: 1, previousPrice: null, status: "on_sale", note: "", delivery: "domestic" });
    expect(itemOf(view, "p-pear")).toMatchObject({ rank: 2, previousPrice: 35000, status: "on_sale", note: "", delivery: "domestic" });
    expect(itemOf(view, "p-plum")).toMatchObject({ rank: 6 });
    expect(itemOf(view, "p-shake")).toMatchObject({ rank: 3, delivery: "domestic" });
    // 건강식품 카드마다 국내 배송 / 해외 배송
    expect(itemOf(view, "p-vita")).toMatchObject({ rank: 1, delivery: "overseas" });
    expect(itemOf(view, "p-ginseng")).toMatchObject({ rank: 2, delivery: "domestic" });
    expect(itemOf(view, "p-pear").reasons.map((reason) => reason.label)).toEqual(["가격 인하"]);
    expect(itemOf(view, "p-apple").reasons.map((reason) => reason.label)).toEqual(["최근 7일 판매 1위"]);
    expect(itemOf(view, "p-squid").reasons.map((reason) => reason.label)).toEqual(["최근 7일 판매 2위"]);
    expect(view.sections.map((section) => section.label)).toEqual(["농·축·수산물", "가공식품", "건강식품"]);
    expect(view.sections.map((section) => section.key)).toEqual(["fresh", "processed", "health"]);
    expect(view.subtitle).toBe(PICK_DEFAULT_SUBTITLE);
    // 감귤 옵션 묶음 카드는 옵션 상품 둘 다
    expect(view.products.map((product) => product.id).sort()).toEqual([
      "p-apple", "p-beef", "p-citrus3", "p-citrus5", "p-crab", "p-ginseng", "p-jeot", "p-pear", "p-plum", "p-shake", "p-squid", "p-vita"
    ]);
    expect(view.products.find((product) => product.id === "p-pear")).toMatchObject({ generalPrice: 30000, aPrice: 29000 });
    expect(view.products.some((product) => "costPrice" in product)).toBe(false);
    expect(view.shippingPolicies.map((policy) => policy.id)).toEqual(["sp-farm"]);

    const locked = picks.lockPicksView(view) as View;
    expect(locked.pricesLocked).toBe(true);
    expect(locked.products.every((product) => product.generalPrice === 0 && product.aPrice === 0 && (product.salePrice ?? null) === null)).toBe(true);
    expect(locked.sections.flatMap((section) => section.items).every((item) => item.previousPrice === null)).toBe(true);
    // 배송 표시는 가격이 아니라 그대로
    expect(locked.sections.flatMap((section) => section.items).find((item) => item.productId === "p-vita")!.delivery).toBe("overseas");
    // 원래 응답은 그대로(같은 서버 기억을 고치지 않음)
    expect(view.products.find((product) => product.id === "p-pear")!.generalPrice).toBe(30000);
  });

  it("공개: 오늘이 든 게시 회차(한 주) · 월요일 회차끼리는 겹치지 않음 · 앞날 회차는 그 월요일부터 · 옵션 묶음 카드 · 메모 · 게시 전 회차는 미리보기만 · 지난 회차 링크 · 모두 숨긴 상품이면 자동", async () => {
    await seedCatalog();
    await saveIssue({ id: "20261123", title: "11월 넷째 주 추천", items: [{ productId: "p-apple", group: "fresh", note: "" }] });
    // 11/23 회차는 11/29에 끝남 → 12/20에는 자동 추천(주소 없이)
    expect((await picks.getPublicPicks({ now: NOW })).mode).toBe("auto");

    await saveIssue({ id: "20261207", title: "준비 중", published: false, items: [{ productId: "p-plum", group: "fresh", note: "" }] });
    await saveIssue({
      id: "20261214",
      title: "연말 선물 추천",
      items: [
        { productId: "p-citrus3", group: "fresh", note: "새콤달콤 제철 감귤" },
        { productId: "p-citrus5", group: "fresh", note: "" },
        { productId: "p-beef", group: "fresh", note: "" },
        { productId: "p-ginseng", group: "processed", note: "명절 선물로 좋아요" },
        { productId: "p-shake", group: "processed", note: "" }
      ]
    });
    await saveIssue({ id: "20261221", title: "다음 회차", items: [{ productId: "p-squid", group: "fresh", note: "" }] });

    // 12/20(일): 이번 주 12/14 회차(12/14~12/20)가 메뉴에 — 앞날 12/21은 아직
    const latest = (await picks.getPublicPicks({ now: NOW })) as View;
    expect(latest).toMatchObject({ mode: "issue", title: "연말 선물 추천", fallback: false, requested: null, issue: { id: "20261214", published: true } });
    // 감귤 3kg·5kg는 같은 카드 → 하나만, 순번은 다시 1부터
    expect(ids(latest, "fresh")).toEqual(["p-citrus3", "p-beef"]);
    expect(itemOf(latest, "p-citrus3")).toMatchObject({ rank: 1, note: "새콤달콤 제철 감귤" });
    expect(itemOf(latest, "p-beef")).toMatchObject({ rank: 2 });
    // 예전 회차(두 묶음)에 '가공·건강식품'으로 저장한 건강식품은 지금 카테고리로 건강식품 묶음에(순번 다시 1부터)
    expect(ids(latest, "processed")).toEqual([]);
    expect(ids(latest, "health")).toEqual(["p-ginseng", "p-shake"]);
    expect(itemOf(latest, "p-ginseng")).toMatchObject({ rank: 1, note: "명절 선물로 좋아요", previousPrice: 50000, delivery: "domestic" });
    expect(itemOf(latest, "p-shake")).toMatchObject({ rank: 2 });
    // 옵션 묶음이면 옵션 상품 모두 + 묶음
    expect(latest.products.map((product) => product.id).sort()).toEqual(["p-beef", "p-citrus3", "p-citrus5", "p-ginseng", "p-shake"]);
    expect(latest.groups).toMatchObject([{ id: "g-citrus", productIds: ["p-citrus3", "p-citrus5"] }]);
    // 지난 회차 목록은 시작한 게시 회차만(최근 것부터) — 앞날 12/21·게시 전 12/7 없음
    expect(latest.issues.map((issue) => issue.id)).toEqual(["20261214", "20261123"]);

    // 앞날 회차도 카톡 링크(?set=)로는 바로 보임 · 12/21(월)부터는 메뉴에도
    const future = (await picks.getPublicPicks({ set: "20261221", now: NOW })) as View;
    expect(future).toMatchObject({ mode: "issue", requested: "20261221", fallback: false, issue: { id: "20261221" } });
    expect(ids(future, "fresh")).toEqual(["p-squid"]);
    const monday = Date.parse("2026-12-21T03:00:00Z");
    const nextRound = (await picks.getPublicPicks({ now: monday })) as View;
    expect(nextRound).toMatchObject({ mode: "issue", issue: { id: "20261221" } });
    expect(nextRound.issues.map((issue) => issue.id)).toEqual(["20261221", "20261214", "20261123"]);
    // 12/21 회차는 그 주 일요일(12/27)까지 · 12/28(월)부터는 그 주 회차가 없으면 자동 추천
    expect(await picks.getPublicPicks({ now: Date.parse("2026-12-27T03:00:00Z") })).toMatchObject({ mode: "issue", issue: { id: "20261221" } });
    expect((await picks.getPublicPicks({ now: Date.parse("2026-12-28T03:00:00Z") })).mode).toBe("auto");

    // 게시 전 회차: 주소로 열면 메뉴와 같은 회차로(fallback) · 관리자 미리보기만 그 회차
    const hidden = (await picks.getPublicPicks({ set: "20261207", now: NOW })) as View;
    expect(hidden).toMatchObject({ requested: "20261207", fallback: true, issue: { id: "20261214" } });
    const preview = (await picks.getPublicPicks({ set: "20261207", preview: true, now: NOW })) as View;
    expect(preview).toMatchObject({ requested: "20261207", fallback: false, mode: "issue", issue: { id: "20261207", published: false } });
    expect(ids(preview, "fresh")).toEqual(["p-plum"]);
    expect(itemOf(preview, "p-plum").reasons).toEqual([{ kind: "in_season", label: "12월 제철" }]);

    // 12/7을 게시해도 12/13에 끝난 회차라 12/20 메뉴는 그대로 12/14(월요일 회차끼리는 겹치지 않음) · 주소로는 12/7
    await picks.setPickIssuePublished("20261207", true, "테스트", NOW);
    expect(await picks.getPublicPicks({ now: NOW })).toMatchObject({ mode: "issue", issue: { id: "20261214" } });
    expect(await picks.getPublicPicks({ set: "20261207", now: NOW })).toMatchObject({ mode: "issue", fallback: false, issue: { id: "20261207" } });
    await picks.setPickIssuePublished("20261207", false, "테스트", NOW);

    // 끝난 회차도 주소로는 그 회차 · 잘못된 주소는 메뉴와 같은 회차
    const november = (await picks.getPublicPicks({ set: "20261123", now: NOW })) as View;
    expect(november).toMatchObject({ mode: "issue", issue: { id: "20261123" }, fallback: false });
    expect(await picks.getPublicPicks({ set: "abc", now: NOW })).toMatchObject({ requested: null, fallback: true, issue: { id: "20261214" } });
    expect(await picks.getPublicPicks({ set: "20261130", now: NOW })).toMatchObject({ requested: "20261130", fallback: true, issue: { id: "20261214" } });

    // 모두 숨긴·지운·없는 상품이면 자동 추천으로(fallback)
    await saveIssue({ id: "20261130", items: [{ productId: "p-hidden", group: "fresh", note: "" }, { productId: "p-gone", group: "fresh", note: "" }, { productId: "nope", group: "processed", note: "" }] });
    const empty = (await picks.getPublicPicks({ set: "20261130", now: NOW })) as View;
    expect(empty).toMatchObject({ mode: "auto", fallback: true, issue: null, requested: "20261130" });
    expect(ids(empty, "fresh")).toEqual(["p-apple", "p-pear", "p-beef", "p-squid", "p-citrus5", "p-plum"]);

    // 관리자 화면: 회차 상품 요약(숨김·지운 상품도 이름으로)
    const admin = (await picks.getPicksAdmin(NOW)) as PickAdminView;
    expect(admin.issues.map((issue) => issue.id)).toEqual(["20261221", "20261214", "20261207", "20261130", "20261123"]);
    expect(admin.products["p-hidden"]).toMatchObject({ name: "숨긴 귤 5kg", status: "hidden", group: "fresh" });
    expect(admin.products["p-gone"]).toMatchObject({ name: "지운 수박 8kg", status: "hidden" });
    expect(admin.products["nope"]).toMatchObject({ name: "지운 상품", status: "hidden", group: null });
    expect(admin.products["p-citrus3"]).toMatchObject({ name: "제주 감귤", optionCount: 2, status: "on_sale", group: "fresh" });
  });

  it("월요일 회차 전에 만든 월요일이 아닌 회차: 메뉴·주소 그대로 · 날짜를 두면 고치기 · 다른 월요일이 아닌 날로는 못 옮김 · 월요일로 옮기기", async () => {
    await seedCatalog();
    // 예전(이번 달 추천) 모양으로 저장된 회차 — 12/16(수) 시작
    const legacy = { id: "20261216", title: "예전 회차", subtitle: "", items: [{ productId: "p-pear", group: "fresh", note: "" }], published: true, createdAt: "2026-12-16T00:00:00.000Z", updatedAt: "2026-12-16T00:00:00.000Z", publishedAt: "2026-12-16T00:00:00.000Z", updatedBy: "예전" };
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?)", [picks.MONTHLY_PICKS_KEY, JSON.stringify({ issues: [legacy] }), "2026-12-16T00:00:00.000Z"]);
    picks.resetMonthlyPicksForTest();

    // 12/16 ~ 12/22가 기간(한 주) — 12/20 메뉴에 보이고 주소로도
    expect(await picks.getPublicPicks({ now: NOW })).toMatchObject({ mode: "issue", issue: { id: "20261216" } });
    expect(await picks.getPublicPicks({ set: "20261216", now: NOW })).toMatchObject({ mode: "issue", fallback: false });

    const kept = await picks.updatePickIssue("20261216", { title: "고친 예전 회차", items: [{ productId: "p-apple", group: "fresh" }] }, "테스트", NOW);
    expect(kept).toMatchObject({ id: "20261216", title: "고친 예전 회차", items: [{ productId: "p-apple" }], published: true, publishedAt: "2026-12-16T00:00:00.000Z" });
    await expect(picks.updatePickIssue("20261216", { id: "20261217", items: [{ productId: "p-apple", group: "fresh" }] }, "테스트", NOW)).rejects.toMatchObject({ status: 400, message: PICK_MONDAY_MESSAGE });
    const moved = await picks.updatePickIssue("20261216", { id: "2026-12-14", items: [{ productId: "p-apple", group: "fresh" }] }, "테스트", NOW);
    expect(moved).toMatchObject({ id: "20261214", published: true, publishedAt: "2026-12-16T00:00:00.000Z" });
    expect((await picks.getPicksAdmin(NOW)).issues.map((issue) => issue.id)).toEqual(["20261214"]);
  });

  it("회차 상품은 지금 카테고리 묶음으로 보여 주고 묶음마다 10개까지 — 다른 묶음으로 저장된 상품이 넘치면 뒤에서 뺌", async () => {
    await addCategory("c-farm", "🥕 농산", "domestic", 10);
    await addCategory("c-ovs", "✈️ 해외 건강식품", "overseas", 70);
    const farm = ["사과", "배", "감귤", "한라봉", "고구마", "감자", "양파", "당근", "단호박", "딸기", "참외"];
    for (const [index, name] of farm.entries()) await addProduct({ id: `f${index + 1}`, name: `${name} 3kg`, categoryId: "c-farm", price: 10000, order: index });
    await addProduct({ id: "o1", name: "캐나다 오메가3 1통", categoryId: "c-ovs", price: 20000, order: 50 });
    // 농산 10개는 농·축·수산물, 11번째 농산(f11)과 해외 건강식품(o1)은 예전처럼 가공·건강식품(processed)으로 저장된 회차
    await saveIssue({
      id: "20261214",
      items: [
        ...farm.slice(0, 10).map((_, index) => ({ productId: `f${index + 1}`, group: "fresh" as const, note: "" })),
        { productId: "f11", group: "processed", note: "" },
        { productId: "o1", group: "processed", note: "직구 인기" }
      ]
    });
    const view = (await picks.getPublicPicks({ now: NOW })) as View;
    expect(view).toMatchObject({ mode: "issue", issue: { id: "20261214" } });
    expect(ids(view, "fresh")).toEqual(["f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10"]);
    expect(ids(view, "processed")).toEqual([]);
    expect(ids(view, "health")).toEqual(["o1"]);
    expect(itemOf(view, "o1")).toMatchObject({ rank: 1, note: "직구 인기", delivery: "overseas" });
  });
});

describe("추천 상품 API(관리자 회차 · 공개)", () => {
  it("관리자만 · 만들기 201(날짜를 안 주면 이번 주 월요일) · 같은 월요일 409 · 월요일이 아니면 400 · 검사 400 · 고치기(날짜 바꾸기) · 게시 켜기/끄기 · 지우기 · 후보 찾기 · 공개 단가표 바뀜 표시 그대로", async () => {
    await seedCatalog();
    await openSellerGates();
    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/picks"))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await call(user.token, "/api/catalog/admin/picks")).status).toBe(403);

    const token = await adminToken();
    const versionBefore = await json<{ version: string | null }>(await app.fetch(new Request("http://localhost/api/catalog/version")));
    // 시험은 실제 오늘 날짜로 — 날짜를 안 주면 이번 주 월요일 회차
    const monday = pickMondayOf(pickIssueIdOf());

    const bad = await call(token, "/api/catalog/admin/picks", "POST", { items: [] });
    expect(bad.status).toBe(400);
    expect((await json(bad)).error?.message).toBe("추천할 상품을 한 개 이상 골라 주세요.");
    const eleven = await call(token, "/api/catalog/admin/picks", "POST", { items: Array.from({ length: 11 }, (_, index) => ({ productId: `x-${index}`, group: "processed" })) });
    expect(eleven.status).toBe(400);
    expect((await json(eleven)).error?.message).toBe("가공식품은 10개까지 고를 수 있어요.");
    expect((await call(token, "/api/catalog/admin/picks", "POST", "nope")).status).toBe(400);

    const created = await call(token, "/api/catalog/admin/picks", "POST", {
      title: "이번 주 두고푸드 PICK",
      items: [{ productId: "p-pear", group: "fresh", note: "당도 좋아요" }, { productId: "p-crab", group: "processed" }]
    });
    expect(created.status).toBe(201);
    const issue = (await json<{ issue: PickIssue }>(created)).data.issue;
    expect(issue).toMatchObject({ id: monday, title: "이번 주 두고푸드 PICK", published: true, updatedBy: "Test User", items: [{ productId: "p-pear", group: "fresh", note: "당도 좋아요" }, { productId: "p-crab", group: "processed", note: "" }] });
    expect(issue.publishedAt).toBeTruthy();
    const again = await call(token, "/api/catalog/admin/picks", "POST", { items: [{ productId: "p-pear", group: "fresh" }] });
    expect(again.status).toBe(409);
    expect((await json(again)).error?.message).toBe("같은 월요일에 시작하는 회차가 이미 있어요. 그 회차를 고치거나 다른 월요일을 골라 주세요.");

    // 회차는 월요일에 시작 — 일요일(11/1)은 거절
    const sunday = await call(token, "/api/catalog/admin/picks", "POST", { id: "2026-11-01", published: false, items: [{ productId: "p-apple", group: "fresh" }] });
    expect(sunday.status).toBe(400);
    expect((await json(sunday)).error?.message).toBe(PICK_MONDAY_MESSAGE);
    // 다른 월요일 회차(게시 전)
    const draft = await call(token, "/api/catalog/admin/picks", "POST", { id: "2026-11-02", published: false, items: [{ productId: "p-apple", group: "fresh" }] });
    expect(draft.status).toBe(201);
    expect((await json<{ issue: PickIssue }>(draft)).data.issue).toMatchObject({ id: "20261102", published: false, publishedAt: null });

    // 고치기: 게시 끄기 → publishedAt 없음 · 날짜를 이미 있는 회차로 바꾸면 409 · 월요일이 아닌 날로 옮기면 400
    const edited = await call(token, `/api/catalog/admin/picks/${monday}`, "PUT", { title: "고친 제목", published: false, items: [{ productId: "p-apple", group: "fresh" }] });
    expect(edited.status).toBe(200);
    expect((await json<{ issue: PickIssue }>(edited)).data.issue).toMatchObject({ id: monday, title: "고친 제목", published: false, publishedAt: null, items: [{ productId: "p-apple" }] });
    const clash = await call(token, `/api/catalog/admin/picks/${monday}`, "PUT", { id: "20261102", items: [{ productId: "p-apple", group: "fresh" }] });
    expect(clash.status).toBe(409);
    expect((await json(clash)).error?.message).toBe("같은 월요일에 시작하는 회차가 이미 있어요. 다른 월요일을 골라 주세요.");
    const notMonday = await call(token, `/api/catalog/admin/picks/${monday}`, "PUT", { id: pickIdAddDays(monday, 2), items: [{ productId: "p-apple", group: "fresh" }] });
    expect(notMonday.status).toBe(400);
    expect((await json(notMonday)).error?.message).toBe(PICK_MONDAY_MESSAGE);
    expect((await call(token, "/api/catalog/admin/picks/20990105", "PUT", { items: [{ productId: "p-apple", group: "fresh" }] })).status).toBe(404);

    // 게시 켜기
    expect((await call(token, `/api/catalog/admin/picks/${monday}/published`, "PUT", { published: "yes" })).status).toBe(400);
    const published = await call(token, `/api/catalog/admin/picks/${monday}/published`, "PUT", { published: true });
    expect((await json<{ issue: PickIssue }>(published)).data.issue).toMatchObject({ published: true, publishedAt: expect.any(String) });

    // 목록 · 후보 찾기
    const listed = await json<PickAdminView>(await call(token, "/api/catalog/admin/picks"));
    expect(listed.data.issues.map((item) => item.id)).toEqual([monday, "20261102"]);
    // 회원 잠금을 모두 끈 시험이라 회원 전용 아님
    expect(listed.data.membersOnly).toBe(false);
    expect(listed.data.candidates.fresh.length).toBeGreaterThan(0);
    const found = await json<{ items: PickCandidate[] }>(await call(token, `/api/catalog/admin/picks/candidates?q=${encodeURIComponent("감귤")}`));
    expect(found.data.items.map((item) => item.cardKey)).toEqual(["group:g-citrus"]);

    // 지우기
    expect((await call(token, "/api/catalog/admin/picks/20261102", "DELETE")).status).toBe(200);
    expect((await call(token, "/api/catalog/admin/picks/20261102", "DELETE")).status).toBe(404);

    const versionAfter = await json<{ version: string | null }>(await app.fetch(new Request("http://localhost/api/catalog/version")));
    expect(versionAfter.data.version).toBe(versionBefore.data.version);
  });

  it("공개 /api/catalog/picks: 회원 전용(기본 켬) — 손님은 상품 없이 401 · 회원·관리자는 상품 · 추천 잠금만 끄면 손님도(가격은 잠금대로) · 모두 끄면 가격 · 게시 전 회차 미리보기는 관리자만", async () => {
    await seedCatalog();
    const token = await adminToken();
    // 이번 주 월요일 회차 = 오늘이 든 회차(월요일 ~ 그 주 일요일)
    const monday = pickMondayOf(pickIssueIdOf());
    const createdRes = await call(token, "/api/catalog/admin/picks", "POST", {
      id: monday,
      items: [{ productId: "p-pear", group: "fresh" }, { productId: "p-jeot", group: "processed", note: "밥도둑" }, { productId: "p-vita", group: "health" }]
    });
    expect(createdRes.status).toBe(201);
    const draftId = "20261102";
    await call(token, "/api/catalog/admin/picks", "POST", { id: draftId, published: false, items: [{ productId: "p-squid", group: "fresh" }] });

    // 손님: 401 SELLER_LOGIN_REQUIRED · 상품·회차 내용 없음 · 앞단 재사용 끔
    const guest = await app.fetch(new Request("http://localhost/api/catalog/picks"));
    expect(guest.status).toBe(401);
    expect(guest.headers.get("cache-control")).toBe("private, no-store");
    const guestText = await guest.text();
    const guestBody = JSON.parse(guestText) as { ok: boolean; data?: unknown; error?: { code?: string; message?: string } };
    expect(guestBody).toMatchObject({ ok: false, error: { code: "SELLER_LOGIN_REQUIRED" } });
    expect(guestBody.error?.message).toContain("회원");
    expect(guestBody.data).toBeUndefined();
    for (const secret of ["p-pear", "p-jeot", "밥도둑", "신고배", monday]) expect(guestText).not.toContain(secret);
    // 회차를 골라 와도 · 미리보기를 붙여도 손님은 그대로 401
    expect((await app.fetch(new Request(`http://localhost/api/catalog/picks?set=${monday}`))).status).toBe(401);
    expect((await app.fetch(new Request(`http://localhost/api/catalog/picks?set=${draftId}&preview=1`))).status).toBe(401);

    // 로그인한 회원: 상품·가격(회원은 가격 잠금도 풀림) · 재사용 끔
    const cookie = await memberCookie();
    const member = await app.fetch(new Request("http://localhost/api/catalog/picks", { headers: { cookie } }));
    expect(member.status).toBe(200);
    expect(member.headers.get("cache-control")).toBe("private, no-store");
    const memberView = (await json<View>(member)).data;
    expect(memberView).toMatchObject({ mode: "issue", issue: { id: monday } });
    expect(memberView.pricesLocked).toBeUndefined();
    expect(ids(memberView, "fresh")).toEqual(["p-pear"]);
    expect(ids(memberView, "processed")).toEqual(["p-jeot"]);
    expect(ids(memberView, "health")).toEqual(["p-vita"]);
    expect(itemOf(memberView, "p-jeot").note).toBe("밥도둑");
    expect(itemOf(memberView, "p-vita").delivery).toBe("overseas");
    expect(memberView.products.find((product) => product.id === "p-jeot")!.generalPrice).toBe(18000);
    // 회원의 /me: 추천 상품을 볼 수 있음 · 손님은 못 봄
    const meOf = async (headers: Record<string, string>) => ((await (await app.request("/api/seller-auth/me", { headers: { host: "localhost", ...headers } })).json()) as { data: { canSeePicks?: boolean; gate: Record<string, boolean> } }).data;
    expect(await meOf({ cookie })).toMatchObject({ canSeePicks: true, gate: { picks: true } });
    expect(await meOf({})).toMatchObject({ canSeePicks: false, gate: { picks: true } });

    // 관리자 계정은 잠금과 상관없이 상품·가격
    const adminView = (await json<View>(await call(token, "/api/catalog/picks"))).data;
    expect(adminView.pricesLocked).toBeUndefined();
    expect(adminView.products.find((product) => product.id === "p-pear")!.generalPrice).toBe(30000);
    // 관리자 화면 응답: 회원 전용 켜짐
    expect((await json<PickAdminView>(await call(token, "/api/catalog/admin/picks"))).data.membersOnly).toBe(true);

    // 관리자 > 셀러 회원에서 '추천 상품' 잠금만 끄면 손님도 상품 — 가격은 가격 잠금대로 0
    const gateRes = await call(token, "/api/seller-auth/admin/settings", "PUT", { picks: false });
    expect(gateRes.status).toBe(200);
    expect((await json<{ gate: Record<string, boolean> }>(gateRes)).data.gate).toMatchObject({ picks: false, prices: true });
    const guestLocked = await app.fetch(new Request("http://localhost/api/catalog/picks"));
    expect(guestLocked.status).toBe(200);
    expect(guestLocked.headers.get("cache-control")).toBe("private, no-store");
    const guestView = (await json<View>(guestLocked)).data;
    expect(guestView).toMatchObject({ mode: "issue", pricesLocked: true, issue: { id: monday } });
    expect(guestView.products.every((product) => product.generalPrice === 0 && product.aPrice === 0)).toBe(true);
    expect((await meOf({})).canSeePicks).toBe(true);
    expect((await json<PickAdminView>(await call(token, "/api/catalog/admin/picks"))).data.membersOnly).toBe(false);

    // 잠금을 모두 끄면 누구나 가격 · 앞단 30초 재사용
    await openSellerGates();
    const open = await app.fetch(new Request("http://localhost/api/catalog/picks"));
    expect(open.status).toBe(200);
    expect(open.headers.get("cache-control")).toContain("s-maxage=30");
    const openView = (await json<View>(open)).data;
    expect(openView.pricesLocked).toBeUndefined();
    expect(openView.products.find((product) => product.id === "p-jeot")!.generalPrice).toBe(18000);

    // 게시 전 회차: 손님 미리보기는 무시(지금 회차) · 관리자는 그 회차 + 재사용 끔
    const guestPreview = (await json<View>(await app.fetch(new Request(`http://localhost/api/catalog/picks?set=${draftId}&preview=1`)))).data;
    expect(guestPreview).toMatchObject({ requested: draftId, fallback: true });
    expect(guestPreview.issue?.id).toBe(monday);
    const adminPreviewRes = await call(token, `/api/catalog/picks?set=${draftId}&preview=1`);
    expect(adminPreviewRes.headers.get("cache-control")).toBe("private, no-store");
    const adminPreview = (await json<View>(adminPreviewRes)).data;
    expect(adminPreview).toMatchObject({ mode: "issue", issue: { id: draftId, published: false }, fallback: false });
    expect(ids(adminPreview, "fresh")).toEqual(["p-squid"]);
  });
});
