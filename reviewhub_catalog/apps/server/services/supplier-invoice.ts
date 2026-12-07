// 공급사 거래명세서(정산 인보이스) 데이터와 공급사 입금 계좌(2026-11-26 관리자 요청).
// 관리자 공급사 정산 화면(주 정산 · 월 정산 · 매일 정산 탭)의 공급사 한 줄 → 그 기간 판매 줄 하나하나로 지급 합계가 어떻게 나왔는지 보여 줍니다.
// - 판매 줄: 발주오라 판매 줄(baljuora_sales_lines, 매출로 치는 상태만) 중 이 공급사(이름 앞뒤 빈칸 무시)·이 기간 판매일.
// - 일반 도매(매입): 단가 = 공급가(발주오라 매입원가 → 없으면 DB센터 원가). 두고푸드 판매가·판매 금액 칸은 읽지 않습니다(공급사에게 보내는 문서).
// - 판매수수료: 단가 = 판매 단가, 금액 = 판매 줄 금액(반품 뺌). 수수료는 빼지 않고 다음 달 1~3일에 따로 청구합니다.
// - 배송비 = 공급사 매입 배송비(100% 지급). 합계를 정산 장부(공급사 정산 화면과 같은 계산)와 맞춰 보고 다르면 알려 줍니다.
// - From = 세금계산서 신고 화면의 공급자(두고푸드) 정보, 비어 있으면 (주) 두고홀딩스 기본 정보. To = 공급사 관리 정보 + 입금 계좌.
// - 입금 계좌는 마이그레이션 없이 baljuora_sync_store "supplier_bank_accounts"(공급사 id별)에 둡니다. 로그에 계좌 값을 남기지 않습니다.
import { eq } from "drizzle-orm";
import {
  BANK_ACCOUNT_STORE_KEY,
  DOOGO_COMPANY,
  INVOICE_MAX_LINES,
  formatBusinessNumber,
  invoiceNotes,
  invoiceNumber,
  invoiceWindow,
  orderNumberOf,
  parseBankAccount,
  type InvoiceKind,
  type InvoiceParty,
  type StoredBankAccount,
  type SupplierBankAccount,
  type SupplierInvoice,
  type SupplierInvoiceDay,
  type SupplierInvoiceLine
} from "@repo/shared/supplier-invoice";
import { commissionShare, isSettlementPeriod, seoulDateKey, settlementAmounts, settlementRecordKey, weekStartLabelIs, weekStartOfPeriod, weekStartOfValue } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncStore, suppliers } from "../db/schema";
import { getHometaxSettings, isMissingSalesTable } from "./baljuora-sales";
import { loadLedgerEntries, loadSettlementDirectory, payoutState, recordSpanOf, settlementRecords, settlementStartDate, sumLedgers, supplierLedgerByDay } from "./supplier-settlement";
import { loadStatementIndex } from "./supplier-statements";

const UNNAMED_SUPPLIER = "(공급사 미지정)";

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isMissingSalesTable(error)) fail("DB 업데이트(036 판매·매출처 표)가 아직 적용되지 않았습니다. 운영 배포 후 사용할 수 있어요.", 503);
    throw error;
  }
}

// ── 공급사 입금 계좌 ──────────────────────────────────────────────────────────

async function readBankStore(): Promise<Record<string, StoredBankAccount>> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, BANK_ACCOUNT_STORE_KEY)).limit(1))[0];
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, StoredBankAccount> : {};
  } catch {
    return {};
  }
}

async function writeBankStore(value: Record<string, StoredBankAccount>) {
  const text = JSON.stringify(value);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: BANK_ACCOUNT_STORE_KEY, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

function bankOf(stored: StoredBankAccount | undefined): SupplierBankAccount | null {
  const { value } = parseBankAccount(stored);
  return value;
}

/** 공급사 한 곳의 입금(정산) 계좌 — 공급사 센터 내 정보·필수 정보 팝업(2026-11-27)도 같은 값을 씁니다. */
export async function getSupplierBankAccount(supplierId: string): Promise<SupplierBankAccount | null> {
  return bankOf((await readBankStore())[supplierId]);
}

/** 모든 공급사 입금 계좌(공급사 id → 계좌) — 관리자 '오늘 지급할 것'·송금 창(관리자만) */
export async function readSupplierBankAccounts(): Promise<Map<string, SupplierBankAccount>> {
  const stored = await readBankStore();
  const result = new Map<string, SupplierBankAccount>();
  for (const [supplierId, value] of Object.entries(stored)) {
    const bank = bankOf(value);
    if (bank) result.set(supplierId, bank);
  }
  return result;
}

/** 공급사 입금 계좌 저장(세 칸을 모두 비우면 지움). 공급사 관리에 등록된 공급사만. */
export async function saveSupplierBankAccount(supplierId: string, input: unknown, updatedBy: string | null) {
  const supplier = (await getDb().select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, supplierId)).limit(1))[0];
  if (!supplier) fail("공급사를 찾지 못했어요. 공급사 관리에 먼저 등록해 주세요.", 404);
  const { value, error } = parseBankAccount(input);
  if (error) fail(error);
  const stored = await readBankStore();
  if (value) stored[supplierId] = { ...value, updatedAt: new Date().toISOString(), updatedBy: updatedBy ? updatedBy.slice(0, 120) : null };
  else delete stored[supplierId];
  await writeBankStore(stored);
  return value;
}

// ── 거래명세서 ────────────────────────────────────────────────────────────────

function isoTime(value: string | null) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/**
 * 거래명세서 줄(2026-12-01, 발주오라 매입처관리대장 상세내역과 같게): 정산 장부 기록(loadLedgerEntries)을 그대로 줄로 —
 * 발주 = 발주한 날(발주 시각을 모르는 예전 줄은 주문한 날) 주문 수량 그대로 · 취소·반품·교환 = 처리한 날 마이너스 줄. 요청을 읽지 못한 예전 줄(cs 기록)은 같은 날 발주 줄에서
 * 남은 수량으로 셉니다(예전 거래명세서 그대로). 줄을 모두 더하면 정산 장부(공급사 정산 화면)와 같습니다.
 * 일반 도매는 공급가(원가)만 씁니다(두고푸드 판매가·판매 금액은 넣지 않음).
 */
async function invoiceLines(supplierName: string, start: string, end: string, wholesale: boolean): Promise<SupplierInvoiceLine[]> {
  const entries = await loadLedgerEntries({ start, end, supplierName });
  if (entries.length > INVOICE_MAX_LINES) {
    fail(`이 기간 판매 줄이 ${INVOICE_MAX_LINES.toLocaleString("ko-KR")}줄을 넘어 거래명세서 한 장에 담기 어려워요. 주 정산·매일 정산 기간으로 나눠 받아 주세요.`);
  }
  // 예전 줄(요청을 읽지 못한 줄)의 '남은 수량으로 뺀' 기록은 같은 날 발주 줄에 합칩니다.
  const legacy = new Map(entries.filter((entry) => entry.kind === "legacy").map((entry) => [entry.lineId, entry]));
  const orderLines = new Set(entries.filter((entry) => entry.kind === "order").map((entry) => `${entry.lineId}|${entry.date}`));
  const lines: SupplierInvoiceLine[] = [];
  for (const entry of entries) {
    const unitPrice = wholesale ? entry.unitCost : entry.unitPrice;
    const orderId = entry.orderId?.trim() || null;
    const common = {
      id: entry.kind === "order" ? entry.lineId : `${entry.lineId}:${entry.kind}:${entry.date}:${lines.length}`,
      orderedAt: isoTime(entry.orderedAt),
      // 발주 시각(2026-12-01 '발주일 기준 주 정산' — 발주 줄의 날짜는 발주일, 모르면 주문일)
      purchasedAt: isoTime(entry.purchasedAt),
      orderId,
      // 문서용 주문번호: 긴 주문 코드로 만든 6자리(코드가 없는 줄은 줄 번호로) — 2026-11-27
      orderNumber: orderNumberOf(orderId ?? entry.lineId),
      buyer: entry.sellerName?.trim() || "(매출처 미지정)",
      productCode: entry.productCode?.trim() || null,
      productName: entry.productName,
      unitPrice
    };
    if (entry.kind === "order") {
      const old = legacy.get(entry.lineId);
      const returned = old && old.date === entry.date ? old.quantity : 0;
      const quantity = entry.quantity - returned;
      const amount = wholesale ? entry.costAmount - (returned ? old!.costReturnAmount : 0) : entry.saleAmount - (returned ? old!.returnAmount : 0);
      const shippingFee = entry.shippingFee + (old && old.date === entry.date ? old.shippingFee : 0);
      lines.push({
        ...common,
        kind: "order",
        date: entry.date,
        orderDate: entry.saleDate,
        processedAt: null,
        orderedQuantity: entry.quantity,
        quantity,
        returnQuantity: returned,
        amount,
        shippingFee,
        total: amount + shippingFee,
        costMissing: wholesale && unitPrice === null && quantity > 0
      });
      continue;
    }
    // 정산 조정(2026-12-04): 수량·단가 없이 금액만(+/−) — 물품 대금 차이와 배송비 차이
    if (entry.kind === "adjust") {
      const amount = entry.adjustAmount ?? entry.saleAmount - entry.returnAmount;
      lines.push({
        ...common,
        id: `${entry.lineId}:${lines.length}`,
        orderId: null,
        orderNumber: "",
        buyer: "-",
        productCode: null,
        unitPrice: null,
        kind: "adjust",
        date: entry.date,
        orderDate: entry.date,
        processedAt: null,
        orderedQuantity: 0,
        quantity: 0,
        returnQuantity: 0,
        amount,
        shippingFee: entry.shippingFee,
        total: amount + entry.shippingFee,
        costMissing: false
      });
      continue;
    }
    if (entry.kind === "legacy" && orderLines.has(`${entry.lineId}|${entry.date}`)) continue;
    const amount = -(wholesale ? entry.costReturnAmount : entry.returnAmount);
    lines.push({
      ...common,
      kind: entry.kind === "legacy" ? "cs" : entry.kind,
      date: entry.date,
      orderDate: entry.saleDate,
      processedAt: isoTime(entry.csAt),
      orderedQuantity: 0,
      quantity: -entry.quantity,
      returnQuantity: entry.quantity,
      amount,
      shippingFee: entry.shippingFee,
      total: amount + entry.shippingFee,
      costMissing: false
    });
  }
  return lines;
}

function daySummaries(lines: SupplierInvoiceLine[]): SupplierInvoiceDay[] {
  const byDate = new Map<string, SupplierInvoiceDay & { orderKeys: Set<string> }>();
  for (const line of lines) {
    const day = byDate.get(line.date) ?? { date: line.date, lines: 0, orders: 0, quantity: 0, goodsAmount: 0, shippingFee: 0, total: 0, orderKeys: new Set<string>() };
    day.lines += 1;
    // 주문 건수는 발주 줄만(그날 처리한 앞선 주문의 취소·반품 줄은 세지 않음)
    if (!line.kind || line.kind === "order") day.orderKeys.add(line.orderId ?? line.id);
    day.quantity += line.quantity;
    day.goodsAmount += line.amount;
    day.shippingFee += line.shippingFee;
    day.total += line.total;
    byDate.set(line.date, day);
  }
  return [...byDate.values()].sort((first, second) => first.date.localeCompare(second.date)).map(({ orderKeys, ...day }) => ({ ...day, orders: orderKeys.size }));
}

async function fromParty(): Promise<InvoiceParty> {
  const { supplier } = await getHometaxSettings();
  return {
    name: supplier.companyName || DOOGO_COMPANY.name,
    brand: DOOGO_COMPANY.brand,
    businessNumber: formatBusinessNumber(supplier.businessNumber) || DOOGO_COMPANY.businessNumber,
    ceoName: supplier.ceoName || DOOGO_COMPANY.ceoName,
    address: supplier.address || DOOGO_COMPANY.address,
    phone: DOOGO_COMPANY.phone,
    email: supplier.email || DOOGO_COMPANY.email,
    businessType: supplier.businessType,
    businessItem: supplier.businessItem,
    website: DOOGO_COMPANY.website
  };
}

/**
 * 공급사 거래명세서. kind = weekly(period = 판매 주 첫날 — 월~일 공급사는 월요일, 화~월 공급사는 화요일) · monthly(YYYY-MM) · daily(판매일).
 * 줄 금액을 모두 더하면 공급사 정산 화면의 물품 대금·배송비·지급 합계와 같습니다.
 */
export async function getSupplierInvoice(input: { kind: InvoiceKind; period: string; supplier: string }): Promise<SupplierInvoice> {
  return guarded(async () => {
    const supplierName = input.supplier.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!supplierName || supplierName === UNNAMED_SUPPLIER) fail("공급사 이름이 있는 판매만 거래명세서를 만들 수 있어요.");
    if (!isSettlementPeriod(input.kind, input.period)) fail("정산 기간을 확인해 주세요.");
    const regularWindow = invoiceWindow(input.kind, input.period);
    // 정산 시작일(2026-11-01) 전에 끝나는 기간은 거래명세서를 만들지 않습니다(정산은 11월 판매분부터).
    if (regularWindow.end < settlementStartDate()) fail("공급사 정산은 2026년 11월 1일 판매분부터예요. 그 전 기간 거래명세서는 만들지 않아요.");
    const [directory, statements] = await Promise.all([loadSettlementDirectory(), loadStatementIndex()]);
    const settings = directory.resolve(supplierName);
    const wholesale = settings.type === "wholesale";
    const key = settlementRecordKey(input.kind, input.period);
    // 주 정산: 기간 첫날 요일이 이 공급사의 주 정산 기간(월~일 = 월요일 · 화~월 = 화요일)과 같아야 해요.
    // 다르면 주 정산 기간을 바꾸기 전에 기록을 남긴 기간만(그때 기간 그대로) 만들어요.
    if (input.kind === "weekly" && weekStartOfPeriod(input.period) !== weekStartOfValue(settings.weekStart)
      && !(await settlementRecords([key], supplierName)).has(`${supplierName}|${key}`)) {
      fail(`이 공급사의 주 정산 기간은 ${weekStartLabelIs(weekStartOfValue(settings.weekStart))}. 정산 화면에서 다시 열어 주세요.`);
    }
    // 정산서 기간(2026-12-07): 판매 날짜를 직접 정한 정산서면 그 날짜(앞 정산서가 빠뜨린 날 포함)로 만듦
    const span = recordSpanOf(statements, settings, supplierName, key);
    const daySet = span ? new Set(span.days) : null;
    const window = span ? { start: span.start, end: span.end, payoutStart: span.payoutFrom, payoutEnd: span.payoutTo } : regularWindow;
    const readFrom = span ? (span.days[0] ?? span.start) : window.start;
    const readTo = span ? (span.days[span.days.length - 1] ?? span.end) : window.end;
    const [allLines, allDays, records, from, bankStore, profileRows] = await Promise.all([
      span && span.days.length === 0 ? Promise.resolve([] as SupplierInvoiceLine[]) : invoiceLines(supplierName, readFrom, readTo, wholesale),
      span && span.days.length === 0 ? Promise.resolve(new Map<string, ReturnType<typeof sumLedgers>>()) : supplierLedgerByDay(supplierName, readFrom, readTo),
      settlementRecords([key], supplierName),
      fromParty(),
      readBankStore(),
      settings.supplierId
        ? getDb().select({ name: suppliers.name, businessNumber: suppliers.businessNumber, representative: suppliers.representative, phone: suppliers.phone, email: suppliers.email, address: suppliers.address }).from(suppliers).where(eq(suppliers.id, settings.supplierId)).limit(1)
        : Promise.resolve([])
    ]);
    const lines = daySet ? allLines.filter((line) => daySet.has(line.date)) : allLines;
    const byDay = daySet ? new Map([...allDays].filter(([date]) => daySet.has(date))) : allDays;
    const profile = profileRows[0];
    const registered = Boolean(settings.registered && profile);
    const bank = settings.supplierId ? bankOf(bankStore[settings.supplierId]) : null;
    const days = daySummaries(lines);
    const orderKeys = new Set(lines.filter((line) => !line.kind || line.kind === "order").map((line) => line.orderId ?? line.id));
    const totals = lines.reduce((sum, line) => ({
      ...sum,
      goodsAmount: sum.goodsAmount + line.amount,
      shippingFee: sum.shippingFee + line.shippingFee,
      total: sum.total + line.total,
      quantity: sum.quantity + line.quantity,
      returnQuantity: sum.returnQuantity + line.returnQuantity,
      costMissing: sum.costMissing + (line.costMissing ? 1 : 0)
    }), { goodsAmount: 0, shippingFee: 0, total: 0, quantity: 0, returnQuantity: 0, orders: orderKeys.size, lines: lines.length, costMissing: 0 });
    const amounts = settlementAmounts(sumLedgers(byDay.values()), settings);
    const matches = amounts.goodsAmount === totals.goodsAmount && amounts.shippingFee === totals.shippingFee;
    const state = payoutState(records.get(`${supplierName}|${key}`));
    const to = {
      name: profile?.name ?? supplierName,
      brand: "",
      businessNumber: formatBusinessNumber(profile?.businessNumber),
      ceoName: profile?.representative?.trim() ?? "",
      address: profile?.address?.trim() ?? "",
      phone: profile?.phone?.trim() ?? "",
      email: profile?.email?.trim() ?? "",
      businessType: "",
      businessItem: "",
      website: "",
      supplierId: settings.supplierId,
      registered
    };
    const warnings: string[] = [];
    if (lines.length === 0) warnings.push("이 기간에는 판매가 없어요.");
    if (!registered) warnings.push("공급사 관리에 없는 이름이에요. 공급사로 등록하면 사업자 정보와 입금 계좌를 넣을 수 있어요.");
    else {
      // 2026-11-27부터 공급사가 공급사 센터에 로그인하면 두 칸을 꼭 넣어야 해서(필수 정보 팝업) 보통은 비어 있지 않습니다.
      if (!to.businessNumber) warnings.push("공급사 사업자등록번호가 비어 있어요. 공급사가 공급사 센터에 로그인하면 바로 넣게 돼요(공급사 관리에서 직접 넣어도 돼요).");
      if (!bank) warnings.push("공급사 입금 계좌가 없어요. 공급사가 공급사 센터에 로그인하면 바로 넣게 돼요(아래 '입금 계좌'에서 직접 넣어도 돼요).");
    }
    if (totals.costMissing > 0) warnings.push(`공급가(원가)를 모르는 줄 ${totals.costMissing}개는 0원으로 셌어요. 상품 원가를 채운 뒤 다시 받아 주세요.`);
    if (!matches) warnings.push("정산 화면 금액과 줄 합계가 달라요. 화면을 새로 고친 뒤 다시 열어 주세요.");
    // 주 정산 기간: 기간 첫날 요일로(월요일 = 월~일, 화요일 = 화~월 — 2026-12-02 공급사마다 고름)
    const weekStart = input.kind === "weekly" ? weekStartOfPeriod(input.period) : weekStartOfValue(settings.weekStart);
    const base = { kind: input.kind, period: input.period, ...window, settings: { type: settings.type, commissionRate: settings.commissionRate, cycle: settings.cycle, weekStart } };
    // 판매수수료 몫(마이너스 기간은 마이너스 — 월초 판매 수수료(영업 대행) 정산서에서 더해짐, 2026-12-01)
    const commission = settings.type === "commission" ? { rate: settings.commissionRate, amount: commissionShare(totals.goodsAmount, settings.commissionRate) } : null;
    const notes = invoiceNotes({ ...base, commission });
    if (span && span.extraDays.length > 0) {
      const text = span.extraDays.map((day) => `${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}`).join(", ");
      notes.splice(1, 0, `앞 정산서에 들어가지 않은 ${text} 판매분도 이 정산서에 함께 넣었어요.`);
    }
    return {
      number: invoiceNumber(input.kind, input.period, supplierName),
      issueDate: seoulDateKey(),
      ...base,
      supplierName,
      status: state?.status ?? "pending",
      paidAt: state?.status && state.status !== "pending" ? state.paidAt : null,
      from,
      to,
      bank,
      lines,
      days,
      totals,
      settlement: { goodsAmount: amounts.goodsAmount, shippingFee: amounts.shippingFee, payoutAmount: amounts.payoutAmount, matches },
      commission,
      warnings,
      notes,
      // 정산서 기간(2026-12-07): 판매 날짜를 직접 정해 발급한 정산서 · 기간 밖에서 넘어온 날
      statement: span?.statement ? { from: span.statement.from, to: span.statement.to, version: span.statement.version, issuedAt: span.statement.issuedAt } : null,
      extraDays: span?.extraDays ?? []
    };
  });
}
