import ExcelJS from "exceljs";
import { DatabaseError } from "../_core/db";
import { createProduct, getAdminCatalog, getDeletedProductsForRestore, getShippingPolicies, type ProductInput, restoreDeletedProduct, updateProduct } from "./catalog";
import { createCategoryFallback } from "./category-fallback";
import { loadProductExtrasMap } from "./product-extras";
import { shippingUnitLabel } from "@repo/shared/product-extras";
import { costMarkupPrice } from "@repo/shared/price-markup";

const LIST_HEADERS = [
  "등록일", "노출여부", "품절여부", "상품코드", "관리코드", "상품명", "발주상품명",
  "발주단위", "단위", "단위값", "매입처", "과세여부", "해외배송", "매입원가",
  "총 원가\n(부자재 비용포함)", "공급가", "소비자가", "매입 배송정책", "매출 배송정책",
  "택배사", "상품 간략설명", "판매량", "창고", "바코드", "출고지", "제조연월일", "소비기한"
] as const;

// 데이터센터 일괄변경 양식(상품 리스트 위 '일괄변경 양식' → 고쳐서 '엑셀 업로드').
// 2026-12-02 관리자 신고 "일괄변경 양식에서 원가를 고쳐 올렸는데 수강생 단가가 바뀐다": 예전 양식은 '매입원가' 칸에 수강생 단가를 넣고
// 올릴 때도 그 칸을 수강생 단가로 읽었으며 원가 칸이 없었습니다. 이제 가격 칸은 DB센터 칸 그대로 5 원가 · 6 수강생 단가 · 7 일반공급가이고
// (괄호는 발주오라 이름 — 발주오라 매입원가 = DB센터 원가, 공급가 = 일반공급가), 예전 '부자재가'(늘 비어 있던 칸) 자리에 수강생 단가를 두어 다른 칸 위치는 그대로입니다.
// 2026-12-03 관리자 요청 "원가·수강생 단가·기본가를 한 번에 엑셀로": 상품 리스트가 일반공급가 칸 아래에 '기본가'라고 보여 주어
// 7번째 칸 이름을 '기본가(일반공급가)'로 바꿨습니다(값·위치는 그대로). 하루 전(2026-12-02) 받은 양식의 '일반공급가(공급가)'도 같은 양식으로 받습니다.
const BULK_HEADERS = [
  "상품코드", "식별ID(수정금지)", "구분", "상품명", "원가(매입원가)", "수강생 단가", "기본가(일반공급가)",
  "소비자가", "노출여부", "품절여부", "과세여부", "관리코드", "바코드", "출고지",
  "제조연월일", "소비기한", "상품 간략설명", "해외배송", "발주상품명", "발주단위"
] as const;
// 같은 칸으로 받는 예전 이름(칸 번호 0부터 → 이름들)
const BULK_HEADER_ALIASES: Record<number, readonly string[]> = { 6: ["일반공급가(공급가)"] };
function isBulkHeaderRow(headers: string[]) {
  return headers.every((header, index) => header === BULK_HEADERS[index] || (BULK_HEADER_ALIASES[index] ?? []).includes(header));
}
// 예전 일괄변경 양식(2026-12-02 전에 받은 파일): '매입원가' 칸 = 수강생 단가라 그대로 받으면 고치지 않은 줄까지 원가가 수강생 단가 값으로 바뀔 수 있어
// 받지 않고 새 양식을 받으라고 알립니다(단가관리 양식으로 잘못 읽히지 않게 그 검사보다 먼저 봄).
const LEGACY_BULK_HEADERS = [
  "상품코드", "식별ID(수정금지)", "구분", "상품명", "매입원가", "부자재가", "공급가",
  "소비자가", "노출여부", "품절여부", "과세여부", "관리코드", "바코드", "출고지",
  "제조연월일", "소비기한", "상품 간략설명", "해외배송", "발주상품명", "발주단위"
] as const;
export const LEGACY_BULK_TEMPLATE_MESSAGE = "예전 일괄변경 양식이에요. 예전 양식은 '매입원가' 칸에 수강생 단가가 들어 있어 그대로 올리면 원가·수강생 단가가 잘못 바뀔 수 있어요. 상품 리스트 위 '일괄변경 양식'(또는 상품을 체크한 뒤 선택 막대의 '엑셀로 가격 바꾸기')을 다시 받아(원가·수강생 단가·기본가(일반공급가) 칸이 따로 있어요) 고친 뒤 올려 주세요.";

type AdminData = Awaited<ReturnType<typeof getAdminCatalog>>;
type CatalogProduct = AdminData["products"][number];
type ProductDraft = CatalogProduct & { options: CatalogProduct["options"] };

export type BulkWorkbookChange = {
  row: number;
  productName: string;
  optionName: string | null;
  field:
    | "상품명" | "수강생 단가" | "일반공급가" | "원가" | "노출여부" | "품절여부" | "상품 간략설명" | "해외배송"
    | "매입처" | "택배사" | "신규 등록" | "복원";
  before: string | number | boolean | null;
  after: string | number | boolean | null;
};

// 단가관리 양식에서 고를 수 있는 항목: 매입원가(원가) · A급 단가(황금농부 수강생 그룹 공급가) · 공급가(일반공급가)
export type PriceField = "cost" | "a" | "general";
export const ALL_PRICE_FIELDS: PriceField[] = ["cost", "a", "general"];
const A_PRICE_GROUP_KEYWORD = "황금농부";

// 공급사 단가표(계약): 공급사 가격을 두고 원가로 쓰고, 판매가 기준 마진으로 A급 단가·일반공급가를 계산합니다.
// 예) 원가 5,250원 → A급 단가 5,900원(마진 10% 이상), 일반공급가 6,600원(마진 20% 이상). 100원 단위(저가는 50원 단위)로 올립니다.
export const CONTRACT_A_MARGIN_PERCENT = 10;
export const CONTRACT_GENERAL_MARGIN_PERCENT = 20;
// 판매가를 깔끔한 금액으로 맞출 때, 마진이 입력값보다 이만큼(%p)까지는 커져도 100원 단위를 씁니다.
export const CONTRACT_ROUNDING_TOLERANCE_PERCENT = 2;
export function priceWithMargin(cost: number, marginPercent: number) {
  // 마진은 0.1% 단위까지 받습니다. 정수 계산으로 부동소수점 오차(예: 9,999.999…)를 피합니다.
  // 입력한 마진 이상이 되는 가장 작은 100원 단위 금액(끝자리 00)으로 올립니다.
  // 100원 단위로 올리면 마진이 입력값보다 2%p 넘게 커지는 저가 상품만 50원 단위(끝자리 50)로 올립니다.
  const tenths = Math.round(marginPercent * 10);
  const roundUp = (unit: number) => Math.ceil((cost * 1000) / ((1000 - tenths) * unit)) * unit;
  const hundreds = roundUp(100);
  const marginTenths = hundreds > 0 ? ((hundreds - cost) * 1000) / hundreds : 0;
  return marginTenths > tenths + CONTRACT_ROUNDING_TOLERANCE_PERCENT * 10 ? roundUp(50) : hundreds;
}
// 관리자가 업로드 미리보기에서 정하는 값: 마진(%)과 없는 상품 신규 등록 여부
export type ContractOptions = {
  aMargin: number;
  generalMargin: number;
  createMissing: boolean;
  // 미리보기에서 행마다 입력한 신규 상품코드(엑셀에 상품코드 열이 없을 때): { "2": "ass00061" }
  newCodes?: Record<string, string>;
};
export const DEFAULT_CONTRACT_OPTIONS: ContractOptions = {
  aMargin: CONTRACT_A_MARGIN_PERCENT,
  generalMargin: CONTRACT_GENERAL_MARGIN_PERCENT,
  createMissing: true
};

export type BulkWorkbookPreview = {
  totalRows: number;
  matchedRows: number;
  affectedProducts: number;
  changes: BulkWorkbookChange[];
  errors: Array<{ row: number; message: string }>;
  warnings: string[];
  // 발주오라 상품리스트 양식일 때만 채워집니다.
  format?: "bulk" | "baljuora" | "danga" | "contract";
  // 단가관리 양식: 이번에 반영하도록 고른 항목
  priceFields?: PriceField[];
  newProducts?: number;
  // 공급사 단가표 양식: 이번 미리보기에 쓴 마진·신규 등록 설정
  contract?: ContractOptions;
  // 공급사 단가표: 삭제된 상품을 다시 살리는 개수, 신규 등록에 상품코드 입력이 필요한 행
  restoredProducts?: number;
  needsCode?: Array<{ row: number; name: string }>;
};

// 신규 상품은 발주오라 파일에 카테고리 열이 없어 비슷한 상품의 카테고리로 등록하고(category-fallback.ts, 2026-11-30부터 📦 기타를 만들지 않음), 관리자가 나중에 확인합니다.

function styleWorksheet(worksheet: ExcelJS.Worksheet, widths: number[]) {
  worksheet.getRow(1).height = 34;
  worksheet.getRow(1).font = { name: "맑은 고딕", size: 10, bold: true, color: { argb: "FF000000" } };
  worksheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
  worksheet.getRow(1).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  worksheet.columns.forEach((column, index) => {
    column.width = widths[index] ?? 12;
  });
  worksheet.eachRow((row, rowNumber) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.border = {
        top: { style: rowNumber === 1 ? "thin" : "hair", color: { argb: "FFB7B7B7" } },
        left: { style: rowNumber === 1 ? "thin" : "hair", color: { argb: "FFB7B7B7" } },
        bottom: { style: rowNumber === 1 ? "thin" : "hair", color: { argb: "FFB7B7B7" } },
        right: { style: rowNumber === 1 ? "thin" : "hair", color: { argb: "FFB7B7B7" } }
      };
      cell.alignment = { ...cell.alignment, vertical: "middle", wrapText: rowNumber === 1 };
      if (rowNumber > 1) cell.font = { name: "맑은 고딕", size: 10 };
    });
  });
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
}

function formatBaljuoraDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
  const timePart = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  }).format(date);
  return `${datePart} ${timePart}`;
}

function productCode(product: CatalogProduct) {
  return product.productCode || product.id;
}

function listRow(product: CatalogProduct, option?: CatalogProduct["options"][number]) {
  const name = option ? `${product.name} · ${option.name}` : product.name;
  const generalPrice = option?.generalPrice ?? product.generalPrice;
  const soldOut = option?.isSoldOut ?? product.isSoldOut;
  return [
    formatBaljuoraDate(product.createdAt),
    product.isVisible ? "노출중" : "미노출",
    soldOut ? "품절" : "판매중",
    productCode(product),
    option ? `OPTION:${option.id}` : null,
    name,
    null,
    null,
    null,
    null,
    null,
    "비과세",
    product.shippingType === "overseas" ? "해외" : "국내",
    // 매입원가 = 원가(2026-12-02 — 예전에는 수강생 단가를 넣어 '매입원가' 이름과 달랐음. 이 파일을 다시 올리면 매입원가·총 원가 → 원가로 읽음)
    option?.costPrice ?? product.costPrice,
    option?.costPrice ?? product.costPrice,
    generalPrice,
    null,
    product.shippingFee,
    product.shippingFee,
    product.courier,
    product.notes,
    null,
    null,
    null,
    null,
    null,
    null
  ];
}

function bulkRow(product: CatalogProduct, option?: CatalogProduct["options"][number]) {
  return [
    productCode(product),
    option ? `option:${option.id}` : `product:${product.id}`,
    option ? "옵션" : "상품",
    option ? `${product.name} · ${option.name}` : product.name,
    option?.costPrice ?? product.costPrice,
    option?.aPrice ?? product.aPrice,
    option?.generalPrice ?? product.generalPrice,
    null,
    product.isVisible ? "Y" : "N",
    (option?.isSoldOut ?? product.isSoldOut) ? "Y" : "N",
    "N",
    null,
    null,
    null,
    null,
    null,
    product.notes,
    product.shippingType === "overseas" ? "Y" : "N",
    null,
    null
  ];
}

export async function buildProductListWorkbook(selectedProductIds?: string[]) {
  const { products } = await getAdminCatalog();
  const selectedIds = selectedProductIds && selectedProductIds.length > 0
    ? new Set(selectedProductIds)
    : null;
  const exportProducts = selectedIds
    ? products.filter((product) => selectedIds.has(product.id))
    : products;
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("기본 양식");
  worksheet.addRow([...LIST_HEADERS]);
  for (const product of exportProducts) {
    worksheet.addRow(listRow(product));
    for (const option of product.options) worksheet.addRow(listRow(product, option));
  }
  styleWorksheet(worksheet, [29, 10, 10, 14, 19, 37, 12, 10, 10, 10, 16, 10, 10, 12, 19, 12, 12, 29, 29, 12, 30, 10, 10, 14, 14, 12, 12]);
  [14, 15, 16, 17, 22].forEach((index) => {
    worksheet.getColumn(index).numFmt = "#,##0";
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

// 발주오라 "대량상품등록_양식"(1행 제목, 2행 필수/선택, 3행부터 상품). 데이터센터에 있는 값만 채우고 나머지는 비워 둡니다.
// 과세여부는 상품 창에서 정한 값(없으면 카테고리 기준), 상품 정보 칸(migration 037)이 있으면 그 값도 채웁니다.
const BALJUORA_REGISTER_HEADERS = [
  "상품코드", "상품명", "매입처\n(사업자등록번호입력)", "매입원가", "매입배송정책\n(배송비코드입력)", "공급가",
  "매출배송정책\n(배송비코드입력)", "발주상품명", "발주단위", "과세여부", "해외배송여부", "단위", "단위명", "소비자가",
  "상품간략설명", "관리코드", "바코드", "택배사", "창고명", "출고지", "제조연월일", "소비기한", "재고관리상품등록",
  "가용재고 소진시 품절기능"
] as const;
const BALJUORA_REGISTER_REQUIRED = new Set([2, 3, 4, 5, 6, 7]);
const BALJUORA_REGISTER_WIDTHS = [22.6, 30, 19.3, 17, 25.1, 17, 25.1, 30, 29.4, 18.3, 24.4, 15.6, 18.3, 24.7, 18.9, 18.3, 18.3, 18.3, 45.7, 25.3, 24.3, 21.7, 28.4, 33];

// 발주오라 양식의 선택 목록(단위명·택배사)
const REGISTER_UNIT_NAMES = ["개", "kg", "박스", "포"];
const REGISTER_COURIERS = ["CJ대한통운", "롯데택배", "우체국택배", "한진택배", "홈픽택배"];

// 과세여부: 건강식품 카테고리는 과세, 농산·수산·축산 등 나머지는 비과세(면세 농수산물)로 적습니다.
export function baljuoraTaxType(categoryName: string | null | undefined) {
  return categoryName?.includes("건강식품") ? "과세" : "비과세";
}

export async function buildBaljuoraRegisterWorkbook(selectedProductIds: string[]) {
  const { products, categories } = await getAdminCatalog();
  const selectedIds = new Set(selectedProductIds);
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const exportProducts = products.filter((product) => selectedIds.has(product.id));
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("대량상품등록_양식");
  const font = { name: "Malgun gothic", size: 9, color: { argb: "FF000000" } };
  const border = Object.fromEntries(["top", "left", "bottom", "right"].map((side) => [side, { style: "thin", color: { argb: "FF000000" } }])) as Partial<ExcelJS.Borders>;
  worksheet.addRow([...BALJUORA_REGISTER_HEADERS]);
  worksheet.addRow(BALJUORA_REGISTER_HEADERS.map((_, index) => (BALJUORA_REGISTER_REQUIRED.has(index + 1) ? "필수" : "선택")));
  // 상품 정보 칸(product_extras, migration 037): 있으면 발주상품명·발주단위·과세여부·단위·간략설명·관리코드·바코드·출고지·제조연월일·소비기한도 채웁니다.
  const extrasMap = await loadProductExtrasMap(exportProducts.map((product) => product.id)).catch(() => null);
  for (const product of exportProducts) {
    const row: Array<string | number | null> = BALJUORA_REGISTER_HEADERS.map(() => null);
    const extras = extrasMap?.get(product.id);
    row[0] = product.productCode || null;
    row[1] = product.name;
    // 매입처·매입배송정책·매출배송정책은 발주오라에서 직접 고르도록 비워 둡니다.
    row[3] = product.costPrice;
    row[5] = product.generalPrice;
    row[7] = extras?.purchaseName ?? null;
    row[8] = extras?.purchaseQuantity ?? null;
    row[9] = extras && typeof extras.isTaxable === "boolean" ? (extras.isTaxable ? "과세" : "비과세") : baljuoraTaxType(product.categoryId ? categoryNames.get(product.categoryId) : null);
    // 단위·단위명: 발주오라 양식 목록(개·kg·박스·포)에 있는 배송 단위만
    const unitName = extras?.shippingUnitType ? shippingUnitLabel(extras.shippingUnitType) : "";
    if (extras?.shippingUnitValue && REGISTER_UNIT_NAMES.includes(unitName)) {
      row[11] = extras.shippingUnitValue;
      row[12] = unitName;
    }
    row[13] = product.salePriceMode === "fixed" && product.salePrice ? product.salePrice : null;
    row[14] = extras?.summary ?? null;
    row[15] = extras?.managementCode ?? null;
    row[16] = extras?.barcode ?? null;
    row[17] = product.courier && REGISTER_COURIERS.includes(product.courier.trim()) ? product.courier.trim() : null;
    row[19] = extras?.shippingLocation ?? null;
    row[20] = extras?.manufacturingDate ?? null;
    row[21] = extras?.expirationDate ?? null;
    worksheet.addRow(row);
  }
  worksheet.columns.forEach((column, index) => {
    column.width = BALJUORA_REGISTER_WIDTHS[index] ?? 15;
  });
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) row.height = 33;
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cell.border = border;
      cell.alignment = { horizontal: rowNumber > 2 && column === 2 ? "left" : "center", vertical: "middle", wrapText: rowNumber === 1 };
      if (rowNumber === 1) {
        cell.font = { ...font, bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFEFEF" } };
      } else if (rowNumber === 2) {
        const required = BALJUORA_REGISTER_REQUIRED.has(column);
        cell.font = { ...font, bold: true, color: { argb: required ? "FFFF0000" : "FF000000" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: required ? "FFFFFF00" : "FFF2F2F2" } };
      } else {
        cell.font = font;
      }
    });
  });
  [4, 6, 14].forEach((index) => {
    worksheet.getColumn(index).numFmt = "#,##0";
  });
  // 발주오라 양식과 같은 선택 목록(과세여부·단위명·택배사)
  const list = (values: string) => ({ type: "list" as const, allowBlank: true, showErrorMessage: true, formulae: [`"${values}"`] });
  const sheetValidations = (worksheet as unknown as { dataValidations: { add: (range: string, validation: ExcelJS.DataValidation) => void } }).dataValidations;
  // 상품 행 + 여유 1,000행까지만 걸어 둡니다(시트 끝까지 걸면 파일을 여는 쪽에서 느려집니다).
  const lastRow = worksheet.rowCount + 1000;
  sheetValidations.add(`J3:J${lastRow}`, list("과세,비과세"));
  sheetValidations.add(`M3:M${lastRow}`, list(REGISTER_UNIT_NAMES.join(",")));
  sheetValidations.add(`R3:R${lastRow}`, list(REGISTER_COURIERS.join(",")));
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

// selectedProductIds가 있으면 그 상품(과 옵션)만 담습니다 — 상품 리스트에서 체크한 상품 → 선택 막대 '엑셀로 가격 바꾸기'(2026-12-03).
// 상품 순서는 전체 양식과 같은 진열순서이고, 지운 상품·없는 id는 담지 않습니다.
export async function buildBulkProductWorkbook(selectedProductIds?: string[]) {
  const { products } = await getAdminCatalog();
  const selectedIds = selectedProductIds && selectedProductIds.length > 0 ? new Set(selectedProductIds) : null;
  const exportProducts = selectedIds ? products.filter((product) => selectedIds.has(product.id)) : products;
  if (selectedIds && exportProducts.length === 0) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "체크한 상품을 찾지 못했어요. 상품 리스트를 새로 고친 뒤 다시 체크해 주세요.", 404);
  }
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("기본 양식");
  worksheet.addRow([...BULK_HEADERS]);
  for (const product of exportProducts) {
    worksheet.addRow(bulkRow(product));
    for (const option of product.options) worksheet.addRow(bulkRow(product, option));
  }
  styleWorksheet(worksheet, [14, 24, 10, 42, 14, 13, 14, 12, 10, 10, 10, 14, 14, 14, 12, 12, 30, 10, 14, 12]);
  [5, 6, 7, 8].forEach((index) => {
    worksheet.getColumn(index).numFmt = "#,##0";
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

function cellText(cell: ExcelJS.Cell) {
  const value = cell.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("formula" in value) throw new Error("수식 셀은 업로드할 수 없습니다.");
    if ("text" in value) return String(value.text).trim();
    if ("result" in value) return String(value.result ?? "").trim();
  }
  return String(value).trim();
}

// 칸 이름 뒤 은/는(받침이 있으면 은): "원가는", "매입원가(수강생 단가)는", "부자재가는"
function topicParticle(label: string) {
  const last = label.replace(/[\s)\]]+$/, "").slice(-1);
  const offset = last ? last.charCodeAt(0) - 0xac00 : -1;
  if (offset < 0 || offset > 11171) return "은(는)";
  return offset % 28 === 0 ? "는" : "은";
}

function cellNumber(cell: ExcelJS.Cell, row: number, label: string, errors: BulkWorkbookPreview["errors"]) {
  const raw = cellText(cell).replace(/,/g, "");
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    errors.push({ row, message: `${label}${topicParticle(label)} 0 이상의 정수여야 합니다.` });
    return null;
  }
  return parsed;
}

function cellBoolean(cell: ExcelJS.Cell, row: number, label: string, errors: BulkWorkbookPreview["errors"]) {
  const raw = cellText(cell).toUpperCase();
  if (!raw) return null;
  if (["Y", "YES", "TRUE", "1", "노출", "판매중", "해외"].includes(raw)) return true;
  if (["N", "NO", "FALSE", "0", "미노출", "품절", "국내"].includes(raw)) return false;
  errors.push({ row, message: `${label}은 Y 또는 N으로 입력해 주세요.` });
  return null;
}

const normalizeHeader = (value: string) => value.replace(/\s+/g, "");

async function parseWorkbook(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  await workbook.xlsx.load(arrayBuffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new DatabaseError("DATABASE_QUERY_FAILED", "기본 양식 시트를 찾을 수 없습니다.", 400);
  if (worksheet.rowCount > 5001) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "한 번에 최대 5,000개 행까지 변경할 수 있습니다.", 400);
  }
  const headerRow = worksheet.getRow(1);
  const columns = new Map<string, number>();
  for (let column = 1; column <= Math.max(worksheet.columnCount, LIST_HEADERS.length); column += 1) {
    const header = normalizeHeader(cellText(headerRow.getCell(column)));
    if (header && !columns.has(header)) columns.set(header, column);
  }
  // 발주오라 상품리스트(= 데이터센터 "상품 리스트" 다운로드) 양식: 열 이름으로 찾으므로 순서가 달라도 됩니다.
  if (["상품코드", "상품명", "매입원가", "공급가", "품절여부"].every((header) => columns.has(header)) && columns.has("등록일")) {
    return { worksheet, format: "baljuora" as const, columns };
  }
  const headers = BULK_HEADERS.map((_, index) => cellText(headerRow.getCell(index + 1)));
  if (headers.every((header, index) => header === LEGACY_BULK_HEADERS[index])) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", LEGACY_BULK_TEMPLATE_MESSAGE, 400);
  }
  const isBulkLayout = isBulkHeaderRow(headers);
  // 단가관리(danga-admin)·발주오라 "상품 엑셀 일괄변경" 다운로드 양식: 상품 행 + 매출처/그룹 행(그룹 공급가 = A급 단가)
  if (!isBulkLayout && ["상품코드", "구분", "상품명", "매입원가", "공급가"].every((header) => columns.has(header))) {
    return { worksheet, format: "danga" as const, columns };
  }
  // 공급사 단가표 다운로드 양식: 상품명 + 기존/변경 원가·(A급단가)·공급가. "구분" 열이 없어 단가관리 일괄변경 양식과 구분됩니다.
  const hasContractSupply = ["기존공급가", "변경공급가", "기준공급가"].some((header) => columns.has(header));
  if (!isBulkLayout && columns.has("상품명") && hasContractSupply && !columns.has("구분")) {
    return { worksheet, format: "contract" as const, columns };
  }
  if (!isBulkLayout) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 상품리스트 엑셀 또는 데이터센터 일괄변경 양식을 올려 주세요.", 400);
  }
  return { worksheet, format: "bulk" as const, columns };
}

export function asProductInput(product: ProductDraft): ProductInput {
  return {
    productCode: product.productCode,
    name: product.name,
    imageUrl: product.imageUrl,
    origin: product.origin,
    supplierName: product.supplierName,
    costPrice: product.costPrice,
    aPrice: product.aPrice,
    generalPrice: product.generalPrice,
    salePrice: product.salePrice,
    salePriceMode: product.salePriceMode,
    saleStartMonth: product.saleStartMonth,
    saleEndMonth: product.saleEndMonth,
    isAlwaysOnSale: product.isAlwaysOnSale,
    shippingFee: product.shippingFee,
    releaseInfo: product.releaseInfo,
    notes: product.notes,
    optionsInfo: product.optionsInfo,
    packaging: product.packaging,
    courier: product.courier,
    shippingPolicyId: product.shippingPolicyId,
    shippingType: product.shippingType,
    categoryId: product.categoryId,
    isVisible: product.isVisible,
    isSoldOut: product.isSoldOut,
    isSeasonEnded: product.isSeasonEnded ?? false,
    options: product.options.map((option) => ({
      id: option.id,
      name: option.name,
      costPrice: option.costPrice,
      aPrice: option.aPrice,
      generalPrice: option.generalPrice,
      salePrice: option.salePrice,
      salePriceMode: option.salePriceMode,
      isSoldOut: option.isSoldOut,
      sortOrder: option.sortOrder
    }))
  };
}

async function buildPreview(bytes: Uint8Array, priceFields: PriceField[] = ALL_PRICE_FIELDS, contract: ContractOptions = DEFAULT_CONTRACT_OPTIONS) {
  const parsed = await parseWorkbook(bytes);
  if (parsed.format === "baljuora") return buildBaljuoraPreview(parsed.worksheet, parsed.columns);
  if (parsed.format === "danga") return buildDangaPreview(parsed.worksheet, parsed.columns, priceFields);
  if (parsed.format === "contract") return buildContractPreview(parsed.worksheet, parsed.columns, priceFields, contract);
  const { worksheet } = parsed;
  const data = await getAdminCatalog();
  const drafts = new Map<string, ProductDraft>(
    data.products.map((product) => [product.id, { ...product, options: product.options.map((option) => ({ ...option })) }])
  );
  const productByCode = new Map(data.products.map((product) => [productCode(product), product]));
  const optionToProduct = new Map<string, CatalogProduct>();
  data.products.forEach((product) => product.options.forEach((option) => optionToProduct.set(option.id, product)));
  const changes: BulkWorkbookChange[] = [];
  const errors: BulkWorkbookPreview["errors"] = [];
  const affected = new Set<string>();
  const seenTargets = new Set<string>();
  let matchedRows = 0;

  const recordChange = (
    row: number,
    product: ProductDraft,
    optionName: string | null,
    field: BulkWorkbookChange["field"],
    before: BulkWorkbookChange["before"],
    after: BulkWorkbookChange["after"]
  ) => {
    if (before === after) return;
    changes.push({ row, productName: product.name, optionName, field, before, after });
    affected.add(product.id);
  };

  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    let hasValue = false;
    for (let column = 1; column <= BULK_HEADERS.length; column += 1) {
      if (cellText(row.getCell(column))) {
        hasValue = true;
        break;
      }
    }
    if (!hasValue) continue;
    const code = cellText(row.getCell(1));
    const identifier = cellText(row.getCell(2));
    const kind = cellText(row.getCell(3));
    const targetKey = identifier || `${kind}:${code}`;
    if (seenTargets.has(targetKey)) {
      errors.push({ row: rowNumber, message: "같은 상품 또는 옵션이 파일에 중복되어 있습니다." });
      continue;
    }
    seenTargets.add(targetKey);

    let baseProduct: CatalogProduct | undefined;
    let optionId: string | null = null;
    if (identifier.startsWith("product:")) baseProduct = data.products.find((product) => product.id === identifier.slice(8));
    else if (identifier.startsWith("option:")) {
      optionId = identifier.slice(7);
      baseProduct = optionToProduct.get(optionId);
    } else if (kind === "상품" && code) baseProduct = productByCode.get(code);

    if (!baseProduct) {
      errors.push({ row: rowNumber, message: "식별ID 또는 상품코드와 일치하는 상품을 찾을 수 없습니다." });
      continue;
    }
    const product = drafts.get(baseProduct.id);
    if (!product) continue;
    matchedRows += 1;

    if (optionId) {
      const option = product.options.find((item) => item.id === optionId);
      if (!option) {
        errors.push({ row: rowNumber, message: "옵션 식별ID가 현재 상품과 일치하지 않습니다." });
        continue;
      }
      const costPrice = cellNumber(row.getCell(5), rowNumber, "원가", errors);
      const aPrice = cellNumber(row.getCell(6), rowNumber, "수강생 단가", errors);
      const generalPrice = cellNumber(row.getCell(7), rowNumber, "일반공급가", errors);
      const soldOut = cellBoolean(row.getCell(10), rowNumber, "품절여부", errors);
      if (costPrice !== null) {
        recordChange(rowNumber, product, option.name, "원가", option.costPrice, costPrice);
        option.costPrice = costPrice;
      }
      if (aPrice !== null) {
        recordChange(rowNumber, product, option.name, "수강생 단가", option.aPrice, aPrice);
        option.aPrice = aPrice;
      }
      if (generalPrice !== null) {
        recordChange(rowNumber, product, option.name, "일반공급가", option.generalPrice, generalPrice);
        option.generalPrice = generalPrice;
      }
      if (soldOut !== null) {
        recordChange(rowNumber, product, option.name, "품절여부", option.isSoldOut, soldOut);
        option.isSoldOut = soldOut;
      }
      continue;
    }

    const name = cellText(row.getCell(4));
    const costPrice = cellNumber(row.getCell(5), rowNumber, "원가", errors);
    const aPrice = cellNumber(row.getCell(6), rowNumber, "수강생 단가", errors);
    const generalPrice = cellNumber(row.getCell(7), rowNumber, "일반공급가", errors);
    const visible = cellBoolean(row.getCell(9), rowNumber, "노출여부", errors);
    const soldOut = cellBoolean(row.getCell(10), rowNumber, "품절여부", errors);
    const notes = cellText(row.getCell(17));
    const overseas = cellBoolean(row.getCell(18), rowNumber, "해외배송", errors);

    if (name) {
      recordChange(rowNumber, product, null, "상품명", product.name, name);
      product.name = name;
    }
    if (costPrice !== null) {
      recordChange(rowNumber, product, null, "원가", product.costPrice, costPrice);
      product.costPrice = costPrice;
    }
    if (aPrice !== null) {
      recordChange(rowNumber, product, null, "수강생 단가", product.aPrice, aPrice);
      product.aPrice = aPrice;
    }
    if (generalPrice !== null) {
      recordChange(rowNumber, product, null, "일반공급가", product.generalPrice, generalPrice);
      product.generalPrice = generalPrice;
    }
    if (visible !== null) {
      recordChange(rowNumber, product, null, "노출여부", product.isVisible, visible);
      product.isVisible = visible;
    }
    if (soldOut !== null) {
      recordChange(rowNumber, product, null, "품절여부", product.isSoldOut, soldOut);
      product.isSoldOut = soldOut;
    }
    if (notes) {
      recordChange(rowNumber, product, null, "상품 간략설명", product.notes, notes);
      product.notes = notes;
    }
    if (overseas !== null) {
      const shippingType = overseas ? "overseas" : "domestic";
      if (product.shippingType !== shippingType) {
        const replacementCategory = data.categories.find((category) => category.shippingType === shippingType);
        if (!replacementCategory) errors.push({ row: rowNumber, message: "변경할 배송유형에 사용할 수 있는 카테고리가 없습니다." });
        else {
          recordChange(rowNumber, product, null, "해외배송", product.shippingType, shippingType);
          product.shippingType = shippingType;
          product.categoryId = replacementCategory.id;
        }
      }
    }
  }

  const preview: BulkWorkbookPreview = {
    totalRows: Math.max(0, worksheet.rowCount - 1),
    matchedRows,
    affectedProducts: affected.size,
    changes,
    errors,
    warnings: [
      "원가(매입원가) 칸은 원가, 수강생 단가 칸은 수강생 단가, 기본가(일반공급가) 칸은 일반공급가(상품 리스트의 기본가)로 한 번에 반영됩니다. 값을 지운 칸은 바꾸지 않습니다.",
      "소비자가·과세여부·관리코드·바코드·출고지·제조연월일·소비기한·발주상품명·발주단위 칸은 이 양식으로 바꾸지 않습니다.",
      "바뀐 가격은 가격변동 이력에 남고, 발주오라에는 '상품 동기화'(또는 발주오라 동기화 화면)로 보내요."
    ]
  };
  return { preview, drafts, affected, newProducts: [] as NewProductDraft[] };
}

type NewProductDraft = { row: number; input: Omit<ProductInput, "categoryId"> };
// 삭제된 상품을 엑셀 값으로 다시 살리는 작업(상품코드는 삭제 전 코드 그대로)
type RestoreDraft = { row: number; id: string; name: string; costPrice: number; aPrice: number; generalPrice: number };

function statusValue(raw: string, truthy: string[], falsy: string[]) {
  const value = raw.replace(/\s+/g, "");
  if (!value) return null;
  if (truthy.includes(value)) return true;
  if (falsy.includes(value)) return false;
  return undefined;
}

// 발주오라 상품리스트 양식: 상품코드로 기존 상품을 찾아 바뀐 값만 반영하고, 없는 코드는 신규 상품으로 등록합니다.
// 제철(판매 월·연중판매)·노출순서·카테고리·이미지 등 데이터센터 전용 값은 건드리지 않습니다.
async function buildBaljuoraPreview(worksheet: ExcelJS.Worksheet, columns: Map<string, number>) {
  const data = await getAdminCatalog();
  const drafts = new Map<string, ProductDraft>(
    data.products.map((product) => [product.id, { ...product, options: product.options.map((option) => ({ ...option })) }])
  );
  const productByCode = new Map(data.products.filter((product) => product.productCode).map((product) => [product.productCode!.trim(), product]));
  const optionToProduct = new Map<string, CatalogProduct>();
  data.products.forEach((product) => product.options.forEach((option) => optionToProduct.set(option.id, product)));
  const changes: BulkWorkbookChange[] = [];
  const errors: BulkWorkbookPreview["errors"] = [];
  const rowNotices: string[] = [];
  const affected = new Set<string>();
  const seenCodes = new Set<string>();
  const newProducts: NewProductDraft[] = [];
  let matchedRows = 0;
  let totalRows = 0;

  const text = (row: ExcelJS.Row, header: string) => {
    const column = columns.get(header);
    return column ? cellText(row.getCell(column)) : "";
  };
  const number = (row: ExcelJS.Row, rowNumber: number, header: string, label = header) => {
    const column = columns.get(header);
    return column ? cellNumber(row.getCell(column), rowNumber, label, errors) : null;
  };
  const status = (row: ExcelJS.Row, rowNumber: number, header: string, truthy: string[], falsy: string[]) => {
    const value = statusValue(text(row, header), truthy, falsy);
    if (value === undefined) {
      errors.push({ row: rowNumber, message: `${header} 값은 ${[...truthy, ...falsy].join("/")} 중 하나여야 합니다.` });
      return null;
    }
    return value;
  };
  const record = (row: number, name: string, optionName: string | null, field: BulkWorkbookChange["field"], before: BulkWorkbookChange["before"], after: BulkWorkbookChange["after"], productId?: string) => {
    if (before === after) return;
    changes.push({ row, productName: name, optionName, field, before, after });
    if (productId) affected.add(productId);
  };

  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const code = text(row, "상품코드");
    const name = text(row, "상품명");
    if (!code && !name) continue;
    totalRows += 1;
    if (!code) {
      errors.push({ row: rowNumber, message: "상품코드가 비어 있습니다." });
      continue;
    }
    const manageCode = text(row, "관리코드");
    const optionId = manageCode.startsWith("OPTION:") ? manageCode.slice(7) : null;
    const seenKey = optionId ? `option:${optionId}` : `code:${code}`;
    if (seenCodes.has(seenKey)) {
      errors.push({ row: rowNumber, message: "같은 상품코드가 파일에 중복되어 있습니다." });
      continue;
    }
    seenCodes.add(seenKey);

    const visible = status(row, rowNumber, "노출여부", ["노출중", "노출"], ["미노출", "숨김"]);
    const soldOut = status(row, rowNumber, "품절여부", ["품절"], ["판매중"]);
    const overseas = status(row, rowNumber, "해외배송", ["해외"], ["국내"]);
    // 기존 발주오라 데이터와 같은 규칙: 매입원가(총 원가 우선) → 원가(비공개), 공급가 → 수강생 단가·일반공급가(공개)
    const purchasePrice = number(row, rowNumber, "매입원가");
    const totalCost = number(row, rowNumber, "총원가(부자재비용포함)", "총 원가");
    const costPrice = totalCost ?? purchasePrice;
    const generalPrice = number(row, rowNumber, "공급가");
    const aPrice = generalPrice;
    const supplierName = text(row, "매입처");
    const courier = text(row, "택배사");
    const notes = text(row, "상품간략설명");
    if (purchasePrice !== null && generalPrice !== null && generalPrice < purchasePrice) {
      rowNotices.push(`${rowNumber}행 ${name || code}: 공급가(${generalPrice.toLocaleString("ko-KR")})가 매입원가(${purchasePrice.toLocaleString("ko-KR")})보다 낮습니다. 발주오라 값이 맞는지 확인해 주세요.`);
    }

    if (optionId) {
      // 데이터센터에서 내려받은 상품 리스트를 다시 올린 경우의 옵션 행
      const baseProduct = optionToProduct.get(optionId);
      const product = baseProduct ? drafts.get(baseProduct.id) : undefined;
      const option = product?.options.find((item) => item.id === optionId);
      if (!product || !option) {
        errors.push({ row: rowNumber, message: "관리코드의 옵션을 찾을 수 없습니다." });
        continue;
      }
      matchedRows += 1;
      // 수강생 단가는 관리자가 따로 정한 값(일반공급가와 다름)이면 유지하고, 같이 움직이던 값이면 공급가를 따라갑니다.
      if (aPrice !== null && (option.aPrice === option.generalPrice || !option.aPrice)) { record(rowNumber, product.name, option.name, "수강생 단가", option.aPrice, aPrice, product.id); option.aPrice = aPrice; }
      if (costPrice !== null) { record(rowNumber, product.name, option.name, "원가", option.costPrice, costPrice, product.id); option.costPrice = costPrice; }
      if (generalPrice !== null) { record(rowNumber, product.name, option.name, "일반공급가", option.generalPrice, generalPrice, product.id); option.generalPrice = generalPrice; }
      if (soldOut !== null) { record(rowNumber, product.name, option.name, "품절여부", option.isSoldOut, soldOut, product.id); option.isSoldOut = soldOut; }
      continue;
    }

    const baseProduct = productByCode.get(code);
    if (!baseProduct) {
      if (!name) {
        errors.push({ row: rowNumber, message: "신규 상품은 상품명이 필요합니다." });
        continue;
      }
      if (generalPrice === null) {
        errors.push({ row: rowNumber, message: "신규 상품은 공급가가 필요합니다." });
        continue;
      }
      newProducts.push({
        row: rowNumber,
        input: {
          productCode: code,
          name,
          supplierName: supplierName || null,
          costPrice: costPrice ?? 0,
          aPrice: generalPrice,
          generalPrice,
          shippingFee: text(row, "매출배송정책") || "무료",
          notes: notes || null,
          courier: courier || null,
          shippingType: overseas ? "overseas" : "domestic",
          isVisible: visible ?? true,
          isSoldOut: soldOut ?? false
        }
      });
      record(rowNumber, name, null, "신규 등록", null, `공급가 ${generalPrice.toLocaleString("ko-KR")}원`);
      continue;
    }

    const product = drafts.get(baseProduct.id);
    if (!product) continue;
    matchedRows += 1;
    const id = product.id;
    if (name) { record(rowNumber, product.name, null, "상품명", product.name, name, id); product.name = name; }
    if (aPrice !== null && (product.aPrice === product.generalPrice || !product.aPrice)) { record(rowNumber, product.name, null, "수강생 단가", product.aPrice, aPrice, id); product.aPrice = aPrice; }
    if (costPrice !== null) { record(rowNumber, product.name, null, "원가", product.costPrice, costPrice, id); product.costPrice = costPrice; }
    if (generalPrice !== null) { record(rowNumber, product.name, null, "일반공급가", product.generalPrice, generalPrice, id); product.generalPrice = generalPrice; }
    if (visible !== null) { record(rowNumber, product.name, null, "노출여부", product.isVisible, visible, id); product.isVisible = visible; }
    if (soldOut !== null) { record(rowNumber, product.name, null, "품절여부", product.isSoldOut, soldOut, id); product.isSoldOut = soldOut; }
    if (supplierName) { record(rowNumber, product.name, null, "매입처", product.supplierName ?? null, supplierName, id); product.supplierName = supplierName; }
    if (courier && !product.shippingPolicyId) { record(rowNumber, product.name, null, "택배사", product.courier ?? null, courier, id); product.courier = courier; }
    if (notes) { record(rowNumber, product.name, null, "상품 간략설명", product.notes ?? null, notes, id); product.notes = notes; }
    if (overseas !== null) {
      const shippingType = overseas ? "overseas" : "domestic";
      if (product.shippingType !== shippingType) {
        const replacementCategory = data.categories.find((category) => category.shippingType === shippingType);
        if (!replacementCategory) errors.push({ row: rowNumber, message: "변경할 배송유형에 사용할 수 있는 카테고리가 없습니다." });
        else {
          record(rowNumber, product.name, null, "해외배송", product.shippingType, shippingType, id);
          product.shippingType = shippingType;
          product.categoryId = replacementCategory.id;
          product.shippingPolicyId = null;
        }
      }
    }
  }

  const fileCodes = new Set([...seenCodes].filter((key) => key.startsWith("code:")).map((key) => key.slice(5)));
  const missingCount = data.products.filter((product) => product.productCode && !fileCodes.has(product.productCode.trim())).length;
  const preview: BulkWorkbookPreview = {
    totalRows,
    matchedRows,
    affectedProducts: affected.size + newProducts.length,
    changes,
    errors,
    format: "baljuora",
    newProducts: newProducts.length,
    warnings: [
      "발주오라 상품리스트 양식으로 읽었습니다. 매입원가(총 원가) → 원가(비공개), 공급가 → 수강생 단가·일반공급가로 반영되고 가격 변경은 가격변동 이력에 기록됩니다.",
      ...(newProducts.length > 0 ? [`신규 상품 ${newProducts.length}개는 이름이 같은 상품이나 같은 공급사 상품이 있는 카테고리(없으면 그 배송유형의 첫 카테고리)로 등록됩니다. 등록 후 카테고리·이미지·제철 월을 확인해 주세요.`] : []),
      ...(missingCount > 0 ? [`파일에 없는 기존 상품 ${missingCount.toLocaleString("ko-KR")}개는 변경하지 않습니다(삭제·품절 처리 없음).`] : []),
      "제철(판매 월·연중판매), 노출순서, 카테고리, 이미지는 데이터센터 값이 유지됩니다.",
      ...rowNotices.slice(0, 20),
      ...(rowNotices.length > 20 ? [`그 외 공급가 확인 필요 ${rowNotices.length - 20}건`] : [])
    ]
  };
  return { preview, drafts, affected, newProducts };
}

// 단가관리(danga-admin) 엑셀: 상품코드로 기존 상품을 찾아 고른 가격 항목만 바꿉니다. 신규 등록·다른 값 변경은 하지 않습니다.
// - 구분 "상품" 행: 매입원가 → 원가(비공개), 공급가 → 일반공급가
// - 구분 "매출처/그룹" 행 중 상품명에 "황금농부"가 들어간 그룹: 공급가 → A급 단가
async function buildDangaPreview(worksheet: ExcelJS.Worksheet, columns: Map<string, number>, priceFields: PriceField[]) {
  const data = await getAdminCatalog();
  const drafts = new Map<string, ProductDraft>(
    data.products.map((product) => [product.id, { ...product, options: product.options.map((option) => ({ ...option })) }])
  );
  const productByCode = new Map(data.products.filter((product) => product.productCode).map((product) => [product.productCode!.trim(), product]));
  const fields = new Set(priceFields);
  const changes: BulkWorkbookChange[] = [];
  const errors: BulkWorkbookPreview["errors"] = [];
  const notices: string[] = [];
  const affected = new Set<string>();
  const seen = new Set<string>();
  const missingCodes = new Set<string>();
  const matchedCodes = new Set<string>();
  let otherGroupRows = 0;
  let totalRows = 0;

  const text = (row: ExcelJS.Row, header: string) => {
    const column = columns.get(header);
    return column ? cellText(row.getCell(column)) : "";
  };
  const number = (row: ExcelJS.Row, rowNumber: number, header: string) => {
    const column = columns.get(header);
    return column ? cellNumber(row.getCell(column), rowNumber, header, errors) : null;
  };
  const record = (row: number, product: ProductDraft, field: BulkWorkbookChange["field"], before: number, after: number) => {
    if (before === after) return;
    changes.push({ row, productName: product.name, optionName: null, field, before, after });
    affected.add(product.id);
  };

  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const code = text(row, "상품코드");
    const kind = text(row, "구분");
    const name = text(row, "상품명");
    if (!code && !name) continue;
    totalRows += 1;
    if (!code) {
      errors.push({ row: rowNumber, message: "상품코드가 비어 있습니다." });
      continue;
    }
    const isGroup = kind.startsWith("매출처") || kind.includes("그룹");
    if (isGroup && !name.includes(A_PRICE_GROUP_KEYWORD)) {
      otherGroupRows += 1;
      continue;
    }
    const seenKey = `${isGroup ? "group" : "product"}:${code}`;
    if (seen.has(seenKey)) {
      errors.push({ row: rowNumber, message: `같은 상품코드(${code})의 ${isGroup ? "그룹" : "상품"} 행이 파일에 중복되어 있습니다.` });
      continue;
    }
    seen.add(seenKey);
    const baseProduct = productByCode.get(code);
    if (!baseProduct) {
      missingCodes.add(code);
      continue;
    }
    const product = drafts.get(baseProduct.id)!;
    matchedCodes.add(code);
    const supplyPrice = number(row, rowNumber, "공급가");
    if (isGroup) {
      if (fields.has("a") && supplyPrice !== null) {
        record(rowNumber, product, "수강생 단가", product.aPrice, supplyPrice);
        product.aPrice = supplyPrice;
      }
      continue;
    }
    const costPrice = number(row, rowNumber, "매입원가");
    if (fields.has("cost") && costPrice !== null) {
      record(rowNumber, product, "원가", product.costPrice, costPrice);
      product.costPrice = costPrice;
    }
    if (fields.has("general") && supplyPrice !== null) {
      record(rowNumber, product, "일반공급가", product.generalPrice, supplyPrice);
      product.generalPrice = supplyPrice;
    }
    if (costPrice !== null && supplyPrice !== null && supplyPrice < costPrice) {
      notices.push(`${rowNumber}행 ${name || code}: 공급가(${supplyPrice.toLocaleString("ko-KR")})가 매입원가(${costPrice.toLocaleString("ko-KR")})보다 낮습니다.`);
    }
  }

  const fieldLabels = { cost: "매입원가 → 원가(비공개)", a: "황금농부 수강생 그룹 공급가 → 수강생 단가", general: "공급가 → 일반공급가" } as const;
  const preview: BulkWorkbookPreview = {
    totalRows,
    matchedRows: matchedCodes.size,
    affectedProducts: affected.size,
    changes,
    errors,
    format: "danga",
    priceFields: ALL_PRICE_FIELDS.filter((field) => fields.has(field)),
    warnings: [
      `단가관리 엑셀 양식으로 읽었습니다. 반영 항목: ${ALL_PRICE_FIELDS.filter((field) => fields.has(field)).map((field) => fieldLabels[field]).join(", ") || "없음"}. 가격 변경은 가격변동 이력에 기록됩니다.`,
      "상품코드가 같은 기존 상품만 바뀝니다. 상품명·품절·노출·카테고리 등 다른 값과 신규 등록은 하지 않습니다. 빈 칸은 그대로 둡니다.",
      ...(missingCodes.size > 0 ? [`데이터센터에 없는 상품코드 ${missingCodes.size.toLocaleString("ko-KR")}개는 건너뜁니다: ${[...missingCodes].slice(0, 10).join(", ")}${missingCodes.size > 10 ? " 외" : ""}`] : []),
      ...(otherGroupRows > 0 ? [`'${A_PRICE_GROUP_KEYWORD}' 외 다른 그룹 행 ${otherGroupRows}개는 반영하지 않습니다.`] : []),
      ...notices.slice(0, 20),
      ...(notices.length > 20 ? [`그 외 공급가 확인 필요 ${notices.length - 20}건`] : [])
    ]
  };
  return { preview, drafts, affected, newProducts: [] as NewProductDraft[] };
}

const normalizeProductName = (value: string) => value.replace(/\s+/g, " ").trim();

// 공급사 단가표(계약) 엑셀: 기존 상품의 원가·A급 단가·일반공급가만 바꿉니다. 신규 등록·다른 값 변경은 하지 않습니다.
// - 원가 = A급단가 칸에 값이 있으면 A급단가, 없으면 공급가 (각각 "변경" 값이 있으면 변경 값, 없으면 기존 값)
// - A급 단가·일반공급가 = 원가 ÷ (1 − 마진)을 100원 단위(저가는 50원 단위)로 올림 (기본 마진 10%·20%)
// - 상품코드 열이 있으면 상품코드로, 없으면 상품명(띄어쓰기 차이 무시)으로 찾습니다.
// - 찾지 못한 상품은 "신규 등록"을 켠 경우 미분류·숨김 상태로 새로 등록합니다.
async function buildContractPreview(worksheet: ExcelJS.Worksheet, columns: Map<string, number>, priceFields: PriceField[], contract: ContractOptions) {
  const data = await getAdminCatalog();
  const drafts = new Map<string, ProductDraft>(
    data.products.map((product) => [product.id, { ...product, options: product.options.map((option) => ({ ...option })) }])
  );
  const productByCode = new Map(data.products.filter((product) => product.productCode).map((product) => [product.productCode!.trim(), product]));
  const productsByName = new Map<string, CatalogProduct[]>();
  for (const product of data.products) {
    const key = normalizeProductName(product.name);
    productsByName.set(key, [...(productsByName.get(key) ?? []), product]);
  }
  const deletedRows = await getDeletedProductsForRestore();
  const deletedByCode = new Map(deletedRows.filter((row) => row.productCode).map((row) => [row.productCode!.trim(), row]));
  const deletedByName = new Map<string, typeof deletedRows>();
  for (const row of deletedRows) {
    const key = normalizeProductName(row.name);
    deletedByName.set(key, [...(deletedByName.get(key) ?? []), row]);
  }
  const fields = new Set(priceFields);
  const changes: BulkWorkbookChange[] = [];
  const errors: BulkWorkbookPreview["errors"] = [];
  const affected = new Set<string>();
  const seen = new Set<string>();
  const missing: string[] = [];
  const newProducts: NewProductDraft[] = [];
  const restores: RestoreDraft[] = [];
  const needsCode: Array<{ row: number; name: string }> = [];
  const claimedCodes = new Set<string>();
  const noCode: string[] = [];
  const ambiguous: string[] = [];
  const noPrice: string[] = [];
  let matchedRows = 0;
  let totalRows = 0;
  let aPriceBased = 0;

  const text = (row: ExcelJS.Row, ...headers: string[]) => {
    for (const header of headers) {
      const column = columns.get(header);
      if (column) return cellText(row.getCell(column));
    }
    return "";
  };
  // "변경" 값이 있으면 변경 값, 없으면 "기존"(화면에 따라 "기준") 값을 씁니다. 0 이하는 값이 없는 것으로 봅니다.
  const latest = (row: ExcelJS.Row, rowNumber: number, label: string) => {
    for (const header of [`변경${label}`, `기존${label}`, `기준${label}`]) {
      const column = columns.get(header);
      if (!column) continue;
      const value = cellNumber(row.getCell(column), rowNumber, header, errors);
      if (value !== null && value > 0) return value;
    }
    return null;
  };
  const record = (row: number, product: ProductDraft, field: BulkWorkbookChange["field"], before: number, after: number) => {
    if (before === after) return;
    changes.push({ row, productName: product.name, optionName: null, field, before, after });
    affected.add(product.id);
  };

  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const code = text(row, "상품코드");
    const name = normalizeProductName(text(row, "상품명"));
    if (!code && !name) continue;
    totalRows += 1;
    const seenKey = code ? `code:${code}` : `name:${name}`;
    if (seen.has(seenKey)) {
      errors.push({ row: rowNumber, message: `같은 ${code ? `상품코드(${code})` : `상품명(${name})`}이 파일에 중복되어 있습니다.` });
      continue;
    }
    seen.add(seenKey);

    let baseProduct: CatalogProduct | undefined;
    if (code) {
      baseProduct = productByCode.get(code);
    } else {
      const candidates = productsByName.get(name) ?? [];
      if (candidates.length > 1) {
        ambiguous.push(`${rowNumber}행 ${name} (${candidates.length}개)`);
        continue;
      }
      baseProduct = candidates[0];
    }
    const aGradePrice = latest(row, rowNumber, "A급단가");
    const supplyPrice = latest(row, rowNumber, "공급가");
    const cost = aGradePrice ?? supplyPrice;
    if (cost === null) {
      noPrice.push(`${rowNumber}행 ${baseProduct?.name ?? (name || code)}`);
      continue;
    }
    if (aGradePrice !== null) aPriceBased += 1;
    const nextA = priceWithMargin(cost, contract.aMargin);
    const nextGeneral = priceWithMargin(cost, contract.generalMargin);

    if (!baseProduct) {
      if (!contract.createMissing || !name) {
        missing.push(code || name);
        continue;
      }
      const marginLabel = (price: number) => `${(Math.round(((price - cost) / price) * 1000) / 10).toFixed(1)}%`;
      const priceText = `원가 ${cost.toLocaleString("ko-KR")} · 수강생 ${nextA.toLocaleString("ko-KR")}(${marginLabel(nextA)}) · 일반 ${nextGeneral.toLocaleString("ko-KR")}(${marginLabel(nextGeneral)})`;
      // 상품코드: 엑셀 상품코드 열 → 미리보기에서 입력한 코드 순서로 씁니다.
      const typedCode = contract.newCodes?.[String(rowNumber)]?.trim() ?? "";
      const effectiveCode = code || typedCode;
      if (typedCode && !/^[A-Za-z0-9_-]{1,80}$/.test(typedCode)) {
        errors.push({ row: rowNumber, message: `상품코드 ${typedCode}는 영문·숫자·-·_만 쓸 수 있습니다.` });
        continue;
      }
      // 삭제된 상품과 같은 코드(코드가 없으면 같은 이름 1개)면 새로 만들지 않고 그 상품을 다시 살립니다(삭제 전 상품코드 유지).
      const sameNameDeleted = deletedByName.get(name) ?? [];
      const deleted = effectiveCode ? deletedByCode.get(effectiveCode) : sameNameDeleted.length === 1 ? sameNameDeleted[0] : undefined;
      if (deleted) {
        if (claimedCodes.has(deleted.id)) {
          errors.push({ row: rowNumber, message: `같은 삭제 상품(${deleted.name})을 여러 행이 복원하려고 합니다.` });
          continue;
        }
        claimedCodes.add(deleted.id);
        restores.push({ row: rowNumber, id: deleted.id, name, costPrice: cost, aPrice: nextA, generalPrice: nextGeneral });
        changes.push({ row: rowNumber, productName: name, optionName: null, field: "복원", before: `삭제됨${deleted.productCode ? ` (${deleted.productCode})` : ""}`, after: priceText });
        continue;
      }
      // 신규 등록은 상품코드가 있어야 합니다(발주오라·단가관리와 같은 코드로 1:1 매칭). 없으면 미리보기에서 입력받습니다.
      if (!effectiveCode) {
        needsCode.push({ row: rowNumber, name });
        noCode.push(`${rowNumber}행 ${name}`);
        continue;
      }
      const liveOwner = productByCode.get(effectiveCode);
      if (liveOwner || claimedCodes.has(`code:${effectiveCode}`)) {
        errors.push({ row: rowNumber, message: `상품코드 ${effectiveCode}는 이미 ${liveOwner ? `'${liveOwner.name}' 상품에서` : "다른 행에서"} 쓰고 있습니다.` });
        continue;
      }
      claimedCodes.add(`code:${effectiveCode}`);
      // 신규 상품: 가격 세 가지를 모두 넣고, 카테고리·이미지·배송을 채운 뒤 노출할 수 있게 숨김으로 등록합니다.
      newProducts.push({
        row: rowNumber,
        input: { productCode: effectiveCode, name, costPrice: cost, aPrice: nextA, generalPrice: nextGeneral, shippingType: "domestic", isVisible: false, isSoldOut: false }
      });
      changes.push({ row: rowNumber, productName: name, optionName: null, field: "신규 등록", before: effectiveCode, after: priceText });
      continue;
    }
    matchedRows += 1;
    const product = drafts.get(baseProduct.id)!;
    if (fields.has("cost")) {
      record(rowNumber, product, "원가", product.costPrice, cost);
      product.costPrice = cost;
    }
    if (fields.has("a")) {
      record(rowNumber, product, "수강생 단가", product.aPrice, nextA);
      product.aPrice = nextA;
    }
    if (fields.has("general")) {
      record(rowNumber, product, "일반공급가", product.generalPrice, nextGeneral);
      product.generalPrice = nextGeneral;
    }
  }

  const fieldLabels = {
    cost: "원가(공급사 공급가, A급단가가 있으면 A급단가)",
    a: `수강생 단가(원가 기준 판매가 마진 ${contract.aMargin}%)`,
    general: `일반공급가(원가 기준 판매가 마진 ${contract.generalMargin}%)`
  } as const;
  const example = 5250;
  const list = (items: string[]) => `${items.slice(0, 10).join(", ")}${items.length > 10 ? ` 외 ${items.length - 10}개` : ""}`;
  const preview: BulkWorkbookPreview = {
    totalRows,
    matchedRows,
    affectedProducts: affected.size,
    changes,
    errors,
    format: "contract",
    newProducts: newProducts.length,
    restoredProducts: restores.length,
    needsCode,
    contract,
    priceFields: ALL_PRICE_FIELDS.filter((field) => fields.has(field)),
    warnings: [
      `공급사 단가표(계약 마진) 양식으로 읽었습니다. 반영 항목: ${ALL_PRICE_FIELDS.filter((field) => fields.has(field)).map((field) => fieldLabels[field]).join(", ") || "없음"}. 가격 변경은 가격변동 이력에 기록됩니다.`,
      `계산: 수강생 단가 = 원가 ÷ (1 − ${contract.aMargin}%), 일반공급가 = 원가 ÷ (1 − ${contract.generalMargin}%)를 끝자리 00원으로 올립니다(100원 단위로 올리면 마진이 ${CONTRACT_ROUNDING_TOLERANCE_PERCENT}%p 넘게 커지는 저가 상품만 50원 단위). 그래서 실제 마진은 입력값보다 조금 높을 수 있습니다. 예) 원가 ${example.toLocaleString("ko-KR")}원 → 수강생 단가 ${priceWithMargin(example, contract.aMargin).toLocaleString("ko-KR")}원 · 일반공급가 ${priceWithMargin(example, contract.generalMargin).toLocaleString("ko-KR")}원. "변경" 칸에 값이 있으면 변경 값을 씁니다.`,
      ...(newProducts.length > 0 ? [`데이터센터에 없는 ${newProducts.length.toLocaleString("ko-KR")}개 상품은 신규 등록합니다(이름이 같은 상품·같은 공급사 상품이 있는 카테고리, 없으면 그 배송유형의 첫 카테고리 · 숨김 상태 · 원가·수강생 단가·일반공급가 모두 입력). 카테고리·이미지·배송 정책을 채운 뒤 "일괄 변경"으로 노출해 주세요.`] : []),
      ...(aPriceBased > 0 ? [`A급단가 칸에 값이 있는 ${aPriceBased.toLocaleString("ko-KR")}개 행은 A급단가를 원가로 썼습니다.`] : []),
      `기존 상품은 ${columns.has("상품코드") ? "상품코드" : "상품명(띄어쓰기 차이 무시)"}으로 찾아 가격만 바꿉니다. 판매가·품절·노출·카테고리 등 다른 값은 바꾸지 않습니다.${contract.createMissing ? "" : " 없는 상품은 신규 등록하지 않습니다."}`,
      ...(missing.length > 0 ? [`데이터센터에서 찾지 못한 ${missing.length.toLocaleString("ko-KR")}개 행은 건너뜁니다(신규 등록 꺼짐): ${list(missing)}`] : []),
      ...(restores.length > 0 ? [`삭제된 상품 ${restores.length}개는 새로 만들지 않고 다시 살립니다(삭제 전 상품코드 유지, 숨김 상태, 진열순서 맨 앞, 가격은 이번 엑셀 값).`] : []),
      ...(noCode.length > 0 ? [`데이터센터에 없는 상품 ${noCode.length}개는 상품코드가 있어야 신규 등록됩니다. 위 "상품코드 입력" 칸에 코드(예: ass00061)를 넣거나 엑셀에 "상품코드" 열을 넣어 주세요: ${list(noCode)}`] : []),
      ...(ambiguous.length > 0 ? [`같은 이름의 상품이 여러 개라 건너뛴 행 ${ambiguous.length}개(상품명을 구분하거나 상품코드 열을 넣어 주세요): ${list(ambiguous)}`] : []),
      ...(noPrice.length > 0 ? [`공급가·A급단가가 비어 있어 건너뛴 행 ${noPrice.length}개: ${list(noPrice)}`] : [])
    ]
  };
  return { preview, drafts, affected, newProducts, restores };
}

export async function previewBulkProductWorkbook(bytes: Uint8Array, priceFields?: PriceField[], contract?: ContractOptions) {
  return (await buildPreview(bytes, priceFields, contract)).preview;
}

export async function applyBulkProductWorkbook(bytes: Uint8Array, changedBy: string, priceFields?: PriceField[], contract?: ContractOptions) {
  const built = await buildPreview(bytes, priceFields, contract);
  const { preview, drafts, affected, newProducts } = built;
  const restores: RestoreDraft[] = "restores" in built ? (built.restores as RestoreDraft[]) : [];
  if (preview.errors.length > 0) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "오류 행을 수정한 뒤 다시 업로드해 주세요.", 400);
  }
  for (const productId of affected) {
    const product = drafts.get(productId);
    if (product) await updateProduct(product.id, asProductInput(product), changedBy);
  }
  if (newProducts.length > 0 || restores.length > 0) {
    const data = await getAdminCatalog();
    // 카테고리: 이름이 같은 상품 → 같은 공급사 상품 → (남아 있으면) 📦 기타 → 그 배송유형의 첫 카테고리. 새 '📦 기타'는 만들지 않습니다(2026-11-30).
    const pickCategory = createCategoryFallback(data.categories, data.products);
    // 새 상품·복원 상품은 매번 진열순서 맨 앞에 들어가므로, 엑셀 마지막 행부터 처리해야 목록이 엑셀 순서(첫 행이 맨 위)대로 놓입니다.
    const queue = [
      ...newProducts.map((draft) => ({ row: draft.row, draft, restore: null as RestoreDraft | null })),
      ...restores.map((restore) => ({ row: restore.row, draft: null as NewProductDraft | null, restore }))
    ].sort((a, b) => b.row - a.row);
    for (const item of queue) {
      if (item.restore) {
        const restore = item.restore;
        const restored = await restoreDeletedProduct(restore.id);
        const draft = { ...restored, name: restore.name, costPrice: restore.costPrice, aPrice: restore.aPrice, generalPrice: restore.generalPrice, isVisible: false } as unknown as ProductDraft;
        await updateProduct(restore.id, asProductInput(draft), changedBy);
        continue;
      }
      const draft = item.draft!;
      const picked = pickCategory({ name: draft.input.name, supplierName: draft.input.supplierName, shippingType: draft.input.shippingType });
      if (!picked) throw new DatabaseError("DATABASE_QUERY_FAILED", "새 상품을 넣을 카테고리가 없습니다. 상품 카테고리를 먼저 만들어 주세요.", 409);
      await createProduct({ ...draft.input, categoryId: picked.categoryId });
    }
  }
  return {
    ...preview,
    appliedProducts: affected.size + newProducts.length + restores.length,
    appliedChanges: preview.changes.length
  };
}

// 상품 리스트에서 선택한 상품을 한 번에 바꿉니다(발주오라 "상품 일괄 변경"과 같은 방식: 체크한 항목만 반영).
// 각 상품은 기존 상품 저장(updateProduct)으로 저장되어 가격 이력이 그대로 남습니다.
export type BulkProductChanges = {
  isVisible?: boolean;
  isSoldOut?: boolean;
  isSeasonEnded?: boolean;
  categoryId?: string;
  shippingPolicyId?: string | null;
  courier?: string | null;
  supplierName?: string | null;
  notes?: string | null;
  packaging?: string | null;
  imageUrl?: string | null;
  season?: { isAlwaysOnSale: boolean; saleStartMonth: number | null; saleEndMonth: number | null };
  /**
   * 원가 기준 가격(2026-11-30 관리자 요청 "상품 일괄 변경도 원가 기준 10%(수강생 단가) · 20%(일반공급가) 버튼으로 빠르게"):
   * 수강생 단가 = 원가 + aPercent% · 일반공급가 = 원가 + generalPercent%(10원 단위 올림, @repo/shared/price-markup).
   * 원가가 없거나 0원인 상품은 가격을 바꾸지 않고 건너뜁니다(다른 체크 항목은 그대로 반영).
   */
  pricing?: { aPercent?: number | null; generalPercent?: number | null };
};

export async function bulkUpdateProducts(ids: string[], changes: BulkProductChanges, changedBy: string) {
  const data = await getAdminCatalog();
  const byId = new Map(data.products.map((product) => [product.id, product]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `선택한 상품 ${missing.length}개를 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요.`, 404);
  const category = changes.categoryId ? data.categories.find((item) => item.id === changes.categoryId) : undefined;
  if (changes.categoryId && !category) throw new DatabaseError("DATABASE_QUERY_FAILED", "선택한 카테고리를 찾을 수 없습니다.", 400);
  const policy = changes.shippingPolicyId
    ? (await getShippingPolicies()).policies.find((item) => item.id === changes.shippingPolicyId)
    : undefined;
  if (changes.shippingPolicyId && !policy) throw new DatabaseError("DATABASE_QUERY_FAILED", "선택한 배송 정책을 찾을 수 없습니다.", 400);

  // 1단계: 모든 상품에 변경을 적용해 보고 검사 → 하나라도 문제가 있으면 아무것도 저장하지 않습니다.
  const drafts: ProductDraft[] = [];
  const pricingSkipped: Array<{ id: string; name: string }> = [];
  let pricingChanged = 0;
  for (const id of ids) {
    const source = byId.get(id)!;
    const product: ProductDraft = { ...source, options: source.options.map((option) => ({ ...option })) };
    if (changes.isVisible !== undefined) product.isVisible = changes.isVisible;
    if (changes.isSoldOut !== undefined) product.isSoldOut = changes.isSoldOut;
    if (changes.isSeasonEnded !== undefined) product.isSeasonEnded = changes.isSeasonEnded;
    if (category) {
      product.categoryId = category.id;
      if (product.shippingType !== category.shippingType) {
        product.shippingType = category.shippingType;
        product.shippingPolicyId = null;
      }
    }
    if (changes.shippingPolicyId !== undefined) {
      if (policy && policy.shippingType !== product.shippingType) {
        throw new DatabaseError("DATABASE_QUERY_FAILED", `'${product.name}'의 배송유형과 선택한 배송 정책의 배송유형이 다릅니다.`, 400);
      }
      product.shippingPolicyId = changes.shippingPolicyId;
    }
    if (changes.courier !== undefined) product.courier = changes.courier;
    if (changes.supplierName !== undefined) product.supplierName = changes.supplierName;
    if (changes.notes !== undefined) product.notes = changes.notes;
    if (changes.packaging !== undefined) product.packaging = changes.packaging;
    if (changes.imageUrl !== undefined) product.imageUrl = changes.imageUrl;
    if (changes.season) {
      product.isAlwaysOnSale = changes.season.isAlwaysOnSale;
      product.saleStartMonth = changes.season.isAlwaysOnSale ? null : changes.season.saleStartMonth;
      product.saleEndMonth = changes.season.isAlwaysOnSale ? null : changes.season.saleEndMonth;
    }
    if (changes.pricing) {
      const aPrice = changes.pricing.aPercent ? costMarkupPrice(product.costPrice, changes.pricing.aPercent) : null;
      const generalPrice = changes.pricing.generalPercent ? costMarkupPrice(product.costPrice, changes.pricing.generalPercent) : null;
      if (aPrice === null && generalPrice === null) pricingSkipped.push({ id: product.id, name: product.name });
      else {
        if (aPrice !== null) product.aPrice = aPrice;
        if (generalPrice !== null) product.generalPrice = generalPrice;
        if (product.aPrice !== source.aPrice || product.generalPrice !== source.generalPrice) pricingChanged += 1;
      }
    }
    drafts.push(product);
  }
  // 2단계: 저장(가격만 바꾸는데 원가가 없어 건너뛴 상품은 저장하지 않음 — 100개씩 나눠 부르는 화면이 묶음마다 결과를 모음)
  const onlyPricing = Object.keys(changes).every((key) => key === "pricing");
  const skippedIds = new Set(pricingSkipped.map((item) => item.id));
  const toSave = onlyPricing ? drafts.filter((product) => !skippedIds.has(product.id)) : drafts;
  for (const product of toSave) await updateProduct(product.id, asProductInput(product), changedBy);
  return {
    updated: toSave.length,
    ...(changes.pricing ? { pricing: { changed: pricingChanged, skipped: pricingSkipped.length, skippedNames: pricingSkipped.slice(0, 10).map((item) => item.name) } } : {})
  };
}
