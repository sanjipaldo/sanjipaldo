// 상품 리스트 위 '일괄변경 양식' → 고쳐서 '엑셀 업로드'(2026-12-02 관리자 신고 "일괄변경 양식에서 원가를 고쳐 올렸는데 수강생 단가가 바뀐다").
// 예전 양식은 '매입원가' 칸에 수강생 단가를 넣고 올릴 때도 그 칸을 수강생 단가로 읽었으며 원가 칸이 없었습니다.
// 이제 5 원가(매입원가) · 6 수강생 단가 · 7 기본가(일반공급가)를 실제 API로 받고 → 고치고 → 올려서 DB까지 확인합니다.
// 2026-12-03 관리자 요청 "원가·수강생 단가·기본가를 엑셀로 한 번에": 7번째 칸 이름 '일반공급가(공급가)' → '기본가(일반공급가)'(예전 이름도 받음),
// 상품 리스트에서 체크한 상품만 받기(POST /admin/products/export-bulk, 선택 막대 '엑셀로 가격 바꾸기').
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "catalog-excel-bulk-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

type Preview = {
  format?: string;
  totalRows: number;
  matchedRows: number;
  affectedProducts: number;
  changes: Array<{ row: number; productName: string; optionName: string | null; field: string; before: unknown; after: unknown }>;
  errors: Array<{ row: number; message: string }>;
  warnings: string[];
};

describe("데이터센터 일괄변경 양식: 원가·수강생 단가·일반공급가", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  beforeEach(async () => {
    await resetDatabase();
    // 이 파일만 쓰는 임시 DB: 시험 상품만 남김(옵션은 상품을 지우면 함께 지워짐)
    await executeSql("DELETE FROM price_histories");
    await executeSql("DELETE FROM products");
    const insert = "INSERT INTO products (id, productCode, name, costPrice, aPrice, generalPrice, salePriceMode, shippingType, categoryId, notes, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES (?, ?, ?, ?, ?, ?, 'autonomous', 'domestic', 'cat-domestic-farm', ?, 1, 0, 1, ?)";
    await executeSql(insert, ["bt-1", "BT-001", "시험 사과 5kg", 5000, 5500, 6000, "아침 수확", 1]);
    await executeSql(insert, ["bt-2", "BT-002", "시험 배 7kg", 7000, 7700, 8400, null, 2]);
    const option = "INSERT INTO product_options (id, productId, name, costPrice, aPrice, generalPrice, salePriceMode, isSoldOut, sortOrder) VALUES (?, 'bt-2', ?, ?, ?, ?, 'autonomous', 0, ?)";
    await executeSql(option, ["bt-2-big", "대과", 9000, 9900, 10800, 0]);
    await executeSql(option, ["bt-2-small", "소과", 6000, 6600, 7200, 1]);
  });

  async function adminToken() {
    const user = await signUpAndGetToken(app);
    await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
    return user.token;
  }

  async function download(token: string, mode: "bulk" | "list") {
    const res = await fetchWithAuth(app, token, `/api/catalog/admin/products/export?mode=${mode}`);
    expect(res.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.arrayBuffer());
    return book;
  }

  async function bytesOf(book: ExcelJS.Workbook) {
    return new Uint8Array(await book.xlsx.writeBuffer());
  }

  // fetchWithAuth는 본문이 있으면 JSON 머리글을 붙여 파일 올리기는 직접 보냅니다.
  async function upload(token: string, step: "preview" | "apply", bytes: Uint8Array) {
    const form = new FormData();
    form.set("file", new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "상품일괄변경.xlsx");
    const res = await app.fetch(new Request(`http://localhost/api/catalog/admin/products/import-${step}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form }));
    return { status: res.status, body: (await res.json()) as { ok: boolean; data: Preview; error?: { message?: string } } };
  }

  const values = (sheet: ExcelJS.Worksheet, rowNumber: number) => (sheet.getRow(rowNumber).values as unknown[]).slice(1, 21);
  const rowOf = (sheet: ExcelJS.Worksheet, identifier: string) => {
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) if (sheet.getRow(rowNumber).getCell(2).value === identifier) return rowNumber;
    throw new Error(`no row ${identifier}`);
  };
  const prices = async (table: "products" | "product_options", id: string) => (await executeSql(`SELECT costPrice, aPrice, generalPrice FROM ${table} WHERE id = ?`, [id])).rows[0];

  it("양식: 5 원가(매입원가) · 6 수강생 단가 · 7 기본가(일반공급가) 칸에 그 값이 들어가요(옵션 줄도)", async () => {
    const token = await adminToken();
    const sheet = (await download(token, "bulk")).worksheets[0];
    expect(values(sheet, 1).slice(0, 8)).toEqual(["상품코드", "식별ID(수정금지)", "구분", "상품명", "원가(매입원가)", "수강생 단가", "기본가(일반공급가)", "소비자가"]);
    expect(values(sheet, rowOf(sheet, "product:bt-1")).slice(0, 7)).toEqual(["BT-001", "product:bt-1", "상품", "시험 사과 5kg", 5000, 5500, 6000]);
    expect(values(sheet, rowOf(sheet, "option:bt-2-big")).slice(0, 7)).toEqual(["BT-002", "option:bt-2-big", "옵션", "시험 배 7kg · 대과", 9000, 9900, 10800]);
  });

  it("받은 양식을 그대로 올리면 바뀌는 것이 없어요", async () => {
    const token = await adminToken();
    const preview = await upload(token, "preview", await bytesOf(await download(token, "bulk")));
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ totalRows: 4, matchedRows: 4, affectedProducts: 0, changes: [], errors: [] });
    // 일괄변경 양식으로 읽음(단가관리·공급사 단가표·상품 리스트 양식이 아님)
    expect(preview.body.data.format).toBeUndefined();
  });

  it("원가 칸만 고쳐 올리면 원가만 바뀌어요(수강생 단가·일반공급가는 그대로 · 옵션도 · 가격변동 이력)", async () => {
    const token = await adminToken();
    const book = await download(token, "bulk");
    const sheet = book.worksheets[0];
    sheet.getRow(rowOf(sheet, "product:bt-1")).getCell(5).value = 5200;
    sheet.getRow(rowOf(sheet, "option:bt-2-big")).getCell(5).value = 9100;
    const bytes = await bytesOf(book);

    const preview = await upload(token, "preview", bytes);
    expect(preview.body.data.errors).toEqual([]);
    expect(preview.body.data.changes.map((change) => [change.productName, change.optionName, change.field, change.before, change.after])).toEqual([
      ["시험 사과 5kg", null, "원가", 5000, 5200],
      ["시험 배 7kg", "대과", "원가", 9000, 9100]
    ]);
    expect(preview.body.data.warnings[0]).toContain("원가(매입원가) 칸은 원가");

    const applied = await upload(token, "apply", bytes);
    expect(applied.status).toBe(200);
    expect(await prices("products", "bt-1")).toMatchObject({ costPrice: 5200, aPrice: 5500, generalPrice: 6000 });
    expect(await prices("products", "bt-2")).toMatchObject({ costPrice: 7000, aPrice: 7700, generalPrice: 8400 });
    const options = await executeSql("SELECT name, costPrice, aPrice, generalPrice FROM product_options WHERE productId = 'bt-2' ORDER BY sortOrder");
    expect(options.rows.map((row) => [row.name, row.costPrice, row.aPrice, row.generalPrice])).toEqual([["대과", 9100, 9900, 10800], ["소과", 6000, 6600, 7200]]);
    const history = await executeSql("SELECT productId, optionName, field, oldPrice, newPrice FROM price_histories ORDER BY field, productId");
    expect(history.rows.map((row) => [row.productId, row.optionName, row.field, row.oldPrice, row.newPrice])).toEqual([
      ["bt-1", null, "costPrice", 5000, 5200],
      ["bt-2", "대과", "costPrice", 9000, 9100]
    ]);

    // 고친 뒤 다시 받은 양식에도 새 원가
    const again = (await download(token, "bulk")).worksheets[0];
    expect(again.getRow(rowOf(again, "product:bt-1")).getCell(5).value).toBe(5200);
  });

  it("수강생 단가 칸·일반공급가 칸은 그 값만 바꿔요 · 지운 칸은 그대로 · 잘못 쓴 값은 칸 이름으로 알려요", async () => {
    const token = await adminToken();
    const book = await download(token, "bulk");
    const sheet = book.worksheets[0];
    const pear = sheet.getRow(rowOf(sheet, "product:bt-2"));
    pear.getCell(5).value = null; // 원가 칸을 비우면 그대로
    pear.getCell(6).value = 7800;
    pear.getCell(7).value = "8,500";
    const preview = await upload(token, "preview", await bytesOf(book));
    expect(preview.body.data.changes.map((change) => [change.field, change.before, change.after])).toEqual([["수강생 단가", 7700, 7800], ["일반공급가", 8400, 8500]]);
    await upload(token, "apply", await bytesOf(book));
    expect(await prices("products", "bt-2")).toMatchObject({ costPrice: 7000, aPrice: 7800, generalPrice: 8500 });

    sheet.getRow(rowOf(sheet, "product:bt-1")).getCell(5).value = "오천";
    const wrong = await upload(token, "preview", await bytesOf(book));
    expect(wrong.body.data.errors).toEqual([{ row: rowOf(sheet, "product:bt-1"), message: "원가는 0 이상의 정수여야 합니다." }]);
  });

  it("예전 양식(매입원가 = 수강생 단가 · 부자재가 칸)은 받지 않고 새 양식을 받으라고 알려요 — 값은 바뀌지 않음", async () => {
    const token = await adminToken();
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("기본 양식");
    sheet.addRow(["상품코드", "식별ID(수정금지)", "구분", "상품명", "매입원가", "부자재가", "공급가", "소비자가", "노출여부", "품절여부", "과세여부", "관리코드", "바코드", "출고지", "제조연월일", "소비기한", "상품 간략설명", "해외배송", "발주상품명", "발주단위"]);
    sheet.addRow(["BT-001", "product:bt-1", "상품", "시험 사과 5kg", 5200, null, 6000, null, "Y", "N", "N", null, null, null, null, null, "아침 수확", "N", null, null]);
    const bytes = await bytesOf(book);
    for (const step of ["preview", "apply"] as const) {
      const res = await upload(token, step, bytes);
      expect(res.status).toBe(400);
      expect(res.body.error?.message).toContain("예전 일괄변경 양식");
      expect(res.body.error?.message).toContain("상품 리스트 위 '일괄변경 양식'(또는 상품을 체크한 뒤 선택 막대의 '엑셀로 가격 바꾸기')을 다시 받아");
    }
    expect(await prices("products", "bt-1")).toMatchObject({ costPrice: 5000, aPrice: 5500, generalPrice: 6000 });
  });

  it("상품 리스트 받기: '매입원가' 칸도 원가 · 그대로 다시 올려도 원가는 그대로", async () => {
    const token = await adminToken();
    const book = await download(token, "list");
    const sheet = book.worksheets[0];
    const header = (sheet.getRow(1).values as unknown[]).map((value) => String(value ?? "").replace(/\s+/g, ""));
    const column = (name: string) => header.indexOf(name);
    let apple = 0;
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) if (sheet.getRow(rowNumber).getCell(column("상품코드")).value === "BT-001") apple = rowNumber;
    const appleRow = sheet.getRow(apple);
    expect([appleRow.getCell(column("매입원가")).value, appleRow.getCell(column("총원가(부자재비용포함)")).value, appleRow.getCell(column("공급가")).value]).toEqual([5000, 5000, 6000]);
    const preview = await upload(token, "preview", await bytesOf(book));
    expect(preview.body.data.format).toBe("baljuora");
    expect(preview.body.data.changes.filter((change) => change.field === "원가")).toEqual([]);
  });

  // 상품 리스트에서 체크한 상품만 받기(선택 막대 '엑셀로 가격 바꾸기')
  async function downloadSelected(token: string, ids: unknown) {
    const res = await fetchWithAuth(app, token, "/api/catalog/admin/products/export-bulk", { method: "POST", body: JSON.stringify({ ids }) });
    return res;
  }
  const revision = async () => (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'catalog_revision'")).rows[0]?.value ?? null;

  it("체크한 상품만 받아 원가·수강생 단가·기본가를 한 번에 고쳐 올리면 세 가격이 한 번에 바뀌어요(옵션 포함 · 가격변동 이력)", async () => {
    const token = await adminToken();
    const res = await downloadSelected(token, ["bt-2"]);
    expect(res.status).toBe(200);
    expect(decodeURIComponent(res.headers.get("Content-Disposition") ?? "")).toContain("상품가격변경_선택1개_");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.arrayBuffer());
    const sheet = book.worksheets[0];
    // 머리 줄은 전체 양식과 같고, 체크한 상품(과 옵션)만 담김
    expect(values(sheet, 1).slice(4, 7)).toEqual(["원가(매입원가)", "수강생 단가", "기본가(일반공급가)"]);
    const identifiers = Array.from({ length: sheet.rowCount - 1 }, (_, index) => sheet.getRow(index + 2).getCell(2).value);
    expect(identifiers).toEqual(["product:bt-2", "option:bt-2-big", "option:bt-2-small"]);

    const pear = sheet.getRow(rowOf(sheet, "product:bt-2"));
    pear.getCell(5).value = 7100;
    pear.getCell(6).value = 7900;
    pear.getCell(7).value = 8600;
    const big = sheet.getRow(rowOf(sheet, "option:bt-2-big"));
    big.getCell(5).value = 9200;
    big.getCell(6).value = 10100;
    big.getCell(7).value = 11000;
    const bytes = await bytesOf(book);

    const preview = await upload(token, "preview", bytes);
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ totalRows: 3, matchedRows: 3, affectedProducts: 1, errors: [] });
    expect(preview.body.data.changes.map((change) => [change.optionName, change.field, change.before, change.after])).toEqual([
      [null, "원가", 7000, 7100],
      [null, "수강생 단가", 7700, 7900],
      [null, "일반공급가", 8400, 8600],
      ["대과", "원가", 9000, 9200],
      ["대과", "수강생 단가", 9900, 10100],
      ["대과", "일반공급가", 10800, 11000]
    ]);
    expect(preview.body.data.warnings[0]).toContain("기본가(일반공급가) 칸은 일반공급가");

    const applied = await upload(token, "apply", bytes);
    expect(applied.status).toBe(200);
    expect(await prices("products", "bt-2")).toMatchObject({ costPrice: 7100, aPrice: 7900, generalPrice: 8600 });
    expect(await prices("product_options", "bt-2-big")).toMatchObject({ costPrice: 9200, aPrice: 10100, generalPrice: 11000 });
    expect(await prices("product_options", "bt-2-small")).toMatchObject({ costPrice: 6000, aPrice: 6600, generalPrice: 7200 });
    // 체크하지 않은 상품은 그대로
    expect(await prices("products", "bt-1")).toMatchObject({ costPrice: 5000, aPrice: 5500, generalPrice: 6000 });
    const history = await executeSql("SELECT optionName, field, oldPrice, newPrice FROM price_histories WHERE productId = 'bt-2' ORDER BY optionName IS NOT NULL, field");
    expect(history.rows.map((row) => [row.optionName, row.field, row.oldPrice, row.newPrice])).toEqual([
      [null, "aPrice", 7700, 7900],
      [null, "costPrice", 7000, 7100],
      [null, "generalPrice", 8400, 8600],
      ["대과", "aPrice", 9900, 10100],
      ["대과", "costPrice", 9000, 9200],
      ["대과", "generalPrice", 10800, 11000]
    ]);
  });

  it("여러 상품을 체크하면 진열순서대로 모두 담기고 지운 상품·없는 id는 빼요", async () => {
    const token = await adminToken();
    await executeSql("INSERT INTO products (id, productCode, name, costPrice, aPrice, generalPrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder, deletedAt) VALUES ('bt-3', 'BT-003', '지운 상품', 1000, 1100, 1200, 'autonomous', 'domestic', 'cat-domestic-farm', 0, 0, 1, 3, ?)", [new Date().toISOString()]);
    const res = await downloadSelected(token, ["bt-2", "bt-1", "bt-3", "없는-상품"]);
    expect(res.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.arrayBuffer());
    const sheet = book.worksheets[0];
    expect(Array.from({ length: sheet.rowCount - 1 }, (_, index) => sheet.getRow(index + 2).getCell(2).value)).toEqual(["product:bt-1", "product:bt-2", "option:bt-2-big", "option:bt-2-small"]);
  });

  it("어제(12-02) 받은 양식 — 7번째 칸 이름 '일반공급가(공급가)' — 도 그대로 받아요", async () => {
    const token = await adminToken();
    const book = await download(token, "bulk");
    const sheet = book.worksheets[0];
    sheet.getRow(1).getCell(7).value = "일반공급가(공급가)";
    sheet.getRow(rowOf(sheet, "product:bt-1")).getCell(7).value = 6100;
    const preview = await upload(token, "preview", await bytesOf(book));
    expect(preview.status).toBe(200);
    expect(preview.body.data.format).toBeUndefined();
    expect(preview.body.data.changes.map((change) => [change.productName, change.field, change.before, change.after])).toEqual([["시험 사과 5kg", "일반공급가", 6000, 6100]]);
    await upload(token, "apply", await bytesOf(book));
    expect(await prices("products", "bt-1")).toMatchObject({ costPrice: 5000, aPrice: 5500, generalPrice: 6100 });
  });

  it("체크한 상품 받기: 빈 목록·잘못된 본문 400 · 찾지 못한 상품만이면 404 · 공개 단가표 버전은 그대로 · 로그인 없음 401", async () => {
    const token = await adminToken();
    expect((await downloadSelected(token, [])).status).toBe(400);
    expect((await downloadSelected(token, "bt-1")).status).toBe(400);
    const missing = await downloadSelected(token, ["없는-상품"]);
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error?: { message?: string } }).error?.message).toContain("체크한 상품을 찾지 못했어요");

    const before = await revision();
    expect((await downloadSelected(token, ["bt-1"])).status).toBe(200);
    expect(await revision()).toBe(before);

    const anonymous = await app.fetch(new Request("http://localhost/api/catalog/admin/products/export-bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ["bt-1"] }) }));
    expect(anonymous.status).toBe(401);
  });

  it("로그인 없이 받기·올리기는 401", async () => {
    const res = await app.fetch(new Request("http://localhost/api/catalog/admin/products/export?mode=bulk"));
    expect(res.status).toBe(401);
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array([1, 2, 3])]), "x.xlsx");
    const posted = await app.fetch(new Request("http://localhost/api/catalog/admin/products/import-preview", { method: "POST", body: form }));
    expect(posted.status).toBe(401);
  });
});
