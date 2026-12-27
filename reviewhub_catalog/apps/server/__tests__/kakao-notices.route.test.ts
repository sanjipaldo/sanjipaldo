// 품절·가격 변동 카톡 안내(2026-12-27 관리자 요청 — 하루하루 품절 처리한 것을 카톡으로 보낼 때 '품절 상품 공지'와 '가격 변동' 메시지를 따로,
// 가격 변동은 가격을 넣지 않고 가격 변동 페이지 링크 + '가격이 바뀌었다' 링크 미리보기 그림으로, 품절도 품절 그림으로 · 공지·팝업에서):
// 공용 규칙(날짜 글자·링크 ?day=·품절 글·가격 변동 글·회원 잠금 끝 줄·이름 30개까지) · 서버(날짜마다 품절 이름 = 공개 품절이슈와 같은 규칙,
// 가격이 바뀐 상품 수 = 가격변동 공지 엑셀과 같은 기준) · 관리자 API(관리자만 · 읽기만 · 회원 잠금 표시) · 엑셀 품절 칸 그대로.
// 로컬 테스트 DB에서만 돌립니다(운영 DB를 건드리지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PRICE_CHANGE_OG_IMAGE,
  SOLD_OUT_OG_IMAGE,
  SOLD_OUT_SHARE_MAX_NAMES,
  isNoticeDayKey,
  kakaoNoticeDayText,
  noticeDayParam,
  priceChangeShareText,
  priceChangeShareUrl,
  priceCountsOf,
  soldOutShareText,
  soldOutShareUrl,
  type KakaoNoticesAdminView
} from "@repo/shared/kakao-notices";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "kakao-notices-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, openSellerGates, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { getKakaoNoticesView } = await import("../services/kakao-notices");
const { noticeSoldOutNamesForDay } = await import("../services/price-notice-excel");
const { seoulDayKey } = await import("../services/catalog");
const { resetSellerMembersForTest } = await import("../services/seller-members");

// 2026-12-27(일) 한국 정오 — 카톡 안내 날짜 = 12/27 · 12/26 · 12/25 · 12/24
const NOW = Date.parse("2026-12-27T03:00:00Z");

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["catalog_activity_logs", "price_histories", "products", "categories"]) {
    await executeSql(`DELETE FROM ${table}`);
  }
  await executeSql("DELETE FROM content_settings WHERE key = 'seller_gate'");
  resetSellerMembersForTest();
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

type Seed = { id: string; name: string; soldOut?: boolean; visible?: boolean; deleted?: boolean };
const addProduct = (seed: Seed) => executeSql(
  `INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId,
    isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, saleStartMonth, saleEndMonth, shippingPolicyId, displayOrder, deletedAt)
   VALUES (?, ?, ?, NULL, '봄날농원', 8000, 9000, 10000, 12000, 'fixed', 'domestic', 'c-farm', ?, ?, 0, 1, NULL, NULL, NULL, 10, ?)`,
  [seed.id, seed.id.toUpperCase(), seed.name, seed.visible === false ? 0 : 1, seed.soldOut ? 1 : 0, seed.deleted ? "2026-12-01T00:00:00.000Z" : null]
);

let logSeq = 0;
const addSoldOut = (productId: string, productName: string, createdAt: string, option?: [string, string]) => {
  logSeq += 1;
  return executeSql(
    "INSERT INTO catalog_activity_logs (id, productId, productName, optionId, optionName, eventType, createdAt) VALUES (?, ?, ?, ?, ?, 'sold_out', ?)",
    [`log-${logSeq}`, productId, productName, option?.[0] ?? null, option?.[1] ?? null, createdAt]
  );
};

let historySeq = 0;
const addPriceChange = (productId: string, field: string, oldPrice: number, newPrice: number, changedAt: string) => {
  historySeq += 1;
  return executeSql(
    "INSERT INTO price_histories (id, productId, productName, field, oldPrice, newPrice, changedBy, changedAt) VALUES (?, ?, ?, ?, ?, ?, 'test', ?)",
    [`ph-${historySeq}`, productId, productId, field, oldPrice, newPrice, changedAt]
  );
};

/**
 * 품절: 사과(아직 품절 · 12/26에도 품절 기록이 있지만 마지막 기록 12/27만) · 숨긴 귤(아직 품절 · 12/27 00:30 한국 시각) · 신고배(재입고 — 뺌) ·
 * 지운 수박(뺌) · 멜론 옵션 '2통'(12/26 08:59 한국 시각 · 상품은 판매중이어도 옵션 품절이라 넣음) · 예전 포도(12/23 — 범위 밖).
 * 가격: 12/27 사과 일반공급가 인상 · 신고배 수강생 단가 인하 · 혼합(수강생 단가 인상 + 일반공급가 인하 = 변동) · 제자리(올렸다 되돌림 — 뺌) ·
 * 판매가만(뺌) · 원가만(뺌) / 12/26 멜론 인하.
 */
async function seed() {
  await executeSql("INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES ('c-farm', '🥕 농산', 'domestic', 10, 1)");
  await addProduct({ id: "p-apple", name: "부사 사과 5kg", soldOut: true });
  await addProduct({ id: "p-hidden", name: "숨긴 귤 5kg", soldOut: true, visible: false });
  await addProduct({ id: "p-pear", name: "신고배 7.5kg" });
  await addProduct({ id: "p-watermelon", name: "지운 수박 1통", soldOut: true, deleted: true });
  await addProduct({ id: "p-melon", name: "하미과 멜론" });
  await addProduct({ id: "p-grape", name: "샤인머스캣 2kg", soldOut: true });
  await addProduct({ id: "p-mix", name: "혼합 단가 상품" });
  await addProduct({ id: "p-revert", name: "되돌린 상품" });
  await addProduct({ id: "p-sale", name: "판매가만 바꾼 상품" });

  await addSoldOut("p-apple", "부사 사과 5kg", "2026-12-26T01:00:00.000Z");
  await addSoldOut("p-apple", "부사 사과 5kg", "2026-12-27T01:00:00.000Z");
  await addSoldOut("p-hidden", "숨긴 귤 5kg", "2026-12-26T15:30:00.000Z");
  await addSoldOut("p-pear", "신고배 7.5kg", "2026-12-27T00:10:00.000Z");
  await addSoldOut("p-watermelon", "지운 수박 1통", "2026-12-27T00:20:00.000Z");
  await addSoldOut("p-melon", "하미과 멜론", "2026-12-25T23:59:00.000Z", ["o-melon-2", "2통"]);
  await addSoldOut("p-grape", "샤인머스캣 2kg", "2026-12-23T10:00:00.000Z");

  await addPriceChange("p-apple", "generalPrice", 30000, 32000, "2026-12-27T00:00:00.000Z");
  await addPriceChange("p-pear", "aPrice", 20000, 19000, "2026-12-27T00:30:00.000Z");
  await addPriceChange("p-mix", "aPrice", 10000, 11000, "2026-12-27T01:00:00.000Z");
  await addPriceChange("p-mix", "generalPrice", 12000, 11500, "2026-12-27T01:00:00.000Z");
  await addPriceChange("p-revert", "generalPrice", 5000, 6000, "2026-12-27T01:10:00.000Z");
  await addPriceChange("p-revert", "generalPrice", 6000, 5000, "2026-12-27T02:10:00.000Z");
  await addPriceChange("p-sale", "salePrice", 13000, 14000, "2026-12-27T01:20:00.000Z");
  await addPriceChange("p-sale", "costPrice", 8000, 8500, "2026-12-27T01:20:00.000Z");
  await addPriceChange("p-melon", "generalPrice", 25000, 24000, "2026-12-26T02:00:00.000Z");
}

describe("품절·가격 변동 카톡 안내 — 공용 규칙", () => {
  it("날짜 글자 · 날짜 검사 · 주소의 ?day=", () => {
    expect(kakaoNoticeDayText("2026-12-27")).toBe("12월 27일(일)");
    expect(kakaoNoticeDayText("2027-01-01")).toBe("1월 1일(금)");
    expect(isNoticeDayKey("2026-12-27")).toBe(true);
    expect(isNoticeDayKey("2026-02-30")).toBe(false);
    expect(isNoticeDayKey("2026-1-5")).toBe(false);
    expect(isNoticeDayKey(20261227)).toBe(false);
    expect(noticeDayParam("?day=2026-12-26")).toBe("2026-12-26");
    expect(noticeDayParam("?q=사과&day=2026-12-26")).toBe("2026-12-26");
    expect(noticeDayParam("?day=2026-13-01")).toBe("");
    expect(noticeDayParam("")).toBe("");
  });

  it("링크는 날짜마다 다른 주소(카카오톡이 날짜마다 새로 읽음) · 미리보기 그림 둘", () => {
    expect(soldOutShareUrl("2026-12-27")).toBe("https://doogofood.site/sold-out?day=2026-12-27");
    expect(priceChangeShareUrl("2026-12-27")).toBe("https://doogofood.site/notices?day=2026-12-27");
    expect(SOLD_OUT_OG_IMAGE).toMatch(/^\/og-soldout\.jpg\?v=\d+$/);
    expect(PRICE_CHANGE_OG_IMAGE).toMatch(/^\/og-price\.jpg\?v=\d+$/);
  });

  it("① 품절 안내 글: 날짜 · 개수 · 이름 · 링크", () => {
    expect(soldOutShareText({ day: "2026-12-27", names: ["부사 사과 5kg", "하미과 멜론 · 2통"] })).toBe([
      "[두고푸드 품절 안내] 12월 27일(일)",
      "아래 상품 2개가 품절됐어요. 주문 전에 꼭 확인해 주세요.",
      "",
      "• 부사 사과 5kg",
      "• 하미과 멜론 · 2통",
      "",
      "▶ 품절 상품 자세히 보기",
      "https://doogofood.site/sold-out?day=2026-12-27"
    ].join("\n"));
    expect(soldOutShareText({ day: "2026-12-25", names: [] })).toContain("이 날 품절된 상품은 없어요.");
  });

  it("이름이 많으면 30개까지 넣고 나머지는 링크로", () => {
    const names = Array.from({ length: SOLD_OUT_SHARE_MAX_NAMES + 4 }, (_, index) => `상품 ${index + 1}`);
    const text = soldOutShareText({ day: "2026-12-27", names });
    expect(text).toContain(`아래 상품 ${SOLD_OUT_SHARE_MAX_NAMES + 4}개가 품절됐어요.`);
    expect(text).toContain(`• 상품 ${SOLD_OUT_SHARE_MAX_NAMES}`);
    expect(text).not.toContain(`• 상품 ${SOLD_OUT_SHARE_MAX_NAMES + 1}`);
    expect(text).toContain("외 4개는 링크에서 확인해 주세요.");
  });

  it("② 가격 변동 안내 글: 가격 없이 바뀐 상품 수 · 회원 잠금이면 끝 줄이 '회원 로그인'", () => {
    const price = priceCountsOf(["인상", "인하", "인하", "변동"]);
    expect(price).toEqual({ total: 4, up: 1, down: 2, mixed: 1 });
    expect(priceChangeShareText({ day: "2026-12-27", price })).toBe([
      "[두고푸드 가격 변동 안내] 12월 27일(일)",
      "가격이 바뀐 상품이 4개 있어요. (인상 1개 · 인하 2개 · 변동 1개)",
      "주문 전에 바뀐 가격을 꼭 확인해 주세요.",
      "",
      "▶ 바뀐 가격 확인하기",
      "https://doogofood.site/notices?day=2026-12-27"
    ].join("\n"));
    const locked = priceChangeShareText({ day: "2026-12-27", price: priceCountsOf(["인하"]), membersOnly: true });
    expect(locked).toContain("가격이 바뀐 상품이 1개 있어요. (인하 1개)");
    expect(locked).toContain("▶ 회원 로그인하고 바뀐 가격 확인");
    expect(locked).not.toMatch(/\d{1,3},\d{3}원/);
    expect(priceChangeShareText({ day: "2026-12-25", price: priceCountsOf([]) })).toContain("이 날 가격이 바뀐 상품은 없어요.");
  });
});

describe("품절·가격 변동 카톡 안내 — 서버", () => {
  it("날짜마다 품절 이름(공개 품절이슈 규칙)과 가격이 바뀐 상품 수(가격변동 공지 엑셀 기준)", async () => {
    await seed();
    const view = await getKakaoNoticesView(NOW);
    expect(view.today).toBe("2026-12-27");
    expect(view.days.map((day) => day.day)).toEqual(["2026-12-27", "2026-12-26", "2026-12-25", "2026-12-24"]);
    const [d27, d26, d25, d24] = view.days;
    // 숨긴 상품도 품절이면 넣음(공개 품절이슈와 같음) · 재입고·지운 상품은 뺌 · 같은 상품은 마지막 기록 하루에만
    expect(d27.soldOut).toEqual(["부사 사과 5kg", "숨긴 귤 5kg"]);
    expect(d27.price).toEqual({ total: 3, up: 1, down: 1, mixed: 1 });
    expect(d26.soldOut).toEqual(["하미과 멜론 · 2통"]);
    expect(d26.price).toEqual({ total: 1, up: 0, down: 1, mixed: 0 });
    expect(d25).toEqual({ day: "2026-12-25", soldOut: [], price: { total: 0, up: 0, down: 0, mixed: 0 } });
    expect(d24.soldOut).toEqual([]);
  });

  it("엑셀 품절 칸과 같은 규칙: 날짜 · 상품·옵션마다 한 번 · 옵션 이름 · 가나다순", () => {
    const issue = (productId: string, productName: string, createdAt: string, optionId: string | null = null, optionName: string | null = null) =>
      ({ id: `${productId}-${createdAt}`, productId, productName, optionId, optionName, createdAt }) as never;
    expect(noticeSoldOutNamesForDay([
      issue("p2", "홍가리비 1kg", "2026-12-27T01:00:00.000Z"),
      issue("p2", "홍가리비 1kg", "2026-12-27T00:00:00.000Z"),
      issue("p1", "골드망고", "2026-12-27T02:00:00.000Z", "o1", "1kg"),
      issue("p1", "골드망고", "2026-12-27T02:00:00.000Z", "o2", "2kg"),
      issue("p3", "어제 품절", "2026-12-26T02:00:00.000Z")
    ], "2026-12-27")).toEqual(["골드망고 · 1kg", "골드망고 · 2kg", "홍가리비 1kg"]);
  });
});

describe("GET /api/catalog/admin/kakao-notices", () => {
  const today = () => seoulDayKey(Date.now());

  it("관리자만 · 오늘부터 4일 · 오늘 품절·가격 변동 · 회원 잠금 표시", async () => {
    await executeSql("INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES ('c-farm', '🥕 농산', 'domestic', 10, 1)");
    await addProduct({ id: "p-apple", name: "부사 사과 5kg", soldOut: true });
    const nowIso = new Date(Date.now() - 60_000).toISOString();
    await addSoldOut("p-apple", "부사 사과 5kg", nowIso);
    await addPriceChange("p-apple", "generalPrice", 30000, 31000, nowIso);

    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/kakao-notices"))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await fetchWithAuth(app, user.token, "/api/catalog/admin/kakao-notices")).status).toBe(403);

    const token = await adminToken();
    const res = await fetchWithAuth(app, token, "/api/catalog/admin/kakao-notices");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: KakaoNoticesAdminView };
    expect(body.ok).toBe(true);
    expect(body.data.today).toBe(today());
    expect(body.data.days).toHaveLength(4);
    expect(body.data.days[0]).toEqual({ day: today(), soldOut: ["부사 사과 5kg"], price: { total: 1, up: 1, down: 0, mixed: 0 } });
    // 회원 표(046)가 있으면 가격 잠금이 기본으로 걸림 → 가격 변동 글 끝 줄 '회원 로그인'
    expect(body.data.membersOnly).toBe(true);

    await openSellerGates();
    const open = (await (await fetchWithAuth(app, token, "/api/catalog/admin/kakao-notices")).json()) as { data: KakaoNoticesAdminView };
    expect(open.data.membersOnly).toBe(false);
  });
});
