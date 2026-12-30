// 카톡 상품 안내 이미지(2026-12-28 관리자 요청 — 다른 회사처럼 표지 + 품절·재입고·가격 인상·인하·신규 쪽 + 주간 인기 TOP 10(2026-12-30 전에는 격주)을
// 두고푸드 이미지로 만들어 ZIP으로 받아 단톡방에 보내기, 관리자 공지·팝업 > '품절·가격 카톡' 아래):
// 서버 자료(고른 날짜의 품절 — 품절 카톡 글과 같은 규칙(숨긴 상품도 · 지운 상품 빼고) · 재입고 — 지금 공개·판매 중만 · 신규 — 신규상품 화면에서
// 숨기지 않은 판매 중 상품 · 가격 인상·인하 — 공개 상품만, 수강생 단가 0원은 일반공급가로 셈, 0원이 낀 칸·그날 등록한 상품은 뺌 · TOP 10) ·
// 관리자 설정(저장·다른 관리자가 먼저 저장하면 409) · 상품 사진 받기(공개 단가표에 있는 사진만 · 내부 주소 막기) · 관리자만 ·
// 공개 단가표 바뀜 표시 안 올림 · 공용 규칙(쪽 나누기·파일 이름·TOP 10 넣는 날·설정 적용·글자).
// 로컬 테스트 DB에서만 돌립니다(운영 DB를 건드리지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CARDNEWS_PRICE_ROWS_PER_PAGE,
  CARDNEWS_STOCK_ROWS_PER_PAGE,
  DEFAULT_CARDNEWS_SETTINGS,
  applyCardnewsSettings,
  balancedChunks,
  cardnewsCounts,
  cardnewsDiffText,
  cardnewsDirectionOf,
  cardnewsImageName,
  cardnewsPageLabel,
  cardnewsPicksAnchor,
  cardnewsPicksDefault,
  cardnewsSampleNames,
  cardnewsWon,
  cardnewsZipName,
  cleanCardnewsFooter,
  isCardnewsPicksDay,
  nextCardnewsPicksDay,
  normalizeCardnewsSettings,
  planCardnewsPages,
  type CardnewsItem,
  type CardnewsPicks,
  type CardnewsPriceRow,
  type CardnewsSavedSettings,
  type KakaoCardnewsView
} from "@repo/shared/kakao-cardnews";
import { PICK_GROUPS, type PickGroupKey } from "@repo/shared/monthly-picks";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "kakao-cardnews-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, openSellerGates, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { resetSellerMembersForTest } = await import("../services/seller-members");
const { MONTHLY_PICKS_KEY, resetMonthlyPicksForTest } = await import("../services/monthly-picks");
const { seoulDayKey } = await import("../services/catalog");
const cardnews = await import("../services/kakao-cardnews");

// 서비스 시험은 2026-12-28(월요일) 한국 정오로 고정 — 고를 수 있는 날 12/28 · 12/27 · 12/26 · 12/25
const NOW = Date.parse("2026-12-28T03:00:00Z");
const DAY = "2026-12-28";
const kst = (day: string, time: string) => new Date(Date.parse(`${day}T${time}:00+09:00`)).toISOString();

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["catalog_activity_logs", "price_histories", "product_group_items", "product_groups", "product_options", "baljuora_sales_lines", "products", "shipping_policies", "categories"]) {
    await executeSql(`DELETE FROM ${table}`);
  }
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN (?, ?)", [MONTHLY_PICKS_KEY, cardnews.KAKAO_CARDNEWS_SETTINGS_KEY]);
  await executeSql("DELETE FROM content_settings WHERE key IN ('seller_gate', 'new_products')");
  resetSellerMembersForTest();
  resetMonthlyPicksForTest();
  cardnews.resetKakaoCardnewsForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { code?: string; message?: string } };
}

type Seed = {
  id: string;
  name: string;
  categoryId?: string;
  aPrice?: number;
  generalPrice?: number;
  visible?: boolean;
  soldOut?: boolean;
  seasonEnded?: boolean;
  deleted?: boolean;
  image?: string | null;
};
const addProduct = (seed: Seed) => executeSql(
  `INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId,
    isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, saleStartMonth, saleEndMonth, shippingPolicyId, displayOrder, deletedAt)
   VALUES (?, ?, ?, ?, '봄날농원', 7000, ?, ?, 15000, 'fixed', 'domestic', ?, ?, ?, ?, 1, NULL, NULL, NULL, 10, ?)`,
  [
    seed.id, seed.id.toUpperCase(), seed.name, seed.image ?? null, seed.aPrice ?? 9000, seed.generalPrice ?? 10000, seed.categoryId ?? "c-farm",
    seed.visible === false ? 0 : 1, seed.soldOut ? 1 : 0, seed.seasonEnded ? 1 : 0, seed.deleted ? "2026-12-01T00:00:00.000Z" : null
  ]
);
const addOption = (id: string, productId: string, name: string, aPrice: number, generalPrice: number, soldOut: boolean, sortOrder: number) => executeSql(
  "INSERT INTO product_options (id, productId, name, costPrice, aPrice, generalPrice, salePriceMode, isSoldOut, sortOrder) VALUES (?, ?, ?, 7000, ?, ?, 'autonomous', ?, ?)",
  [id, productId, name, aPrice, generalPrice, soldOut ? 1 : 0, sortOrder]
);
let logSeq = 0;
const addLog = (eventType: "sold_out" | "restocked" | "new_product", productId: string, productName: string, createdAt: string, optionId: string | null = null, optionName: string | null = null) => {
  logSeq += 1;
  return executeSql(
    "INSERT INTO catalog_activity_logs (id, productId, productName, optionId, optionName, eventType, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [`log-${logSeq}`, productId, productName, optionId, optionName, eventType, createdAt]
  );
};
let priceSeq = 0;
const addPrice = (productId: string, productName: string, field: string, oldPrice: number, newPrice: number, changedAt: string, optionId: string | null = null, optionName: string | null = null) => {
  priceSeq += 1;
  return executeSql(
    "INSERT INTO price_histories (id, productId, productName, optionId, optionName, field, oldPrice, newPrice, changedBy, changedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'test', ?)",
    [`ph-${priceSeq}`, productId, productName, optionId, optionName, field, oldPrice, newPrice, changedAt]
  );
};
const addCategories = () => executeSql(
  `INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES
    ('c-farm', '🥕 농산', 'domestic', 10, 1), ('c-proc', '🍯 가공식품', 'domestic', 20, 1),
    ('c-old', '📦 예전 분류', 'domestic', 30, 0), ('c-rest', '🧺 쉬는 분류', 'domestic', 40, 0)`
);

async function seedDay() {
  await addCategories();
  // ① 품절: 숨긴 상품도 넣고(품절 카톡 글과 같음) 지운 상품·이제 품절이 아닌 상품·없는 옵션·지금은 판매 중인 옵션은 뺌
  await addProduct({ id: "p-hidden-sold", name: "숨긴 귤 5kg", visible: false, soldOut: true });
  await addLog("sold_out", "p-hidden-sold", "숨긴 귤 5kg", kst(DAY, "10:00"));
  await addProduct({ id: "p-deleted-sold", name: "지운 배 5kg", soldOut: true, deleted: true });
  await addLog("sold_out", "p-deleted-sold", "지운 배 5kg", kst(DAY, "10:00"));
  await addProduct({ id: "p-back", name: "다시 들어온 감 3kg", categoryId: "c-rest" });
  await addLog("sold_out", "p-back", "다시 들어온 감 3kg", kst(DAY, "09:00"));
  await addLog("restocked", "p-back", "다시 들어온 감 3kg", kst(DAY, "11:00"));
  await addProduct({ id: "p-melon", name: "하미과 멜론", aPrice: 0, generalPrice: 0 });
  await addOption("o-1", "p-melon", "1통", 0, 15000, true, 1);
  await addOption("o-2", "p-melon", "2통", 27000, 28000, false, 2);
  await addLog("sold_out", "p-melon", "하미과 멜론", kst(DAY, "09:30"), "o-1", "1통");
  await addLog("sold_out", "p-melon", "하미과 멜론", kst(DAY, "09:40"), "o-2", "2통");
  await addLog("sold_out", "p-melon", "하미과 멜론", kst(DAY, "09:50"), "o-gone", "3통");
  await addLog("restocked", "p-melon", "하미과 멜론", kst(DAY, "11:30"), "o-2", "2통");
  await addProduct({ id: "p-lemon", name: "어제 품절 레몬", soldOut: true });
  await addLog("sold_out", "p-lemon", "어제 품절 레몬", kst("2026-12-27", "15:00"));
  // ② 재입고: 숨긴 상품·시즌 끝 상품은 뺌
  await addProduct({ id: "p-restock-hidden", name: "숨긴 재입고 사과", visible: false });
  await addLog("restocked", "p-restock-hidden", "숨긴 재입고 사과", kst(DAY, "11:00"));
  await addProduct({ id: "p-restock-season", name: "시즌 끝 딸기", seasonEnded: true });
  await addLog("restocked", "p-restock-season", "시즌 끝 딸기", kst(DAY, "11:00"));
  // ③ 신규: 신규상품 화면에서 숨긴 상품·공개 안 한 상품은 뺌 · 신규 상품의 재입고·가격 기록은 신규로만
  await addProduct({ id: "p-new", name: "새로 온 샤인머스캣", aPrice: 0, generalPrice: 18000 });
  await addLog("new_product", "p-new", "새로 온 샤인머스캣", kst(DAY, "08:00"));
  await addPrice("p-new", "새로 온 샤인머스캣", "generalPrice", 20000, 18000, kst(DAY, "08:10"));
  await addLog("restocked", "p-new", "새로 온 샤인머스캣", kst(DAY, "08:30"));
  await addProduct({ id: "p-new-hidden", name: "신규 숨김 체리" });
  await addLog("new_product", "p-new-hidden", "신규 숨김 체리", kst(DAY, "08:00"));
  await executeSql("INSERT INTO content_settings (key, value) VALUES ('new_products', ?)", [JSON.stringify({ days: 7, hidden: ["p-new-hidden"] })]);
  await addProduct({ id: "p-new-invisible", name: "안 보이는 신규 키위", visible: false });
  await addLog("new_product", "p-new-invisible", "안 보이는 신규 키위", kst(DAY, "08:00"));
  // ④ 가격
  await addProduct({ id: "p-up", name: "골드키위 2kg", categoryId: "c-proc", aPrice: 10000, generalPrice: 12000 });
  await addPrice("p-up", "골드키위 2kg", "aPrice", 9000, 10000, kst(DAY, "10:00"));
  await addProduct({ id: "p-down", name: "홍가리비 1kg", aPrice: 0, generalPrice: 11000 });
  await addPrice("p-down", "홍가리비 1kg", "generalPrice", 12000, 11000, kst(DAY, "10:00"));
  await addProduct({ id: "p-zero", name: "새 단가 블루베리", aPrice: 5000, generalPrice: 10000 });
  await addPrice("p-zero", "새 단가 블루베리", "aPrice", 0, 5000, kst(DAY, "10:00"));
  await addProduct({ id: "p-from-zero", name: "가격 처음 정한 망고", aPrice: 0, generalPrice: 8000 });
  await addPrice("p-from-zero", "가격 처음 정한 망고", "generalPrice", 0, 8000, kst(DAY, "10:00"));
  await addProduct({ id: "p-steps", name: "여러 번 바뀐 포도", aPrice: 9200 });
  await addPrice("p-steps", "여러 번 바뀐 포도", "aPrice", 9000, 9500, kst(DAY, "09:00"));
  await addPrice("p-steps", "여러 번 바뀐 포도", "aPrice", 9500, 9200, kst(DAY, "11:00"));
  await addProduct({ id: "p-revert", name: "되돌린 자몽", aPrice: 9000 });
  await addPrice("p-revert", "되돌린 자몽", "aPrice", 9000, 9500, kst(DAY, "09:00"));
  await addPrice("p-revert", "되돌린 자몽", "aPrice", 9500, 9000, kst(DAY, "11:00"));
  await addProduct({ id: "p-price-hidden", name: "숨긴 가격 상품", visible: false, aPrice: 9900 });
  await addPrice("p-price-hidden", "숨긴 가격 상품", "aPrice", 9000, 9900, kst(DAY, "10:00"));
  await addPrice("p-melon", "하미과 멜론", "generalPrice", 30000, 28000, kst(DAY, "10:00"), "o-2", "2통");
  await addProduct({ id: "p-mixed", name: "엇갈린 한라봉", aPrice: 9500, generalPrice: 11500 });
  await addPrice("p-mixed", "엇갈린 한라봉", "aPrice", 9000, 9500, kst(DAY, "10:00"));
  await addPrice("p-mixed", "엇갈린 한라봉", "generalPrice", 12000, 11500, kst(DAY, "10:05"));
  await addProduct({ id: "p-twoday", name: "이틀 바뀐 참외", aPrice: 10000, generalPrice: 13000 });
  await addPrice("p-twoday", "이틀 바뀐 참외", "aPrice", 8000, 9000, kst("2026-12-27", "10:00"));
  await addPrice("p-twoday", "이틀 바뀐 참외", "generalPrice", 12000, 13000, kst(DAY, "10:00"));
  await addPrice("p-twoday", "이틀 바뀐 참외", "aPrice", 9000, 10000, kst(DAY, "10:30"));
  await addProduct({ id: "p-sale", name: "판매가만 바뀐 사과" });
  await addPrice("p-sale", "판매가만 바뀐 사과", "salePrice", 15000, 16000, kst(DAY, "10:00"));
}

const change = (oldPrice: number, newPrice: number) => ({ oldPrice, newPrice });

describe("카톡 상품 안내 이미지 — 서버 자료", () => {
  it("고른 날짜의 품절 · 재입고 · 신규 · 가격 인상 · 인하", async () => {
    await seedDay();
    const view = await cardnews.getKakaoCardnewsView(null, NOW);
    expect(view.today).toBe(DAY);
    expect(view.day).toBe(DAY);
    expect(view.days).toEqual(["2026-12-28", "2026-12-27", "2026-12-26", "2026-12-25"]);
    expect(view.generatedAt).toBe(new Date(NOW).toISOString());

    // ① 품절: 숨긴 귤은 넣고(품절 카톡 글·공개 품절이슈와 같음) · 지운 배·재입고한 감·없는 옵션·지금 판매 중인 옵션(2통)은 뺌
    expect(view.soldOut).toEqual([
      { key: "p-hidden-sold|", productId: "p-hidden-sold", categoryId: "c-farm", name: "숨긴 귤 5kg", imageUrl: null, price: null },
      { key: "p-melon|o-1", productId: "p-melon", categoryId: "c-farm", name: "하미과 멜론 · 1통", imageUrl: null, price: null }
    ]);
    // ② 재입고: 지금 공개·판매 중인 것만 지금 가격과 함께 · 옵션은 그 옵션 가격 · 신규 상품의 재입고 기록은 빼고 숨긴·시즌 끝 상품도 뺌
    expect(view.restocked).toEqual([
      { key: "p-back|", productId: "p-back", categoryId: "c-rest", name: "다시 들어온 감 3kg", imageUrl: null, price: 9000 },
      { key: "p-melon|o-2", productId: "p-melon", categoryId: "c-farm", name: "하미과 멜론 · 2통", imageUrl: null, price: 27000 }
    ]);
    // ③ 신규: 수강생 단가 0원이면 일반공급가 · 신규상품 화면에서 숨긴 체리·공개 안 한 키위는 뺌
    expect(view.newProducts).toEqual([
      { key: "p-new|", productId: "p-new", categoryId: "c-farm", name: "새로 온 샤인머스캣", imageUrl: null, price: 18000 }
    ]);
    // ④ 가격: 그날 처음 → 마지막 · 수강생 단가 0원은 일반공급가로(0 → 5,000원은 10,000 → 5,000원 인하) · 엇갈리면 수강생 단가 방향 ·
    //    되돌린 자몽·0원에서 정한 망고·숨긴 상품·판매가만 바뀐 상품·그날 등록한 샤인머스캣은 뺌
    expect(view.up.map((row) => [row.name, row.categoryId, row.aPrice, row.generalPrice])).toEqual([
      ["골드키위 2kg", "c-proc", change(9000, 10000), null],
      ["엇갈린 한라봉", "c-farm", change(9000, 9500), change(12000, 11500)],
      ["여러 번 바뀐 포도", "c-farm", change(9000, 9200), null],
      ["이틀 바뀐 참외", "c-farm", change(9000, 10000), change(12000, 13000)]
    ]);
    expect(view.down.map((row) => [row.key, row.name, row.aPrice, row.generalPrice])).toEqual([
      ["p-zero|", "새 단가 블루베리", change(10000, 5000), null],
      ["p-melon|o-2", "하미과 멜론 · 2통", null, change(30000, 28000)],
      ["p-down|", "홍가리비 1kg", change(12000, 11000), change(12000, 11000)]
    ]);
    expect(new Set([...view.up, ...view.down].map((row) => row.direction))).toEqual(new Set(["up", "down"]));
    expect(view.up.every((row) => row.direction === "up") && view.down.every((row) => row.direction === "down")).toBe(true);

    // 뺄 카테고리 고르기: 사용 중인 카테고리 + 이날 목록에 나온 쉬는 카테고리(예전 분류는 안 나옴)
    expect(view.categories).toEqual([
      { id: "c-farm", name: "🥕 농산" },
      { id: "c-proc", name: "🍯 가공식품" },
      { id: "c-rest", name: "🧺 쉬는 분류" }
    ]);
    expect(view.settings).toEqual({ ...DEFAULT_CARDNEWS_SETTINGS, updatedAt: null, updatedBy: null });
  });

  it("앞 날짜를 고르면 그날 기록만 · 그날 끝 가격 · 틀린 날짜는 오늘", async () => {
    await seedDay();
    const view = await cardnews.getKakaoCardnewsView("2026-12-27", NOW);
    expect(view.day).toBe("2026-12-27");
    expect(view.soldOut.map((item) => item.name)).toEqual(["어제 품절 레몬"]);
    expect(view.restocked).toEqual([]);
    expect(view.newProducts).toEqual([]);
    // 12/27에는 수강생 단가만 바뀜(일반공급가는 12/28에 바뀌어 12/27 끝 값은 12,000원 그대로)
    expect(view.up.map((row) => [row.name, row.aPrice, row.generalPrice])).toEqual([["이틀 바뀐 참외", change(8000, 9000), null]]);
    expect(view.down).toEqual([]);

    for (const bad of ["2026-12-01", "2026-12-29", "어제", ""]) {
      expect((await cardnews.getKakaoCardnewsView(bad, NOW)).day).toBe(DAY);
    }
  });

  it("주간 TOP 10: 공개 /pick과 같은 자동 추천 · 숨긴 상품 없음 · TOP 10 넣는 날 기준 월요일", async () => {
    await addCategories();
    await addProduct({ id: "p-pick", name: "제철 사과 10kg", image: "https://img.example/p-pick.jpg" });
    await addProduct({ id: "p-pick-hidden", name: "숨긴 사진 사과", visible: false, image: "https://img.example/p-pick-hidden.jpg" });
    const view = await cardnews.getKakaoCardnewsView(null, NOW);
    expect(view.picks).not.toBeNull();
    const picks = view.picks!;
    expect(picks.mode).toBe("auto");
    expect(picks.roundId).toBeNull();
    // 게시한 회차가 없으면 2026-12-28부터 매주 월요일(7일마다)
    expect(picks.anchor).toBe("20261228");
    expect(picks.groups.map((group) => [group.key, group.label])).toEqual([
      ["fresh", PICK_GROUPS.fresh.label],
      ["processed", PICK_GROUPS.processed.label],
      ["health", PICK_GROUPS.health.label]
    ]);
    const fresh = picks.groups[0].items;
    expect(fresh[0]).toMatchObject({ rank: 1, productId: "p-pick", categoryId: "c-farm", name: "제철 사과 10kg", imageUrl: "https://img.example/p-pick.jpg", price: 9000, status: "on_sale", delivery: "domestic" });
    expect(picks.groups.flatMap((group) => group.items.map((item) => item.productId))).not.toContain("p-pick-hidden");
    for (const group of picks.groups) expect(group.items.map((item) => item.rank)).toEqual(group.items.map((_, index) => index + 1));
  });
});

describe("카톡 상품 안내 이미지 — 관리자 설정", () => {
  it("저장 · 정리 · 다른 관리자가 먼저 저장하면 409 · 공개 단가표 바뀜 표시 안 올림 · 관리자만", async () => {
    await addCategories();
    await addProduct({ id: "p-up", name: "골드키위 2kg", categoryId: "c-proc" });
    const versionOf = async () => (await json<{ version: string }>(await app.fetch(new Request("http://localhost/api/catalog/version")))).data.version;
    const before = await versionOf();
    const token = await adminToken();
    const put = (body: unknown, who = token) => fetchWithAuth(app, who, "/api/catalog/admin/kakao-cardnews/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    const first = await put({
      settings: { picksMode: "always", includeNew: false, excludeCategoryIds: ["c-proc", "c-proc", " ", 7], excludeProductIds: ["p-up", "p-gone"], footerNote: "  ※ 리뷰 택배\n서비스   제외  " },
      baseUpdatedAt: null
    });
    expect(first.status).toBe(200);
    const saved = (await json<{ settings: CardnewsSavedSettings }>(first)).data.settings;
    expect(saved).toMatchObject({
      picksMode: "always",
      includeNew: false,
      excludeCategoryIds: ["c-proc"],
      excludeProductIds: ["p-up", "p-gone"],
      footerNote: "※ 리뷰 택배 서비스 제외",
      updatedBy: "Test User"
    });
    expect(typeof saved.updatedAt).toBe("string");

    // 화면 자료에도 저장한 설정 그대로
    const view = await json<KakaoCardnewsView>(await fetchWithAuth(app, token, "/api/catalog/admin/kakao-cardnews"));
    expect(view.data.settings).toEqual(saved);
    // 뺀 상품 이름(화면 칩) — DB센터에 없는 상품은 이름 없이 빠짐
    expect(view.data.excludedProducts).toEqual([{ id: "p-up", name: "골드키위 2kg" }]);
    expect(await cardnews.readCardnewsSettings()).toEqual(saved);

    // 읽은 뒤 다른 관리자가 먼저 저장했으면(읽은 때가 다르면) 409
    for (const baseUpdatedAt of [null, "2026-01-01T00:00:00.000Z"]) {
      const stale = await put({ settings: { picksMode: "off" }, baseUpdatedAt });
      expect(stale.status).toBe(409);
      expect((await json(stale)).error?.message).toContain("다른 관리자가 먼저");
    }
    const second = await put({ settings: { ...saved, picksMode: "off" }, baseUpdatedAt: saved.updatedAt });
    expect(second.status).toBe(200);
    const next = (await json<{ settings: CardnewsSavedSettings }>(second)).data.settings;
    expect(next.picksMode).toBe("off");
    expect(next.excludeProductIds).toEqual(["p-up", "p-gone"]);
    expect(next.updatedAt! > saved.updatedAt!).toBe(true);

    // 틀린 본문 400
    expect((await put({ settings: "모두 빼기" })).status).toBe(400);
    expect((await fetchWithAuth(app, token, "/api/catalog/admin/kakao-cardnews/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{" })).status).toBe(400);
    await expect(cardnews.saveCardnewsSettings(null, next.updatedAt, "관리자")).rejects.toMatchObject({ status: 400 });

    // 관리자만
    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/kakao-cardnews/settings", { method: "PUT", body: "{}" }))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await put({ settings: {}, baseUpdatedAt: next.updatedAt }, user.token)).status).toBe(403);

    // 설정 저장은 공개 단가표와 상관없어 바뀜 표시(버전)를 올리지 않음
    expect(await versionOf()).toBe(before);
    expect(await cardnews.readCardnewsSettings()).toEqual(next);
  });
});

describe("GET /api/catalog/admin/kakao-cardnews", () => {
  it("관리자만 · 오늘 자료 · 회원 잠금 표시 · 틀린 날짜는 오늘", async () => {
    await addCategories();
    await addProduct({ id: "p-apple", name: "부사 사과 5kg", soldOut: true });
    await addProduct({ id: "p-pear", name: "신고배 7.5kg", aPrice: 21000, generalPrice: 23000 });
    const at = Date.now() - 60_000;
    const atIso = new Date(at).toISOString();
    const day = seoulDayKey(at);
    await addLog("sold_out", "p-apple", "부사 사과 5kg", atIso);
    await addPrice("p-pear", "신고배 7.5kg", "aPrice", 20000, 21000, atIso);

    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/kakao-cardnews"))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await fetchWithAuth(app, user.token, "/api/catalog/admin/kakao-cardnews")).status).toBe(403);

    const token = await adminToken();
    const res = await fetchWithAuth(app, token, `/api/catalog/admin/kakao-cardnews?day=${day}`);
    expect(res.status).toBe(200);
    const body = await json<KakaoCardnewsView>(res);
    expect(body.ok).toBe(true);
    expect(body.data.day).toBe(day);
    expect(body.data.days).toHaveLength(4);
    expect(body.data.soldOut.map((item) => item.name)).toEqual(["부사 사과 5kg"]);
    expect(body.data.up.map((row) => [row.name, row.aPrice])).toEqual([["신고배 7.5kg", change(20000, 21000)]]);
    // 회원 표(046)가 있으면 가격 잠금이 기본으로 걸림 → 이미지에는 가격이 들어가니 보낼 곳 안내
    expect(body.data.membersOnly).toBe(true);

    await openSellerGates();
    const open = await json<KakaoCardnewsView>(await fetchWithAuth(app, token, "/api/catalog/admin/kakao-cardnews?day=2020-01-01"));
    expect(open.data.membersOnly).toBe(false);
    expect(open.data.day).toBe(open.data.today);
  });
});

describe("카톡 상품 안내 이미지 — 상품 사진 받기", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const png = () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });

  async function seedPhotos() {
    await addCategories();
    await addProduct({ id: "p-photo", name: "사진 있는 사과", image: "https://img.example/apple.jpg" });
    await addProduct({ id: "p-photo-hidden", name: "숨긴 사진 배", visible: false, image: "https://img.example/pear.jpg" });
  }

  it("공개 단가표에 있는 사진만 · 내부 주소·이미지가 아닌 파일·큰 파일 막기 · 주소가 바뀌면 바뀐 곳도 확인", async () => {
    await seedPhotos();
    const fetchMock = vi.spyOn(globalThis, "fetch");

    for (const raw of ["사진", "ftp://img.example/apple.jpg", "http://127.0.0.1/a.png", "http://192.168.0.2/a.png", "http://10.1.2.3/a.png",
      "http://172.20.0.1/a.png", "http://169.254.169.254/latest", "http://[::1]/a.png", "http://metadata.google.internal/x", "http://printer.local/a.png"]) {
      await expect(cardnews.fetchCardnewsImage(raw, NOW)).rejects.toMatchObject({ status: 400 });
    }
    // 공개 단가표에 없는 사진(숨긴 상품 사진 포함)은 받지 않음
    await expect(cardnews.fetchCardnewsImage("https://img.example/other.jpg", NOW)).rejects.toMatchObject({ status: 404 });
    await expect(cardnews.fetchCardnewsImage("https://img.example/pear.jpg", NOW)).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(png());
    const ok = await cardnews.fetchCardnewsImage(" https://img.example/apple.jpg ", NOW);
    expect(ok.contentType).toBe("image/png");
    expect([...ok.bytes]).toEqual([...PNG]);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://img.example/apple.jpg");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual" });

    // 주소가 바뀌면 바뀐 주소도 같은 규칙으로 확인
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://cdn.example/real.png" } })).mockResolvedValueOnce(png());
    expect((await cardnews.fetchCardnewsImage("https://img.example/apple.jpg", NOW)).contentType).toBe("image/png");
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual(["https://img.example/apple.jpg", "https://cdn.example/real.png"]);

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://127.0.0.1/evil.png" } }));
    await expect(cardnews.fetchCardnewsImage("https://img.example/apple.jpg", NOW)).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(null, { status: 302, headers: { location: "https://cdn.example/loop.png" } }));
    await expect(cardnews.fetchCardnewsImage("https://img.example/apple.jpg", NOW)).rejects.toMatchObject({ status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response("<html></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }));
    await expect(cardnews.fetchCardnewsImage("https://img.example/apple.jpg", NOW)).rejects.toMatchObject({ status: 400 });

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(4 * 1024 * 1024 + 1), { status: 200, headers: { "content-type": "image/jpeg" } }));
    await expect(cardnews.fetchCardnewsImage("https://img.example/apple.jpg", NOW)).rejects.toMatchObject({ status: 400 });

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response("없음", { status: 404, headers: { "content-type": "text/plain" } }));
    await expect(cardnews.fetchCardnewsImage("https://img.example/apple.jpg", NOW)).rejects.toMatchObject({ status: 502 });

    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(cardnews.fetchCardnewsImage("https://img.example/apple.jpg", NOW)).rejects.toMatchObject({ status: 502 });
  });

  it("GET …/kakao-cardnews/image: 관리자만 · 사진 그대로 · 캐시·보안 머리글", async () => {
    await seedPhotos();
    const path = `/api/catalog/admin/kakao-cardnews/image?u=${encodeURIComponent("https://img.example/apple.jpg")}`;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => png());

    expect((await app.fetch(new Request(`http://localhost${path}`))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await fetchWithAuth(app, user.token, path)).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    const token = await adminToken();
    const res = await fetchWithAuth(app, token, path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, max-age=600");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...PNG]);

    const blocked = await fetchWithAuth(app, token, `/api/catalog/admin/kakao-cardnews/image?u=${encodeURIComponent("http://127.0.0.1/a.png")}`);
    expect(blocked.status).toBe(400);
    expect((await json(blocked)).ok).toBe(false);
    expect((await fetchWithAuth(app, token, "/api/catalog/admin/kakao-cardnews/image")).status).toBe(400);
    expect((await fetchWithAuth(app, token, `/api/catalog/admin/kakao-cardnews/image?u=${encodeURIComponent("https://img.example/pear.jpg")}`)).status).toBe(404);
  });
});

// ── 공용 규칙(packages/shared/src/kakao-cardnews.ts) ─────────────────
const item = (id: string, categoryId: string | null = "c-farm", price: number | null = 1000): CardnewsItem =>
  ({ key: `${id}|`, productId: id, categoryId, name: id, imageUrl: null, price });
const row = (id: string, direction: "up" | "down", categoryId = "c-farm"): CardnewsPriceRow => ({
  key: `${id}|`,
  productId: id,
  categoryId,
  name: id,
  imageUrl: null,
  direction,
  aPrice: direction === "up" ? change(1000, 1100) : change(1100, 1000),
  generalPrice: null
});
const many = <T,>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index));
const picksOf = (groups: Array<[PickGroupKey, number, string?]>): CardnewsPicks => ({
  mode: "auto",
  roundId: null,
  period: "12.15(월) ~ 12.28(월)",
  anchor: "20261228",
  groups: groups.map(([key, count, categoryId]) => ({
    key,
    label: PICK_GROUPS[key].label,
    items: many(count, (index) => ({
      rank: index + 1,
      productId: `${key}-${index}`,
      categoryId: categoryId ?? "c-farm",
      name: `${key} ${index + 1}`,
      imageUrl: null,
      price: 1000,
      optionCount: 1,
      delivery: "domestic" as const,
      status: "on_sale" as const,
      reasons: []
    }))
  }))
});
const content = (counts: Partial<Record<"soldOut" | "restocked" | "newProducts" | "up" | "down", number>>, picks: CardnewsPicks | null = null) => ({
  soldOut: many(counts.soldOut ?? 0, (index) => item(`s${index}`)),
  restocked: many(counts.restocked ?? 0, (index) => item(`r${index}`)),
  newProducts: many(counts.newProducts ?? 0, (index) => item(`n${index}`)),
  up: many(counts.up ?? 0, (index) => row(`u${index}`, "up")),
  down: many(counts.down ?? 0, (index) => row(`d${index}`, "down")),
  picks
});

describe("카톡 상품 안내 이미지 — 공용 규칙", () => {
  it("쪽 크기에 맞춘 줄 수 · 고르게 나누기", () => {
    expect(CARDNEWS_PRICE_ROWS_PER_PAGE).toBe(14);
    expect(CARDNEWS_STOCK_ROWS_PER_PAGE).toBe(16);
    expect(balancedChunks(50, 14)).toEqual([[0, 13], [13, 26], [26, 38], [38, 50]]);
    expect(balancedChunks(14, 14)).toEqual([[0, 14]]);
    expect(balancedChunks(15, 14)).toEqual([[0, 8], [8, 15]]);
    expect(balancedChunks(0, 14)).toEqual([]);
  });

  it("쪽 나누기: 표지 → 품절·재입고·신규(이어 붙임) → 가격 인상 → 인하 → TOP 10(빈 묶음 뺌) · 파일 이름은 보내는 순서대로", () => {
    const picks = picksOf([["fresh", 2], ["processed", 0], ["health", 1]]);
    const plan = planCardnewsPages(content({ soldOut: 3, restocked: 20, newProducts: 2, up: 15, down: 3 }, picks));
    expect(plan.pages.map((page) => page.fileName)).toEqual([
      "01_cover.png", "02_stock.png", "03_stock.png", "04_price-up.png", "05_price-up.png", "06_price-down.png", "07_top10-fresh.png", "08_top10-health.png"
    ]);
    expect(plan.pages[1]).toMatchObject({ kind: "stock", number: 2, blocks: [
      { section: "soldOut", from: 0, to: 3, total: 3, continued: false },
      { section: "restocked", from: 0, to: 11, total: 20, continued: false }
    ] });
    expect(plan.pages[2]).toMatchObject({ kind: "stock", blocks: [
      { section: "restocked", from: 11, to: 20, total: 20, continued: true },
      { section: "newProducts", from: 0, to: 2, total: 2, continued: false }
    ] });
    expect(plan.pages.slice(3, 6)).toMatchObject([
      { kind: "price", section: "up", from: 0, to: 8, total: 15 },
      { kind: "price", section: "up", from: 8, to: 15, total: 15 },
      { kind: "price", section: "down", from: 0, to: 3, total: 3 }
    ]);
    expect(plan.sections).toEqual({
      soldOut: { first: 2, last: 2 },
      restocked: { first: 2, last: 3 },
      newProducts: { first: 3, last: 3 },
      up: { first: 4, last: 5 },
      down: { first: 6, last: 6 },
      picks: { first: 7, last: 8 }
    });
    expect(plan.pages.map((page) => cardnewsPageLabel(page, picks))).toEqual([
      "표지", "품절 · 재입고·판매 재개", "재입고·판매 재개 · 신규 상품", "가격 인상 1~8 / 15", "가격 인상 9~15 / 15", "가격 인하 1~3 / 3",
      `TOP 10 · ${PICK_GROUPS.fresh.label}`, `TOP 10 · ${PICK_GROUPS.health.label}`
    ]);
    expect(cardnewsImageName("2026-12-28", plan.pages[0])).toBe("두고푸드_상품안내_12월28일_01_cover.png");
  });

  it("쪽 나누기: 칸 제목 아래 2줄이 안 들어가면 다음 쪽 · 긴 칸은 '이어서' · 쪽이 100장 넘으면 세 자리 · 아무것도 없으면 표지만", () => {
    const tight = planCardnewsPages(content({ soldOut: 15, restocked: 5 }));
    expect(tight.pages.map((page) => (page.kind === "stock" ? page.blocks.map((block) => `${block.section}:${block.from}-${block.to}`) : page.kind))).toEqual([
      "cover", ["soldOut:0-15"], ["restocked:0-5"]
    ]);
    const long = planCardnewsPages(content({ soldOut: 40 }));
    expect(long.pages.slice(1).map((page) => (page.kind === "stock" ? page.blocks.map((block) => [block.from, block.to, block.continued]) : []))).toEqual([
      [[0, 16, false]], [[16, 32, true]], [[32, 40, true]]
    ]);
    const huge = planCardnewsPages(content({ up: 1400 }));
    expect(huge.pages).toHaveLength(101);
    expect(huge.pages[0].fileName).toBe("001_cover.png");
    expect(huge.pages[100].fileName).toBe("101_price-up.png");
    const empty = planCardnewsPages(content({}));
    expect(empty.pages).toEqual([{ kind: "cover", number: 1, fileName: "01_cover.png" }]);
    expect(empty.sections).toEqual({});
  });

  it("설정 적용: 뺄 상품·카테고리는 모든 칸(TOP 10 포함)에서 빼고 TOP 10 순위를 다시 매김 · 신규 칸 끄기 · 맨 아래 글 정리", () => {
    const view = {
      day: "2026-12-28",
      soldOut: [item("a"), item("b", "c-proc")],
      restocked: [item("c"), item("d", null)],
      newProducts: [item("e")],
      up: [row("f", "up", "c-proc"), row("g", "up")],
      down: [row("h", "down")],
      picks: picksOf([["fresh", 3], ["processed", 1, "c-proc"], ["health", 0]])
    };
    const settings = { picksMode: "round" as const, includeNew: false, excludeCategoryIds: ["c-proc"], excludeProductIds: ["c", "fresh-0"], footerNote: "  ※ 리뷰 택배 서비스 제외 " };
    const applied = applyCardnewsSettings(view, settings, { includePicks: true });
    expect(applied.soldOut.map((value) => value.productId)).toEqual(["a"]);
    expect(applied.restocked.map((value) => value.productId)).toEqual(["d"]);
    expect(applied.newProducts).toEqual([]);
    expect(applied.up.map((value) => value.productId)).toEqual(["g"]);
    expect(applied.down.map((value) => value.productId)).toEqual(["h"]);
    expect(applied.picks?.groups.map((group) => [group.key, group.items.map((pick) => [pick.productId, pick.rank])])).toEqual([
      ["fresh", [["fresh-1", 1], ["fresh-2", 2]]]
    ]);
    expect(applied.footerNote).toBe("※ 리뷰 택배 서비스 제외");
    expect(cardnewsCounts(applied)).toEqual({ soldOut: 1, restocked: 1, newProducts: 0, up: 1, down: 1, changes: 4, picks: 2 });

    expect(applyCardnewsSettings(view, settings, { includePicks: false }).picks).toBeNull();
    expect(applyCardnewsSettings(view, { ...settings, excludeProductIds: ["fresh-0", "fresh-1", "fresh-2"] }, { includePicks: true }).picks).toBeNull();
    expect(applyCardnewsSettings(view, DEFAULT_CARDNEWS_SETTINGS, { includePicks: true }).newProducts).toHaveLength(1);
  });

  it("설정 정리: 모르는 값은 기본값 · 뺄 목록 300개 · 맨 아래 글 한 줄 60자", () => {
    expect(normalizeCardnewsSettings(null)).toEqual(DEFAULT_CARDNEWS_SETTINGS);
    const cleaned = normalizeCardnewsSettings({
      picksMode: "weekly",
      includeNew: "yes",
      excludeCategoryIds: "c-farm",
      excludeProductIds: [...many(310, (index) => `p${index}`), "x".repeat(81)],
      footerNote: "가".repeat(80)
    });
    expect(cleaned.picksMode).toBe("round");
    expect(cleaned.includeNew).toBe(true);
    expect(cleaned.excludeCategoryIds).toEqual([]);
    expect(cleaned.excludeProductIds).toHaveLength(300);
    expect(cleaned.footerNote).toHaveLength(60);
    expect(cleanCardnewsFooter("  ※ 리뷰\n\t택배   제외  ")).toBe("※ 리뷰 택배 제외");
    expect(cleanCardnewsFooter(3)).toBe("");
  });

  it("TOP 10 넣는 날: 게시 회차(오늘이 든 → 지난 → 앞날) 또는 2026-12-28부터 매주 월요일(2026-12-30 전에는 14일마다)", () => {
    expect(cardnewsPicksAnchor([], "20261228")).toBe("20261228");
    const issues = [
      { id: "20270111", published: true },
      { id: "20270125", published: false },
      { id: "20270113", published: true }
    ];
    expect(cardnewsPicksAnchor(issues, "20270115")).toBe("20270111");
    expect(cardnewsPicksAnchor(issues, "20270201")).toBe("20270111");
    expect(cardnewsPicksAnchor(issues, "20261230")).toBe("20270111");

    expect(isCardnewsPicksDay("2026-12-28", "20261228")).toBe(true);
    // 매주 월요일 — 바로 다음 주 월요일도 TOP 10 넣는 날
    expect(isCardnewsPicksDay("2027-01-04", "20261228")).toBe(true);
    expect(isCardnewsPicksDay("2027-01-11", "20261228")).toBe(true);
    expect(isCardnewsPicksDay("2026-12-21", "20261228")).toBe(true);
    expect(isCardnewsPicksDay("2026-12-14", "20261228")).toBe(true);
    // 월요일이 아닌 날은 아님
    expect(isCardnewsPicksDay("2026-12-29", "20261228")).toBe(false);
    expect(isCardnewsPicksDay("2027-01-03", "20261228")).toBe(false);
    expect(isCardnewsPicksDay("어제", "20261228")).toBe(false);
    expect(nextCardnewsPicksDay("2026-12-29", "20261228")).toBe("2027-01-04");
    expect(nextCardnewsPicksDay("2027-01-03", "20261228")).toBe("2027-01-04");
    expect(nextCardnewsPicksDay("2026-12-28", "20261228")).toBe("2026-12-28");
    expect(nextCardnewsPicksDay("어제", "20261228")).toBe("");

    const anchor = { anchor: "20261228" };
    expect(cardnewsPicksDefault("2026-12-28", anchor, "round")).toBe(true);
    expect(cardnewsPicksDefault("2026-12-29", anchor, "round")).toBe(false);
    expect(cardnewsPicksDefault("2026-12-29", anchor, "always")).toBe(true);
    expect(cardnewsPicksDefault("2026-12-28", anchor, "off")).toBe(false);
    expect(cardnewsPicksDefault("2026-12-28", null, "always")).toBe(false);
  });

  it("글자: 원 · 차이(빼기는 긴 줄표) · 인상·인하 방향 · 상품 이름 줄 · ZIP 이름", () => {
    expect(cardnewsWon(12000)).toBe("12,000원");
    expect(cardnewsDiffText(change(10000, 11000))).toBe("+1,000원");
    expect(cardnewsDiffText(change(11000, 10000))).toBe("\u22121,000원");
    expect(cardnewsDiffText(change(10000, 10000))).toBe("0원");

    expect(cardnewsDirectionOf({ aPrice: change(9000, 9500), generalPrice: change(12000, 11500) })).toBe("up");
    expect(cardnewsDirectionOf({ aPrice: null, generalPrice: change(12000, 11000) })).toBe("down");
    expect(cardnewsDirectionOf({ aPrice: change(0, 5000), generalPrice: change(12000, 11000) })).toBe("down");
    expect(cardnewsDirectionOf({ aPrice: null, generalPrice: null })).toBeNull();

    expect(cardnewsSampleNames(["A", "B", "C", "D", "E"].map((name) => ({ name })))).toBe("A · B · C 외 2종");
    expect(cardnewsSampleNames([{ name: "A" }, { name: "B" }])).toBe("A · B");
    expect(cardnewsSampleNames([])).toBe("");

    expect(cardnewsZipName("2026-12-28")).toBe("두고푸드_상품안내_12월28일.zip");
    expect(cardnewsZipName("2027-01-05")).toBe("두고푸드_상품안내_1월5일.zip");
    expect(cardnewsZipName("어제")).toBe("두고푸드_상품안내.zip");
  });
});
