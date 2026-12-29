// 공급사 센터(2026-11-20, 관리자 요청).
// - 마스터 관리자가 공급사(매입처)마다 로그인 계정을 만들어 줍니다(회원가입 없음).
// - 공급사는 자기 상품(products.supplierName = 공급사 이름)만 보고, 수정·신규 등록은 "변경 요청"으로 보냅니다.
//   마스터가 승인해야 상품에 반영됩니다(가격 이력 기록은 기존 저장 함수 그대로).
// - 판매·정산 화면은 supplier_sales(판매·반품 내역)로 계산합니다. 주문 데이터 연결 전에는 비어 있습니다.
// - migration 032 전 DB(운영 DB를 쓰는 미리보기)에서는 표가 없어 503 "운영 배포 후 사용" 안내를 돌려줍니다.
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import {
  DEFAULT_SUPPLIER_COMMISSION_RATE,
  SUPPLIER_CREATE_FIELDS,
  SUPPLIER_PASSWORD_MIN,
  SUPPLIER_UPDATE_FIELDS,
  SUPPLIER_USERNAME_PATTERN,
  addDays,
  cleanApprovalNo,
  commissionInvoiceAmounts,
  feeDueRange,
  feeInvoiceKey,
  monthRange,
  isDateKey,
  nextMonthKey,
  seoulDateKey,
  settlementAmounts,
  settlementCycleOf,
  settlementPeriodFor,
  settlementRecordKey,
  supplierFacingAmounts,
  upcomingSettlement,
  weekStartOfPeriod,
  weekStartOfValue,
  type GoodsInvoiceView,
  type SettlementPeriod,
  type SupplierChangeField,
  type SupplierProductChanges,
  type SupplierRequestStatus,
  type SupplierSettlementCycle,
  type SupplierSettlementSettings
} from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import {
  account,
  baljuoraSalesLines,
  categories,
  externalProductLinks,
  productGroupItems,
  productGroups,
  productOptions,
  products,
  session,
  shippingPolicies,
  supplierAccounts,
  supplierRequests,
  supplierSales,
  supplierSettlements,
  suppliers,
  user,
  type Product,
  type ProductOption,
  type Supplier,
  type SupplierAccount,
  type SupplierRequest
} from "../db/schema";
import { createProduct, updateProduct, type ProductInput } from "./catalog";
import { getHometaxSettings, getSalesSyncState } from "./baljuora-sales";
import {
  effectiveSettlementFor,
  emptyLedgerRow,
  feeState,
  goodsInvoiceView,
  invoiceState,
  ledgerBetween,
  ledgerHasActivity,
  paidPayoutRecords,
  payoutState,
  readGoodsInvoices,
  readPaidInfos,
  writeGoodsInvoice,
  settlementRecords,
  settlementStartDate,
  supplierDayLines,
  supplierLedgerByDay,
  supplierLedgerByProduct,
  supplierOrderLedger,
  syncStoredSettlementFromAccount,
  feeBilledDaysOf,
  recordSpanOf,
  sumLedgers,
  type LedgerRow,
  type RecordSpan
} from "./supplier-settlement";
import { loadStatementIndex } from "./supplier-statements";

export class SupplierPortalUnavailableError extends DatabaseError {
  constructor() {
    super("DATABASE_QUERY_FAILED", "공급사 센터는 운영 배포가 끝난 뒤 쓸 수 있어요.", 503);
  }
}

export function isMissingSupplierTable(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => text.includes("no such table") && text.includes("supplier_"));
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isMissingSupplierTable(error)) throw new SupplierPortalUnavailableError();
    throw error;
  }
}

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

// ── 계정 ────────────────────────────────────────────────────────────────
export type SupplierAccountView = {
  id: string;
  supplierId: string;
  username: string;
  isActive: boolean;
  commissionRate: number;
  settlementCycle: SupplierSettlementCycle;
  lastLoginAt: string | null;
  createdAt: string;
};

function accountView(row: SupplierAccount): SupplierAccountView {
  return {
    id: row.id,
    supplierId: row.supplierId,
    username: row.username,
    isActive: row.isActive,
    commissionRate: row.commissionRate,
    settlementCycle: settlementCycleOf(row.settlementCycle, "monthly"),
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt
  };
}

// 관리자 공급사 목록용: 계정·상품 수. migration 032 전에는 계정 없이 돌려줍니다(공급사 목록은 그대로 보이게).
export async function getSupplierAdminExtras() {
  const db = getDb();
  const countRows = await db
    .select({ supplierName: products.supplierName, count: sql<number>`count(*)` })
    .from(products)
    .where(sql`${products.deletedAt} IS NULL AND ${products.supplierName} IS NOT NULL`)
    .groupBy(products.supplierName);
  const productCounts = Object.fromEntries(countRows.map((row) => [String(row.supplierName), Number(row.count)]));
  try {
    const accounts = (await db.select().from(supplierAccounts)).map(accountView);
    return { accounts, productCounts, portalReady: true };
  } catch (error) {
    if (!isMissingSupplierTable(error)) throw error;
    return { accounts: [] as SupplierAccountView[], productCounts, portalReady: false };
  }
}

function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

function validatePassword(password: string) {
  if (password.length < SUPPLIER_PASSWORD_MIN) fail(`비밀번호는 ${SUPPLIER_PASSWORD_MIN}자 이상 입력해 주세요.`);
  if (password.length > 128) fail("비밀번호는 128자까지 입력할 수 있어요.");
}

function clampCommission(rate: number | undefined | null) {
  if (rate === undefined || rate === null) return DEFAULT_SUPPLIER_COMMISSION_RATE;
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) fail("수수료율은 0~100% 사이로 입력해 주세요.");
  return Math.round(rate * 10) / 10;
}

export async function createSupplierAccount(
  supplierId: string,
  input: { username: string; password: string; commissionRate?: number | null; settlementCycle?: SupplierSettlementCycle }
) {
  return guarded(async () => {
    const db = getDb();
    const supplier = (await db.select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1))[0];
    if (!supplier) fail("공급사를 찾을 수 없어요.", 404);
    if (!supplier.isActive) fail("사용 중지된 공급사에는 계정을 만들 수 없어요.");
    const username = normalizeUsername(input.username);
    if (!SUPPLIER_USERNAME_PATTERN.test(username)) fail("아이디는 영문 소문자·숫자·밑줄(_)·마침표(.)로 3~30자 입력해 주세요.");
    validatePassword(input.password);
    const commissionRate = clampCommission(input.commissionRate);
    const existingAccount = await db.select({ id: supplierAccounts.id }).from(supplierAccounts).where(eq(supplierAccounts.supplierId, supplierId)).limit(1);
    if (existingAccount[0]) fail("이 공급사에는 이미 로그인 계정이 있어요.", 409);
    const taken = await db.select({ id: user.id }).from(user).where(eq(user.username, username)).limit(1);
    if (taken[0]) fail(`'${username}'는 이미 쓰고 있는 아이디예요.`, 409);

    const passwordHash = await hashPassword(input.password);
    const userId = crypto.randomUUID();
    const now = new Date();
    const nowIso = now.toISOString();
    const accountId = crypto.randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(user).values({
        id: userId,
        name: supplier.name,
        // 이메일은 로그인에 쓰지 않지만 필수 칸이라 겹치지 않는 내부 주소를 넣습니다.
        email: `${username}-${userId.slice(0, 8)}@supplier.doogofood.local`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "user",
        username,
        displayUsername: username
      });
      await tx.insert(account).values({
        id: crypto.randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now
      });
      await tx.insert(supplierAccounts).values({
        id: accountId,
        supplierId,
        userId,
        username,
        isActive: true,
        commissionRate,
        settlementCycle: settlementCycleOf(input.settlementCycle, "monthly"),
        createdAt: nowIso,
        updatedAt: nowIso
      });
    });
    const row = (await db.select().from(supplierAccounts).where(eq(supplierAccounts.id, accountId)).limit(1))[0];
    console.info(`[supplier] account created for supplier ${supplierId}`);
    return accountView(row);
  });
}

async function revokeSessions(userId: string) {
  await getDb().delete(session).where(eq(session.userId, userId));
}

export async function updateSupplierAccount(
  supplierId: string,
  input: { password?: string | null; isActive?: boolean; commissionRate?: number | null; settlementCycle?: SupplierSettlementCycle }
) {
  return guarded(async () => {
    const db = getDb();
    const current = (await db.select().from(supplierAccounts).where(eq(supplierAccounts.supplierId, supplierId)).limit(1))[0];
    if (!current) fail("이 공급사에는 로그인 계정이 없어요.", 404);
    const patch: Partial<typeof supplierAccounts.$inferInsert> = { updatedAt: new Date().toISOString() };
    if (input.commissionRate !== undefined) patch.commissionRate = clampCommission(input.commissionRate);
    if (input.settlementCycle) patch.settlementCycle = settlementCycleOf(input.settlementCycle, "monthly");
    if (input.isActive !== undefined) patch.isActive = input.isActive;
    if (input.password) {
      validatePassword(input.password);
      await db.update(account)
        .set({ password: await hashPassword(input.password), updatedAt: new Date() })
        .where(and(eq(account.userId, current.userId), eq(account.providerId, "credential")));
    }
    await db.update(supplierAccounts).set(patch).where(eq(supplierAccounts.id, current.id));
    if (input.commissionRate !== undefined || input.settlementCycle) {
      await syncStoredSettlementFromAccount(supplierId, { commissionRate: patch.commissionRate, settlementCycle: patch.settlementCycle });
    }
    // 비밀번호를 바꾸거나 계정을 멈추면 로그인해 있던 기기에서도 바로 로그아웃됩니다.
    if (input.password || input.isActive === false) await revokeSessions(current.userId);
    const row = (await db.select().from(supplierAccounts).where(eq(supplierAccounts.id, current.id)).limit(1))[0];
    return accountView(row);
  });
}

export async function deleteSupplierAccount(supplierId: string) {
  return guarded(async () => {
    const db = getDb();
    const current = (await db.select().from(supplierAccounts).where(eq(supplierAccounts.supplierId, supplierId)).limit(1))[0];
    if (!current) fail("이 공급사에는 로그인 계정이 없어요.", 404);
    await db.transaction(async (tx) => {
      await tx.delete(session).where(eq(session.userId, current.userId));
      await tx.delete(account).where(eq(account.userId, current.userId));
      await tx.delete(supplierAccounts).where(eq(supplierAccounts.id, current.id));
      await tx.delete(user).where(eq(user.id, current.userId));
    });
    console.info(`[supplier] account deleted for supplier ${supplierId}`);
    return { supplierId, username: current.username };
  });
}

// 공급사 이름이 바뀌면 상품·판매 내역의 공급사 이름도 함께 바꿔 연결이 끊기지 않게 합니다.
export async function renameSupplierLinks(oldName: string, newName: string) {
  if (!oldName || oldName === newName) return;
  const db = getDb();
  await db.update(products).set({ supplierName: newName }).where(eq(products.supplierName, oldName));
  try {
    await db.update(supplierSales).set({ supplierName: newName }).where(eq(supplierSales.supplierName, oldName));
  } catch (error) {
    if (!isMissingSupplierTable(error)) throw error;
  }
  // 정산 장부(판매 줄)·정산 기록도 같은 이름으로(다음 판매 불러오기 전에도 공급사 센터·정산 화면이 이어지게)
  for (const work of [
    () => db.update(baljuoraSalesLines).set({ supplierName: newName }).where(eq(baljuoraSalesLines.supplierName, oldName)),
    () => db.update(supplierSettlements).set({ supplierName: newName }).where(eq(supplierSettlements.supplierName, oldName))
  ]) {
    try {
      await work();
    } catch (error) {
      const text = error instanceof Error ? `${error.message} ${(error as { cause?: { message?: string } }).cause?.message ?? ""}` : String(error);
      if (!/no such table|UNIQUE constraint/i.test(text)) throw error;
    }
  }
}

// ── 공급사 로그인 확인 ────────────────────────────────────────────────────
export type SupplierContext = { account: SupplierAccount; supplier: Supplier };

export async function getSupplierContext(userId: string): Promise<SupplierContext | null> {
  return guarded(async () => {
    const rows = await getDb()
      .select({ account: supplierAccounts, supplier: suppliers })
      .from(supplierAccounts)
      .innerJoin(suppliers, eq(suppliers.id, supplierAccounts.supplierId))
      .where(eq(supplierAccounts.userId, userId))
      .limit(1);
    return rows[0] ?? null;
  });
}

export async function touchSupplierLogin(accountId: string) {
  await getDb().update(supplierAccounts).set({ lastLoginAt: new Date().toISOString() }).where(eq(supplierAccounts.id, accountId));
}

export function supplierProfile(context: SupplierContext) {
  const { supplier, account: row } = context;
  return {
    supplier: {
      id: supplier.id,
      name: supplier.name,
      representative: supplier.representative,
      phone: supplier.phone,
      email: supplier.email,
      address: supplier.address,
      businessNumber: supplier.businessNumber
    },
    account: accountView(row)
  };
}

export async function changeSupplierPassword(context: SupplierContext, currentPassword: string, newPassword: string, keepSessionId?: string | null) {
  const db = getDb();
  const credential = (await db.select().from(account)
    .where(and(eq(account.userId, context.account.userId), eq(account.providerId, "credential"))).limit(1))[0];
  if (!credential?.password) fail("비밀번호를 바꿀 수 없는 계정이에요. 두고푸드에 문의해 주세요.");
  const valid = await verifyPassword({ hash: credential.password, password: currentPassword });
  if (!valid) fail("지금 비밀번호가 맞지 않아요.");
  validatePassword(newPassword);
  await db.update(account).set({ password: await hashPassword(newPassword), updatedAt: new Date() }).where(eq(account.id, credential.id));
  // 이 기기는 그대로 두고 다른 기기의 로그인은 끊습니다.
  const sessions = await db.select({ id: session.id }).from(session).where(eq(session.userId, context.account.userId));
  const others = sessions.map((row) => row.id).filter((id) => id !== keepSessionId);
  if (others.length > 0) await db.delete(session).where(inArray(session.id, others));
  return { changed: true };
}

// ── 공급사 상품 ─────────────────────────────────────────────────────────
type SupplierProductRow = Pick<Product,
  "id" | "productCode" | "name" | "imageUrl" | "origin" | "costPrice" | "salePrice" | "salePriceMode" | "saleStartMonth" | "saleEndMonth"
  | "isAlwaysOnSale" | "shippingType" | "categoryId" | "isVisible" | "isSoldOut" | "isSeasonEnded" | "createdAt" | "updatedAt">;

// 두고푸드 수강생 단가·일반공급가(셀러에게 파는 값)는 공급사 화면에 보내지 않습니다. 공급가(= 원가)와 권장 판매가만 보냅니다.
const supplierProductColumns = {
  id: products.id,
  productCode: products.productCode,
  name: products.name,
  imageUrl: products.imageUrl,
  origin: products.origin,
  costPrice: products.costPrice,
  salePrice: products.salePrice,
  salePriceMode: products.salePriceMode,
  saleStartMonth: products.saleStartMonth,
  saleEndMonth: products.saleEndMonth,
  isAlwaysOnSale: products.isAlwaysOnSale,
  shippingType: products.shippingType,
  categoryId: products.categoryId,
  isVisible: products.isVisible,
  isSoldOut: products.isSoldOut,
  isSeasonEnded: products.isSeasonEnded,
  createdAt: products.createdAt,
  updatedAt: products.updatedAt
};

export async function listSupplierProducts(context: SupplierContext) {
  return guarded(async () => {
    const db = getDb();
    const rows: SupplierProductRow[] = await db.select(supplierProductColumns).from(products)
      .where(and(eq(products.supplierName, context.supplier.name), sql`${products.deletedAt} IS NULL`))
      .orderBy(asc(products.displayOrder), asc(products.name));
    const categoryRows = await db.select({ id: categories.id, name: categories.name }).from(categories);
    const categoryName = new Map(categoryRows.map((row) => [row.id, row.name]));
    const pending = rows.length === 0 ? [] : await db.select({ id: supplierRequests.id, productId: supplierRequests.productId, createdAt: supplierRequests.createdAt })
      .from(supplierRequests)
      .where(and(eq(supplierRequests.supplierId, context.supplier.id), eq(supplierRequests.status, "pending"), eq(supplierRequests.kind, "update")));
    const pendingByProduct = new Map(pending.map((row) => [row.productId, row]));
    // 옵션 묶음(공개 단가표에서 카드 하나로 같이 보이는 상품): 예전부터 있던 칸만 읽어 033 전 DB에서도 됩니다.
    const groupRows = rows.length === 0 ? [] : await db.select({ productId: productGroupItems.productId, name: productGroups.name })
      .from(productGroupItems)
      .innerJoin(productGroups, eq(productGroups.id, productGroupItems.groupId))
      .where(inArray(productGroupItems.productId, rows.map((row) => row.id)))
      .catch(() => [] as Array<{ productId: string; name: string }>);
    const groupByProduct = new Map(groupRows.map((row) => [row.productId, row.name]));
    return {
      products: rows.map((row) => ({
        ...row,
        categoryName: categoryName.get(row.categoryId) ?? null,
        pendingRequestId: pendingByProduct.get(row.id)?.id ?? null,
        groupName: groupByProduct.get(row.id) ?? null
      }))
    };
  });
}

export async function listSupplierCategories() {
  const rows = await getDb().select({ id: categories.id, name: categories.name, shippingType: categories.shippingType, sortOrder: categories.sortOrder })
    .from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.sortOrder), asc(categories.name));
  return { categories: rows };
}

// ── 변경 요청 ────────────────────────────────────────────────────────────
function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export type SupplierRequestView = Omit<SupplierRequest, "changes" | "snapshot"> & {
  changes: SupplierProductChanges;
  snapshot: Partial<Record<SupplierChangeField, unknown>> | null;
};

function requestView(row: SupplierRequest): SupplierRequestView {
  return { ...row, changes: parseJson<SupplierProductChanges>(row.changes, {}), snapshot: parseJson<Partial<Record<SupplierChangeField, unknown>> | null>(row.snapshot, null) };
}

function sameValue(first: unknown, second: unknown) {
  const normalize = (value: unknown) => (value === undefined || value === "" ? null : value);
  return normalize(first) === normalize(second);
}

// 판매가·판매기간 값을 서로 맞춥니다(자율이면 판매가 비움, 상시 판매면 판매월 비움).
function tidyChanges(changes: SupplierProductChanges, base: Partial<SupplierProductChanges>) {
  const next: SupplierProductChanges = { ...changes };
  const mode = next.salePriceMode ?? base.salePriceMode ?? "autonomous";
  if (mode === "autonomous" && ("salePriceMode" in next || "salePrice" in next)) next.salePrice = null;
  if (mode === "fixed" && ("salePriceMode" in next || "salePrice" in next)) {
    const price = next.salePrice ?? base.salePrice ?? null;
    if (!price || price <= 0) fail("권장 판매가를 지정하려면 금액을 입력해 주세요.");
    next.salePrice = price;
  }
  const always = next.isAlwaysOnSale ?? base.isAlwaysOnSale ?? false;
  if ("isAlwaysOnSale" in next || "saleStartMonth" in next || "saleEndMonth" in next) {
    if (always) {
      next.saleStartMonth = null;
      next.saleEndMonth = null;
    } else {
      const start = next.saleStartMonth ?? base.saleStartMonth ?? null;
      const end = next.saleEndMonth ?? base.saleEndMonth ?? null;
      if ((start && !end) || (!start && end)) fail("판매 시작월과 종료월을 함께 골라 주세요.");
      next.saleStartMonth = start;
      next.saleEndMonth = end;
    }
  }
  if (typeof next.name === "string") next.name = next.name.trim();
  if (typeof next.origin === "string") next.origin = next.origin.trim() || null;
  if (typeof next.description === "string") next.description = next.description.trim() || null;
  return next;
}

function pickFields(source: Record<string, unknown>, fields: readonly SupplierChangeField[]) {
  const picked: Record<string, unknown> = {};
  for (const field of fields) if (field in source && source[field] !== undefined) picked[field] = source[field];
  return picked as SupplierProductChanges;
}

export async function createSupplierRequest(
  context: SupplierContext,
  input: { kind: "update" | "create"; productId?: string | null; changes: SupplierProductChanges; note?: string | null }
) {
  return guarded(async () => {
    const db = getDb();
    const note = input.note?.trim() || null;
    const now = new Date().toISOString();
    if (input.kind === "update") {
      if (!input.productId) fail("수정할 상품을 골라 주세요.");
      const product = (await db.select(supplierProductColumns).from(products)
        .where(and(eq(products.id, input.productId), eq(products.supplierName, context.supplier.name), sql`${products.deletedAt} IS NULL`))
        .limit(1))[0];
      if (!product) fail("내 상품이 아니거나 찾을 수 없는 상품이에요.", 404);
      const snapshot = pickFields(product as unknown as Record<string, unknown>, SUPPLIER_UPDATE_FIELDS);
      const requested = tidyChanges(pickFields(input.changes as Record<string, unknown>, SUPPLIER_UPDATE_FIELDS), snapshot);
      const changes: SupplierProductChanges = {};
      for (const field of SUPPLIER_UPDATE_FIELDS) {
        if (field in requested && !sameValue(requested[field], snapshot[field])) Object.assign(changes, { [field]: requested[field] });
      }
      if (Object.keys(changes).length === 0) fail("바뀐 내용이 없어요. 바꿀 값을 고친 뒤 보내 주세요.");
      // 같은 상품에 승인 대기 중인 요청이 있으면 새 내용으로 바꿉니다(요청이 쌓이지 않게).
      const existing = (await db.select().from(supplierRequests)
        .where(and(eq(supplierRequests.supplierId, context.supplier.id), eq(supplierRequests.productId, product.id), eq(supplierRequests.status, "pending")))
        .limit(1))[0];
      if (existing) {
        await db.update(supplierRequests).set({
          changes: JSON.stringify(changes),
          snapshot: JSON.stringify(snapshot),
          productName: product.name,
          note,
          updatedAt: now
        }).where(eq(supplierRequests.id, existing.id));
        const row = (await db.select().from(supplierRequests).where(eq(supplierRequests.id, existing.id)).limit(1))[0];
        return { request: requestView(row), replaced: true };
      }
      const id = crypto.randomUUID();
      await db.insert(supplierRequests).values({
        id,
        supplierId: context.supplier.id,
        supplierName: context.supplier.name,
        productId: product.id,
        productName: product.name,
        kind: "update",
        status: "pending",
        changes: JSON.stringify(changes),
        snapshot: JSON.stringify(snapshot),
        note,
        createdAt: now,
        updatedAt: now
      });
      const row = (await db.select().from(supplierRequests).where(eq(supplierRequests.id, id)).limit(1))[0];
      console.info(`[supplier] update request ${id} from supplier ${context.supplier.id}`);
      return { request: requestView(row), replaced: false };
    }

    const changes = tidyChanges(pickFields(input.changes as Record<string, unknown>, SUPPLIER_CREATE_FIELDS), {});
    if (!changes.name) fail("상품명을 입력해 주세요.");
    if (typeof changes.costPrice !== "number" || changes.costPrice <= 0) fail("공급가를 입력해 주세요.");
    changes.shippingType = changes.shippingType === "overseas" ? "overseas" : "domestic";
    if (changes.categoryId) {
      const category = (await db.select({ id: categories.id }).from(categories).where(eq(categories.id, changes.categoryId)).limit(1))[0];
      if (!category) changes.categoryId = null;
    }
    const id = crypto.randomUUID();
    await db.insert(supplierRequests).values({
      id,
      supplierId: context.supplier.id,
      supplierName: context.supplier.name,
      productId: null,
      productName: changes.name,
      kind: "create",
      status: "pending",
      changes: JSON.stringify(changes),
      snapshot: null,
      note,
      createdAt: now,
      updatedAt: now
    });
    const row = (await db.select().from(supplierRequests).where(eq(supplierRequests.id, id)).limit(1))[0];
    console.info(`[supplier] create request ${id} from supplier ${context.supplier.id}`);
    return { request: requestView(row), replaced: false };
  });
}

export async function cancelSupplierRequest(context: SupplierContext, id: string) {
  return guarded(async () => {
    const db = getDb();
    const row = (await db.select().from(supplierRequests).where(and(eq(supplierRequests.id, id), eq(supplierRequests.supplierId, context.supplier.id))).limit(1))[0];
    if (!row) fail("요청을 찾을 수 없어요.", 404);
    if (row.status !== "pending") fail("이미 처리된 요청은 취소할 수 없어요.", 409);
    await db.update(supplierRequests).set({ status: "cancelled", updatedAt: new Date().toISOString() }).where(eq(supplierRequests.id, id));
    return { id, status: "cancelled" as const };
  });
}

export async function listSupplierRequests(context: SupplierContext) {
  return guarded(async () => {
    const rows = await getDb().select().from(supplierRequests)
      .where(eq(supplierRequests.supplierId, context.supplier.id))
      .orderBy(desc(supplierRequests.updatedAt))
      .limit(300);
    return { requests: rows.map(requestView) };
  });
}

// ── 관리자: 변경 요청 처리 ──────────────────────────────────────────────
const requestStatuses: SupplierRequestStatus[] = ["pending", "approved", "rejected", "cancelled"];

export async function pendingSupplierRequestCount() {
  try {
    const rows = await getDb().select({ count: sql<number>`count(*)` }).from(supplierRequests).where(eq(supplierRequests.status, "pending"));
    return { pending: Number(rows[0]?.count ?? 0), portalReady: true };
  } catch (error) {
    if (!isMissingSupplierTable(error)) throw error;
    return { pending: 0, portalReady: false };
  }
}

// 공급사 품절 요청 알림(2026-12-29 관리자 요청 "공급사가 상품 품절을 올리면 마스터 쪽에 알림이 울리고 두고푸드 팀이 바로 품절 처리"):
// 승인 대기 중인 수정 요청 가운데 판매 상태를 '품절'로 바꾸려는 것만 셉니다(재입고 요청·신규 등록은 빼고, 같은 요청에 다른 칸 변경이 함께 있어도 셈).
// 관리자 화면 오른쪽 아래 알림 창(supplier-soldout-alert.tsx)이 최근 3건을 보여 줍니다 — 언제 = 품절을 요청한 때(같은 상품의 대기 요청을 고쳐 보내면 그때).
// 메뉴 숫자를 그리는 요약 API에 붙으므로 어떤 오류에도 0으로 돌아가 다른 숫자를 막지 않습니다.
export type SupplierSoldOutBrief = { id: string; supplierName: string; productName: string; requestedAt: string; withOtherChanges: boolean };
export async function pendingSoldOutRequests(limit = 3): Promise<{ soldOut: number; soldOutLatest: SupplierSoldOutBrief[] }> {
  try {
    const db = getDb();
    const where = and(
      eq(supplierRequests.kind, "update"),
      eq(supplierRequests.status, "pending"),
      sql`(CASE WHEN json_valid(${supplierRequests.changes}) THEN json_extract(${supplierRequests.changes}, '$.isSoldOut') END) = 1`
    );
    const [countRows, rows] = await Promise.all([
      db.select({ count: sql<number>`count(*)` }).from(supplierRequests).where(where),
      db.select({ id: supplierRequests.id, supplierName: supplierRequests.supplierName, productName: supplierRequests.productName, changes: supplierRequests.changes, updatedAt: supplierRequests.updatedAt })
        .from(supplierRequests).where(where).orderBy(desc(supplierRequests.updatedAt)).limit(limit)
    ]);
    return {
      soldOut: Number(countRows[0]?.count ?? 0),
      soldOutLatest: rows.map((row) => {
        const changes = parseJson<unknown>(row.changes, {});
        const fields = changes && typeof changes === "object" ? Object.keys(changes) : [];
        return { id: row.id, supplierName: row.supplierName, productName: row.productName, requestedAt: row.updatedAt, withOtherChanges: fields.some((field) => field !== "isSoldOut") };
      })
    };
  } catch (error) {
    if (!isMissingSupplierTable(error)) console.warn(`[supplier] sold-out summary failed ${error instanceof Error ? error.name : "unknown"}`);
    return { soldOut: 0, soldOutLatest: [] };
  }
}

export async function listAdminSupplierRequests(status: SupplierRequestStatus | "all") {
  return guarded(async () => {
    const db = getDb();
    const where = status === "all" ? undefined : eq(supplierRequests.status, status);
    const rows = await db.select().from(supplierRequests).where(where).orderBy(desc(supplierRequests.createdAt)).limit(500);
    const countRows = await db.select({ status: supplierRequests.status, count: sql<number>`count(*)` }).from(supplierRequests).groupBy(supplierRequests.status);
    const counts = Object.fromEntries(requestStatuses.map((key) => [key, 0])) as Record<SupplierRequestStatus, number>;
    for (const row of countRows) if (requestStatuses.includes(row.status)) counts[row.status] = Number(row.count);
    const productIds = [...new Set(rows.map((row) => row.productId).filter((id): id is string => Boolean(id)))];
    const currentRows = productIds.length === 0 ? [] : await db.select({
      id: products.id,
      productCode: products.productCode,
      name: products.name,
      imageUrl: products.imageUrl,
      costPrice: products.costPrice,
      aPrice: products.aPrice,
      generalPrice: products.generalPrice,
      salePrice: products.salePrice,
      salePriceMode: products.salePriceMode,
      categoryId: products.categoryId,
      isVisible: products.isVisible,
      isSoldOut: products.isSoldOut,
      deletedAt: products.deletedAt
    }).from(products).where(inArray(products.id, productIds));
    const current = new Map(currentRows.map((row) => [row.id, row]));
    const categoryRows = await db.select({ id: categories.id, name: categories.name, shippingType: categories.shippingType, isActive: categories.isActive, sortOrder: categories.sortOrder })
      .from(categories).orderBy(asc(categories.sortOrder));
    const policyRows = await db.select({ id: shippingPolicies.id, name: shippingPolicies.name, shippingType: shippingPolicies.shippingType, isActive: shippingPolicies.isActive })
      .from(shippingPolicies).where(eq(shippingPolicies.isActive, true)).orderBy(asc(shippingPolicies.sortOrder));
    // 신규 등록 요청의 공급사(지금 이름)마다 발주오라와 연결된 상품 수 — 검토 창 '발주오라 신규 등록' 안내(2026-12-24)
    const createSupplierIds = [...new Set(rows.filter((row) => row.kind === "create").map((row) => row.supplierId))];
    const supplierNameRows = createSupplierIds.length === 0 ? [] : await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, createSupplierIds));
    const supplierNameOf = new Map(supplierNameRows.map((row) => [row.id, row.name]));
    const linkedCounts = await baljuoraLinkedBySupplier(supplierNameRows.map((row) => row.name));
    const baljuoraOf = (row: SupplierRequest) => {
      if (row.kind !== "create") return null;
      const name = (supplierNameOf.get(row.supplierId) ?? row.supplierName).trim();
      return { supplierName: name, linked: linkedCounts.get(name) ?? 0 };
    };
    return {
      requests: rows.map((row) => ({ ...requestView(row), current: row.productId ? current.get(row.productId) ?? null : null, baljuora: baljuoraOf(row) })),
      counts,
      categories: categoryRows,
      shippingPolicies: policyRows
    };
  });
}

function productToInput(product: Product, options: ProductOption[]): ProductInput {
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
    isSeasonEnded: product.isSeasonEnded,
    options: options.map((option) => ({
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

export type ApproveInput = {
  // 수정 요청: 승인하면서 두고푸드 판매가를 함께 고칠 수 있습니다(비우면 지금 값 그대로)
  aPrice?: number | null;
  generalPrice?: number | null;
  costPrice?: number | null;
  // 신규 등록 요청: 카테고리·수강생 단가·일반공급가는 꼭 필요합니다. 상품코드는 비우면 서버가 만듭니다(2026-12-24, `newSupplierProductCode`).
  productCode?: string | null;
  categoryId?: string | null;
  shippingType?: "domestic" | "overseas" | null;
  shippingPolicyId?: string | null;
  isVisible?: boolean;
  note?: string | null;
};

function applyChanges(input: ProductInput, changes: SupplierProductChanges) {
  const next = { ...input };
  for (const field of SUPPLIER_UPDATE_FIELDS) {
    if (!(field in changes)) continue;
    const value = changes[field];
    switch (field) {
      case "name": if (typeof value === "string" && value.trim()) next.name = value.trim(); break;
      case "imageUrl": next.imageUrl = (value as string | null) || null; break;
      case "origin": next.origin = (value as string | null) || null; break;
      case "costPrice": if (typeof value === "number") next.costPrice = value; break;
      case "salePriceMode": next.salePriceMode = value === "fixed" ? "fixed" : "autonomous"; break;
      case "salePrice": next.salePrice = typeof value === "number" ? value : null; break;
      case "isAlwaysOnSale": next.isAlwaysOnSale = Boolean(value); break;
      case "saleStartMonth": next.saleStartMonth = typeof value === "number" ? value : null; break;
      case "saleEndMonth": next.saleEndMonth = typeof value === "number" ? value : null; break;
      case "isSoldOut": next.isSoldOut = Boolean(value); break;
    }
  }
  if (next.salePriceMode === "autonomous") next.salePrice = null;
  return next;
}

// 공급사 신규 등록 승인 때 상품코드를 비워 두면 만드는 코드(2026-12-24 관리자 요청 "상품코드는 임시로 생성 → 승인하면 마스터 상품 등록
// → 동기화하면 발주오라 신규 상품"). 발주오라가 만드는 상품코드와 같은 모양(PD + 지금 시각 ms 13자리)이고, 지운 상품을 포함해
// DB센터에 같은 코드가 있으면 1ms씩 뒤로 옮겨 겹치지 않게 합니다. 상품 동기화의 신규 등록이 이 코드를 발주오라 상품코드로 그대로
// 보내므로(책갈피 buildCreateBody) 두 사이트가 같은 코드로 1:1 연결됩니다.
export async function newSupplierProductCode(now = Date.now()) {
  const db = getDb();
  for (let step = 0; step < 50; step += 1) {
    const code = `PD${now + step}`;
    const taken = await db.select({ id: products.id }).from(products).where(sql`upper(${products.productCode}) = ${code}`).limit(1);
    if (!taken[0]) return code;
  }
  fail("상품코드를 만들지 못했어요. 상품코드를 직접 넣어 주세요.", 409);
}

// 공급사마다 발주오라 상품과 연결된 DB센터 상품 수(지운 상품 제외, 비교로 이어진 연결만 — baljuora-sync `linkState`와 같은 기준).
// 상품 동기화는 같은 매입처의 연결 상품을 복사해 신규 등록하므로, 0이면 그 공급사 상품은 '새 매입처 상품'으로 빠집니다.
export async function baljuoraLinkedBySupplier(names: string[]) {
  const wanted = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  const counts = new Map<string, number>(wanted.map((name) => [name, 0]));
  if (wanted.length === 0) return counts;
  try {
    const rows = await getDb()
      .select({ supplierName: products.supplierName, count: sql<number>`count(distinct ${products.id})` })
      .from(products)
      .innerJoin(externalProductLinks, and(eq(externalProductLinks.productId, products.id), eq(externalProductLinks.provider, "baljuora")))
      .where(and(
        sql`${products.deletedAt} IS NULL`,
        inArray(sql`trim(${products.supplierName})`, wanted),
        sql`json_valid(${externalProductLinks.rawSnapshot}) AND json_type(${externalProductLinks.rawSnapshot}, '$.snapshot.id') = 'text'`
      ))
      .groupBy(sql`trim(${products.supplierName})`);
    for (const row of rows) counts.set(String(row.supplierName ?? "").trim(), Number(row.count ?? 0));
  } catch (error) {
    console.warn("[supplier] baljuora link count failed", error instanceof Error ? error.message : error);
  }
  return counts;
}

export async function approveSupplierRequest(id: string, input: ApproveInput, reviewer: string) {
  return guarded(async () => {
    const db = getDb();
    const request = (await db.select().from(supplierRequests).where(eq(supplierRequests.id, id)).limit(1))[0];
    if (!request) fail("요청을 찾을 수 없어요.", 404);
    if (request.status !== "pending") fail("이미 처리된 요청이에요.", 409);
    const changes = parseJson<SupplierProductChanges>(request.changes, {});
    const changedBy = `${reviewer} · 공급사 요청(${request.supplierName})`;
    let productId = request.productId;
    let createdProduct: { id: string; productCode: string | null; name: string; supplierName: string | null; isVisible: boolean } | null = null;
    if (request.kind === "update") {
      if (!request.productId) fail("요청에 상품이 없어요.");
      const product = (await db.select().from(products).where(and(eq(products.id, request.productId), sql`${products.deletedAt} IS NULL`)).limit(1))[0];
      if (!product) fail("삭제되었거나 찾을 수 없는 상품이에요. 요청을 반려해 주세요.", 404);
      const options = await db.select().from(productOptions).where(eq(productOptions.productId, product.id)).orderBy(asc(productOptions.sortOrder));
      const next = applyChanges(productToInput(product, options), changes);
      if (typeof input.costPrice === "number") next.costPrice = input.costPrice;
      if (typeof input.aPrice === "number") next.aPrice = input.aPrice;
      if (typeof input.generalPrice === "number") next.generalPrice = input.generalPrice;
      await updateProduct(product.id, next, changedBy);
    } else {
      const categoryId = input.categoryId || changes.categoryId;
      if (!categoryId) fail("승인하려면 카테고리를 골라 주세요.");
      if (!(typeof input.aPrice === "number" && input.aPrice > 0) || !(typeof input.generalPrice === "number" && input.generalPrice > 0)) fail("승인하려면 수강생 단가와 일반공급가를 넣어 주세요.");
      // 상품코드는 비워 두면 만듭니다(관리자가 넣으면 그 코드 — 같은 코드가 있으면 createProduct가 409로 알림).
      const productCode = input.productCode?.trim() || await newSupplierProductCode();
      const supplier = (await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, request.supplierId)).limit(1))[0];
      const costPrice = typeof input.costPrice === "number" ? input.costPrice : changes.costPrice ?? 0;
      const created = await createProduct({
        productCode,
        name: changes.name || request.productName,
        imageUrl: changes.imageUrl ?? null,
        origin: changes.origin ?? null,
        supplierName: supplier?.name ?? request.supplierName,
        costPrice,
        aPrice: input.aPrice,
        generalPrice: input.generalPrice,
        salePrice: changes.salePriceMode === "fixed" ? changes.salePrice ?? null : null,
        salePriceMode: changes.salePriceMode === "fixed" ? "fixed" : "autonomous",
        saleStartMonth: changes.isAlwaysOnSale ? null : changes.saleStartMonth ?? null,
        saleEndMonth: changes.isAlwaysOnSale ? null : changes.saleEndMonth ?? null,
        isAlwaysOnSale: Boolean(changes.isAlwaysOnSale),
        shippingType: input.shippingType ?? changes.shippingType ?? "domestic",
        shippingPolicyId: input.shippingPolicyId || null,
        categoryId,
        notes: changes.description ? `[공급사 설명] ${changes.description}` : null,
        isVisible: input.isVisible ?? true,
        isSoldOut: Boolean(changes.isSoldOut)
      });
      productId = created.id;
      createdProduct = { id: created.id, productCode: created.productCode, name: created.name, supplierName: created.supplierName, isVisible: created.isVisible };
    }
    const now = new Date().toISOString();
    await db.update(supplierRequests).set({
      status: "approved",
      productId,
      reviewedBy: reviewer,
      reviewedAt: now,
      reviewNote: input.note?.trim() || null,
      updatedAt: now
    }).where(eq(supplierRequests.id, id));
    console.info(`[supplier] request ${id} approved${createdProduct ? ` · new product ${createdProduct.productCode}` : ""}`);
    const row = (await db.select().from(supplierRequests).where(eq(supplierRequests.id, id)).limit(1))[0];
    if (!createdProduct) return { request: requestView(row), product: null };
    // 다음 상품 동기화에서 발주오라 신규 등록이 되는지(같은 매입처 연결 상품이 있어야 그 상품을 복사해 같은 매입처로 등록)
    const linked = createdProduct.supplierName ? (await baljuoraLinkedBySupplier([createdProduct.supplierName])).get(createdProduct.supplierName.trim()) ?? 0 : 0;
    return { request: requestView(row), product: { ...createdProduct, baljuoraLinked: linked } };
  });
}

export async function rejectSupplierRequest(id: string, reason: string | null | undefined, reviewer: string) {
  return guarded(async () => {
    const db = getDb();
    const request = (await db.select().from(supplierRequests).where(eq(supplierRequests.id, id)).limit(1))[0];
    if (!request) fail("요청을 찾을 수 없어요.", 404);
    if (request.status !== "pending") fail("이미 처리된 요청이에요.", 409);
    const now = new Date().toISOString();
    await db.update(supplierRequests).set({
      status: "rejected",
      reviewedBy: reviewer,
      reviewedAt: now,
      reviewNote: reason?.trim() || null,
      updatedAt: now
    }).where(eq(supplierRequests.id, id));
    console.info(`[supplier] request ${id} rejected`);
    const row = (await db.select().from(supplierRequests).where(eq(supplierRequests.id, id)).limit(1))[0];
    return { request: requestView(row) };
  });
}

// ── 판매·정산 ────────────────────────────────────────────────────────────
// 2026-11-25부터 발주오라 판매 줄(정산 장부, services/supplier-settlement.ts)로 계산합니다. 금액은 정산 방식에 따라:
// 판매수수료 = 두고푸드 판매 금액(원가 = 공급가가 같음), 일반 도매 = 원가 × 수량(두고푸드 판매가는 공급사에게 보내지 않음).
type SupplierDay = { date: string; saleAmount: number; saleQuantity: number; returnAmount: number; returnQuantity: number; orderCount: number; netAmount: number; shippingFee: number };

function facingDay(date: string, row: LedgerRow, type: SupplierSettlementSettings["type"]): SupplierDay {
  const amounts = supplierFacingAmounts(row, type);
  return { date, saleAmount: amounts.saleAmount, saleQuantity: row.quantity, returnAmount: amounts.returnAmount, returnQuantity: row.returnQuantity, orderCount: row.orders, netAmount: amounts.netAmount, shippingFee: row.shippingFee };
}

function periodSummary(period: SettlementPeriod, byDay: Map<string, LedgerRow>, settings: SupplierSettlementSettings) {
  const ledger = ledgerBetween(byDay, period.start, period.end);
  const amounts = settlementAmounts(ledger, settings);
  const facing = supplierFacingAmounts(ledger, settings.type);
  return {
    ...period,
    netAmount: facing.netAmount,
    goodsAmount: amounts.goodsAmount,
    shippingFee: amounts.shippingFee,
    payoutAmount: amounts.payoutAmount,
    commission: amounts.commission,
    netIncome: amounts.netIncome,
    costMissing: settings.type === "wholesale" ? ledger.costMissing : 0
  };
}

function payoutRecordKey(period: Pick<SettlementPeriod, "cycle" | "start">) {
  if (period.cycle === "daily") return settlementRecordKey("daily", period.start);
  return period.cycle === "weekly" ? settlementRecordKey("weekly", period.start) : settlementRecordKey("monthly", period.start.slice(0, 7));
}

export async function supplierSettlementSettings(context: SupplierContext): Promise<SupplierSettlementSettings> {
  try {
    const effective = await effectiveSettlementFor(context.supplier.id);
    return { type: effective.type, commissionRate: effective.commissionRate, cycle: effective.cycle, weekStart: weekStartOfValue(effective.weekStart) };
  } catch {
    return { type: "commission", commissionRate: context.account.commissionRate, cycle: settlementCycleOf(context.account.settlementCycle, "monthly"), weekStart: "mon" };
  }
}

export async function getSupplierSalesMonth(context: SupplierContext, month: string, today = seoulDateKey(), knownSettings?: SupplierSettlementSettings) {
  return guarded(async () => {
    const settings = knownSettings ?? await supplierSettlementSettings(context);
    const { start, end } = monthRange(month);
    const { cycle, commissionRate: rate, type } = settings;
    // 주 정산 기간: 월~일(기본) · 화~월(2026-12-02)
    const weekStart = weekStartOfValue(settings.weekStart);
    const supplierName = context.supplier.name;
    // 입금일 표시를 위해 지난달 판매분과, 주 정산이면 이 달에 걸친 주 전체를 함께 읽습니다.
    const rangeStart = addDays(start, -40);
    const rangeEnd = addDays(end, 7);
    const [byDay, productRows] = await Promise.all([
      supplierLedgerByDay(supplierName, rangeStart, rangeEnd),
      supplierLedgerByProduct(supplierName, start, end)
    ]);

    // 정산서 기간(2026-12-07): 판매 날짜를 직접 정한 정산서가 있으면 그 정산은 정산서 날짜(앞 정산서가 빠뜨린 날 포함)로 셈
    const statements = await loadStatementIndex();
    const ownership = statements.ownership(supplierName, settings);
    const spanCache = new Map<string, RecordSpan | null>();
    const spanOf = (period: SettlementPeriod) => {
      if (!ownership) return null;
      const key = payoutRecordKey(period);
      if (!spanCache.has(key)) spanCache.set(key, recordSpanOf(statements, settings, supplierName, key));
      return spanCache.get(key) ?? null;
    };
    const days = [...byDay.entries()]
      .filter(([date]) => date >= start && date <= end)
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([date, row]) => facingDay(date, row, type));

    const ranking = productRows.map((row) => {
      const facing = supplierFacingAmounts(row, type);
      return {
        productId: row.productId,
        productCode: row.productCode,
        productName: row.productName,
        imageUrl: row.imageUrl,
        quantity: row.quantity,
        amount: facing.saleAmount,
        returnQuantity: row.returnQuantity,
        returnAmount: facing.returnAmount,
        netAmount: facing.netAmount,
        netQuantity: row.netQuantity
      };
    }).filter((item) => item.quantity > 0)
      .sort((first, second) => second.netAmount - first.netAmount || second.netQuantity - first.netQuantity || first.productName.localeCompare(second.productName, "ko"));

    const monthLedger = ledgerBetween(byDay, start, end);
    const monthFacing = supplierFacingAmounts(monthLedger, type);
    const monthAmounts = settlementAmounts(monthLedger, settings);
    const totals = {
      saleAmount: monthFacing.saleAmount,
      saleQuantity: monthLedger.quantity,
      returnAmount: monthFacing.returnAmount,
      returnQuantity: monthLedger.returnQuantity,
      orderCount: days.reduce((sum, day) => sum + day.orderCount, 0),
      netAmount: monthFacing.netAmount,
      goodsAmount: monthAmounts.goodsAmount,
      shippingFee: monthAmounts.shippingFee,
      payoutAmount: monthAmounts.payoutAmount,
      commission: monthAmounts.commission,
      netIncome: monthAmounts.netIncome,
      costMissing: type === "wholesale" ? monthLedger.costMissing : 0
    };

    // 이 달 판매분이 들어가는 정산(월 정산 1번, 주 정산은 이 달에 걸친 주마다, 매일 정산은 날마다 — 아래에서 판매·기록이 있는 날만 남김)
    const periods: SettlementPeriod[] = [];
    if (cycle === "monthly") {
      periods.push(settlementPeriodFor(start, cycle));
    } else {
      for (let cursor = settlementPeriodFor(start, cycle, weekStart); cursor.start <= end; cursor = settlementPeriodFor(addDays(cursor.end, 1), cycle, weekStart)) periods.push(cursor);
    }
    // 이 달 달력에 찍을 입금일(지난 기간 판매분 포함)
    const payoutPeriods: SettlementPeriod[] = [];
    if (cycle === "monthly") {
      payoutPeriods.push(settlementPeriodFor(addDays(start, -1), cycle));
    } else {
      for (let cursor = settlementPeriodFor(addDays(start, -7), cycle, weekStart); cursor.payoutStart <= end; cursor = settlementPeriodFor(addDays(cursor.end, 1), cycle, weekStart)) {
        if (cursor.payoutStart >= start) payoutPeriods.push(cursor);
      }
    }
    // 정산 시작일(2026-11-01) 전에 끝나는 기간은 정산·입금 일정에 넣지 않습니다(정산은 11월 판매분부터).
    const settlementStart = settlementStartDate();
    const afterStart = (period: SettlementPeriod) => period.end >= settlementStart;
    periods.splice(0, periods.length, ...periods.filter(afterStart));
    payoutPeriods.splice(0, payoutPeriods.length, ...payoutPeriods.filter(afterStart));
    // 판매 수수료(판매수수료 방식만): 이 달 판매분(다음 달 1~3일)과 지난달 판매분(이 달 1~3일) — 정산 시작 달부터
    const feeMonths = type === "commission" ? [nextMonthKey(month, -1), month].filter((feeMonth) => monthRange(feeMonth).end >= settlementStart) : [];
    const records = await settlementRecords([
      ...periods.map(payoutRecordKey),
      ...payoutPeriods.map(payoutRecordKey),
      ...feeMonths.map((feeMonth) => settlementRecordKey("fee", feeMonth)),
      ...feeMonths.map((feeMonth) => feeInvoiceKey(feeMonth)),
      ...feeMonths
    ], supplierName);
    // 수수료에 부가세가 들어 있는지(두고푸드 세금계산서 설정, 기본 포함): 공급사가 보낼 금액 = 포함이면 수수료, 별도면 수수료 + 부가세
    const vatIncluded = feeMonths.length > 0 ? (await getHometaxSettings()).commissionVatIncluded : true;
    const recordOf = (key: string) => records.get(`${supplierName}|${key}`);
    // 지급 완료 때 두고푸드가 적은 실제 입금액(2026-11-30) — 입금 완료 기간은 그 금액을 보여 줍니다.
    const payoutKeys = [...periods.map(payoutRecordKey), ...payoutPeriods.map(payoutRecordKey)];
    const [paidInfos, goodsInvoices] = await Promise.all([readPaidInfos(payoutKeys), readGoodsInvoices(payoutKeys)]);
    const payoutStateOf = (key: string) => forSupplier(payoutState(recordOf(key), paidInfos.get(`${supplierName}|${key}`) ?? null));
    // 매일 정산: 판매(취소·반품 포함)나 지급 기록이 있는 날만 정산·입금 일정에 남깁니다(빈 날 30줄이 생기지 않게).
    const activePeriod = (period: SettlementPeriod) => cycle !== "daily"
      || ledgerHasActivity(ledgerBetween(byDay, period.start, period.end))
      || Boolean(recordOf(payoutRecordKey(period)));
    // 정산서 날짜가 읽은 범위 밖이면 더 읽음(정산서는 길어도 92일)
    const spanDays = [...periods, ...payoutPeriods].flatMap((period) => spanOf(period)?.days ?? []);
    const outside = spanDays.filter((day) => day < rangeStart || day > rangeEnd).sort();
    if (outside.length > 0) {
      const extra = await supplierLedgerByDay(supplierName, outside[0], outside[outside.length - 1]);
      for (const [date, row] of extra) if (!byDay.has(date)) byDay.set(date, row);
    }
    // 정산 하나의 요약: 정산서가 있으면 그 날짜만 더하고 기간·입금일은 정산서 것으로
    const summaryOf = (period: SettlementPeriod) => {
      const span = spanOf(period);
      if (!span) return { ...periodSummary(period, byDay, settings), extraDays: [] as string[], statement: null as { from: string; to: string } | null };
      const wanted = new Set(span.days);
      const owned = new Map([...byDay].filter(([date]) => wanted.has(date)));
      const first = span.days[0] ?? span.start;
      const last = span.days[span.days.length - 1] ?? span.end;
      const summary = periodSummary({ ...period, start: first, end: last }, owned, settings);
      return { ...summary, start: span.start, end: span.end, payoutStart: span.payoutFrom, payoutEnd: span.payoutTo, extraDays: span.extraDays, statement: span.statement ? { from: span.statement.from, to: span.statement.to } : null };
    };
    const shownPeriods = periods.filter((period) => (spanOf(period) ? (spanOf(period)?.days.length ?? 0) > 0 || Boolean(spanOf(period)?.statement) : activePeriod(period)));
    const shownPayoutPeriods = payoutPeriods.filter((period) => (spanOf(period) ? (spanOf(period)?.days.length ?? 0) > 0 || Boolean(spanOf(period)?.statement) : activePeriod(period)));
    // 정산서마다 판매 수수료 세금계산서로 청구한 날(월 판매 수수료에서 뺌)
    const feeBilled = feeBilledDaysOf(statements).get(supplierName.trim()) ?? null;
    // 지난달은 판매도 기록도 없으면 빼요("0원 · 수수료 청구 전" 줄이 헷갈리지 않게). 이 달 판매분은 늘 보여요.
    const fees = feeMonths.map((feeMonth) => {
      const range = monthRange(feeMonth);
      const billedDays = feeBilled ? [...feeBilled].filter((day) => day >= range.start && day <= range.end) : [];
      const ledger = billedDays.length > 0
        ? sumLedgers([...byDay].filter(([date]) => date >= range.start && date <= range.end && !feeBilled?.has(date)).map(([, row]) => row))
        : feeMonth === month ? monthLedger : ledgerBetween(byDay, range.start, range.end);
      const amounts = settlementAmounts(ledger, settings);
      return {
        month: feeMonth,
        netAmount: amounts.goodsAmount,
        commission: amounts.commission,
        commissionRate: rate,
        ...feeDueRange(feeMonth),
        closed: range.end < today,
        state: forSupplier(feeState(recordOf(settlementRecordKey("fee", feeMonth)), recordOf(feeMonth))),
        // 입금할 금액(부가세 포함/별도 반영)과 두고푸드 세금계산서 발행 상태
        vatIncluded,
        amounts: commissionInvoiceAmounts(amounts.commission, vatIncluded),
        invoice: invoiceState(recordOf(feeInvoiceKey(feeMonth)))
      };
    }).filter((fee) => fee.month === month || fee.netAmount !== 0 || fee.commission !== 0 || fee.state !== null);

    const hasAnySales = monthLedger.quantity > 0 || (await getDb().select({ id: baljuoraSalesLines.id }).from(baljuoraSalesLines)
      .where(sql`trim(coalesce(${baljuoraSalesLines.supplierName}, '')) = ${supplierName.trim()}`).limit(1)).length > 0;
    return {
      month,
      today,
      type,
      cycle,
      commissionRate: rate,
      settings,
      hasAnySales,
      totals,
      days,
      ranking,
      settlements: shownPeriods.map((period) => {
        const state = payoutStateOf(payoutRecordKey(period));
        // 물품 대금 세금계산서(공급사 → 두고푸드): 입금 완료한 기간만 — 발행 대기 · 발행 알림 보냄 · 확인 완료
        return { ...summaryOf(period), state, goodsInvoice: goodsInvoiceView(state, goodsInvoices.get(`${supplierName}|${payoutRecordKey(period)}`) ?? null) };
      }),
      payoutDays: shownPayoutPeriods.map((period) => {
        const summary = summaryOf(period);
        const state = payoutStateOf(payoutRecordKey(period));
        // 입금 완료면 실제로 보낸 금액(적지 않은 예전 기록은 계산한 지급 합계), 아니면 계산한 지급 합계
        const paidAmount = state && state.status !== "pending" && typeof state.paidAmount === "number" ? state.paidAmount : null;
        return { date: summary.payoutStart, endDate: summary.payoutEnd, periodStart: summary.start, periodEnd: summary.end, amount: paidAmount ?? summary.payoutAmount, payoutAmount: summary.payoutAmount, done: summary.payoutEnd < today, state };
      }),
      fees
    };
  });
}

/**
 * 공급사에게 보내는 정산 상태(2026-11-30 관리자 요청 "메모장은 공급사가 안 보이게, 우리 마스터만"):
 * 지급·수수료 기록의 메모는 두고푸드 내부 메모라 공급사 센터 응답에서 뺍니다(금액·상태·입금일은 그대로).
 */
function forSupplier<T extends { memo?: string | null } | null>(state: T): T {
  return state ? { ...state, memo: null } : state;
}

/**
 * 공급사가 '세금계산서 발행했어요'(2026-11-30): 입금 완료한 정산 기간(판매 기간 첫날 start)에 발행 알림을 남깁니다.
 * 승인번호·발행일은 선택. 두고푸드가 이미 확인(발행 완료)한 기간은 그대로 둡니다. 입금 전 기간은 409.
 */
export async function reportSupplierGoodsInvoice(context: SupplierContext, input: { start: string; cycle?: SupplierSettlementCycle | null; approvalNo?: string | null; issuedOn?: string | null }): Promise<GoodsInvoiceView | null> {
  return guarded(async () => {
    if (!isDateKey(input.start)) throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 기간을 확인해 주세요.", 400);
    const approval = cleanApprovalNo(input.approvalNo);
    if (approval.error) throw new DatabaseError("DATABASE_QUERY_FAILED", approval.error, 400);
    if (input.issuedOn && !isDateKey(input.issuedOn)) throw new DatabaseError("DATABASE_QUERY_FAILED", "발행일을 확인해 주세요.", 400);
    // 지급 주기: 화면이 보낸 기간의 주기(정산 방식을 바꾸기 전 기간도) → 없으면 지금 주기
    const settings = await supplierSettlementSettings(context);
    const cycle = input.cycle ?? settings.cycle;
    // 주 정산은 기간 첫날 요일로 월~일/화~월을 가립니다 — 지금 주 정산 기간과 다른 요일은 그 기간에 기록이 있을 때만(바꾸기 전 기간)
    const weekStart = cycle === "weekly" ? weekStartOfPeriod(input.start) : "mon";
    const period = settlementPeriodFor(input.start, cycle, weekStart);
    if (period.start !== input.start) throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 기간을 확인해 주세요.", 400);
    const supplierName = context.supplier.name;
    const key = payoutRecordKey(period);
    const [records, paidInfos, invoices] = await Promise.all([settlementRecords([key], supplierName), readPaidInfos([key]), readGoodsInvoices([key])]);
    if (cycle === "weekly" && weekStart !== weekStartOfValue(settings.weekStart) && !records.has(`${supplierName}|${key}`)) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 기간을 확인해 주세요.", 400);
    }
    const state = payoutState(records.get(`${supplierName}|${key}`), paidInfos.get(`${supplierName}|${key}`) ?? null);
    if (!state || state.status === "pending") throw new DatabaseError("DATABASE_QUERY_FAILED", "두고푸드가 입금한 뒤에 세금계산서 발행을 알려 주세요.", 409);
    const existing = invoices.get(`${supplierName}|${key}`) ?? null;
    if (existing?.status === "confirmed") return goodsInvoiceView(state, existing);
    const info = {
      status: "reported" as const,
      approvalNo: approval.value,
      issuedOn: input.issuedOn || seoulDateKey(),
      reportedAt: new Date().toISOString(),
      reportedBy: "supplier",
      confirmedAt: null,
      confirmedBy: null
    };
    await writeGoodsInvoice(key, supplierName, info);
    console.info(`[supplier-portal] ${period.cycle} ${period.start} goods invoice reported`);
    return goodsInvoiceView(forSupplier(state), info);
  });
}

/**
 * 판매·정산 달력에서 고른 날의 세부내역(2026-11-26 관리자 요청 '세부내역 보기'): 상품·단가별 수량·반품·배송비와 합계.
 * 일반 도매는 공급가(원가) × 수량, 판매수수료는 판매 단가 × 수량. 합계는 달력·날짜 카드와 같은 장부로 계산해 줄을 더한 값과 같습니다.
 */
export async function getSupplierSalesDay(context: SupplierContext, date: string) {
  return guarded(async () => {
    const settings = await supplierSettlementSettings(context);
    const supplierName = context.supplier.name;
    const [lines, byDay] = await Promise.all([
      supplierDayLines(supplierName, date, settings.type),
      supplierLedgerByDay(supplierName, date, date)
    ]);
    const ledger = byDay.get(date) ?? emptyLedgerRow();
    const amounts = settlementAmounts(ledger, settings);
    return {
      date,
      type: settings.type,
      settings,
      // 그날 주문 + 그날 처리한 취소·반품(앞서 주문한 것 포함, 금액 −)
      lines: lines.filter((line) => line.quantity > 0 || line.returnQuantity > 0 || line.netAmount !== 0 || line.shippingFee !== 0),
      totals: {
        ...facingDay(date, ledger, settings.type),
        goodsAmount: amounts.goodsAmount,
        shippingFee: amounts.shippingFee,
        payoutAmount: amounts.payoutAmount,
        costMissing: settings.type === "wholesale" ? ledger.costMissing : 0
      }
    };
  });
}

// ── 판매 현황(2026-12-08 관리자 요청 "판매 현황 공급사 버전 — 처리하는 건 아무것도 없고 공급한 제품이 어떻게 되고 있는지 보여지게만,
// 자기네가 공급한 상품의 판매 내용만") ─────────────────────────────────────────────────────────────────────────
// 주문일 기준(정산은 발주일 기준) · 취소·반품은 처리한 날 · 금액은 정산 방식대로(판매수수료 = 판매 금액, 일반 도매 = 공급가 × 수량 — 두고푸드 판매가는 보내지 않음).
export const SUPPLIER_SALES_STATUS_MAX_DAYS = 92;

export type SupplierSalesStatusDay = { date: string; saleAmount: number; returnAmount: number; netAmount: number; quantity: number; returnQuantity: number; orders: number; lines: number; shippingFee: number };
export type SupplierSalesStatusProduct = { key: string; productName: string; imageUrl: string | null; quantity: number; returnQuantity: number; netQuantity: number; saleAmount: number; returnAmount: number; netAmount: number; lines: number };

export async function getSupplierSalesStatus(context: SupplierContext, from: string, to: string, today = seoulDateKey()) {
  return guarded(async () => {
    const settings = await supplierSettlementSettings(context);
    // 공급사 화면은 정산 시작일 앞 기록을 보여 주지 않아요(판매·정산과 같음)
    const start = from < settlementStartDate() ? settlementStartDate() : from;
    const [ledger, sync] = await Promise.all([
      start <= to ? supplierOrderLedger(context.supplier.name, start, to) : Promise.resolve(null),
      getSalesSyncState().catch(() => null)
    ]);
    const facing = (row: LedgerRow) => supplierFacingAmounts(row, settings.type);
    const total = ledger?.total ?? emptyLedgerRow();
    const totalFacing = facing(total);
    const days: SupplierSalesStatusDay[] = [];
    if (ledger) {
      for (let date = start; date <= to; date = addDays(date, 1)) {
        const row = ledger.byDay.get(date) ?? emptyLedgerRow();
        const amounts = facing(row);
        days.push({ date, saleAmount: amounts.saleAmount, returnAmount: amounts.returnAmount, netAmount: amounts.netAmount, quantity: row.quantity, returnQuantity: row.returnQuantity, orders: row.orders, lines: ledger.linesByDay.get(date) ?? 0, shippingFee: row.shippingFee });
      }
    }
    const products: SupplierSalesStatusProduct[] = (ledger?.byProduct ?? [])
      .filter((row) => ledgerHasActivity(row))
      .map((row) => {
        const amounts = facing(row);
        return { key: row.key, productName: row.productName, imageUrl: row.imageUrl, quantity: row.quantity, returnQuantity: row.returnQuantity, netQuantity: row.netQuantity, saleAmount: amounts.saleAmount, returnAmount: amounts.returnAmount, netAmount: amounts.netAmount, lines: row.lines };
      })
      .sort((first, second) => second.netAmount - first.netAmount || second.netQuantity - first.netQuantity || first.productName.localeCompare(second.productName, "ko"));
    return {
      from: start,
      to,
      today,
      type: settings.type,
      commissionRate: settings.commissionRate,
      // 두고푸드가 주문을 마지막으로 불러온 때(이 숫자의 기준 시각)
      syncedAt: sync?.at ?? null,
      totals: {
        saleAmount: totalFacing.saleAmount,
        returnAmount: totalFacing.returnAmount,
        netAmount: totalFacing.netAmount,
        quantity: total.quantity,
        returnQuantity: total.returnQuantity,
        netQuantity: total.netQuantity,
        orders: total.orders,
        lines: ledger?.lines ?? 0,
        shippingFee: total.shippingFee,
        costMissing: settings.type === "wholesale" ? total.costMissing : 0
      },
      days,
      products: products.slice(0, 10),
      productCount: products.length
    };
  });
}

/**
 * 대시보드 '세금계산서 발행할 것'(2026-11-30): 최근 3달(판매 기간 첫날 기준) 입금 완료 기간 중 물품 대금 세금계산서가
 * 발행 대기·발행 알림(두고푸드 확인 중)인 것 — 최근 기간부터 10개. 금액 = 두고푸드가 실제로 보낸 금액.
 */
async function supplierGoodsInvoiceTodo(supplierName: string, today: string) {
  // 최근 3달(정산 시작일 2026-11-01 전에 끝나는 기간은 빼고) 지급 완료한 기간
  const recent = `${nextMonthKey(today.slice(0, 7), -3)}-01`;
  const paid = (await paidPayoutRecords(supplierName, recent)).filter((entry) => entry.period.end >= settlementStartDate());
  if (paid.length === 0) return [];
  const keys = paid.map((entry) => entry.row.month);
  const [paidInfos, invoices] = await Promise.all([readPaidInfos(keys), readGoodsInvoices(keys)]);
  return paid
    .map(({ row, period }) => {
      const state = payoutState(row, paidInfos.get(`${supplierName}|${row.month}`) ?? null);
      return {
        cycle: period.cycle,
        start: period.start,
        end: period.end,
        payoutStart: period.payoutStart,
        payoutEnd: period.payoutEnd,
        paidOn: state?.paidOn ?? null,
        goodsInvoice: goodsInvoiceView(state, invoices.get(`${supplierName}|${row.month}`) ?? null)
      };
    })
    .filter((item) => item.goodsInvoice !== null && item.goodsInvoice.status !== "confirmed")
    .sort((first, second) => second.start.localeCompare(first.start))
    .slice(0, 10);
}

export async function getSupplierDashboard(context: SupplierContext, today = seoulDateKey()) {
  return guarded(async () => {
    const db = getDb();
    const month = today.slice(0, 7);
    const settings = await supplierSettlementSettings(context);
    const sales = await getSupplierSalesMonth(context, month, today, settings);
    const upcoming = upcomingSettlement(today, settings.cycle, weekStartOfValue(settings.weekStart));
    const upcomingDays = await supplierLedgerByDay(context.supplier.name, upcoming.start, upcoming.end);
    const upcomingKey = payoutRecordKey(upcoming);
    const [upcomingRecords, upcomingPaid, upcomingInvoices] = await Promise.all([settlementRecords([upcomingKey], context.supplier.name), readPaidInfos([upcomingKey]), readGoodsInvoices([upcomingKey])]);
    const upcomingState = forSupplier(payoutState(upcomingRecords.get(`${context.supplier.name}|${upcomingKey}`), upcomingPaid.get(`${context.supplier.name}|${upcomingKey}`) ?? null));
    const upcomingSummary = { ...periodSummary(upcoming, upcomingDays, settings), state: upcomingState, goodsInvoice: goodsInvoiceView(upcomingState, upcomingInvoices.get(`${context.supplier.name}|${upcomingKey}`) ?? null) };
    const productRows = await db.select({ isVisible: products.isVisible, isSoldOut: products.isSoldOut })
      .from(products)
      .where(and(eq(products.supplierName, context.supplier.name), sql`${products.deletedAt} IS NULL`));
    const requestRows = await db.select().from(supplierRequests)
      .where(eq(supplierRequests.supplierId, context.supplier.id))
      .orderBy(desc(supplierRequests.updatedAt))
      .limit(5);
    const pendingRows = await db.select({ count: sql<number>`count(*)` }).from(supplierRequests)
      .where(and(eq(supplierRequests.supplierId, context.supplier.id), eq(supplierRequests.status, "pending")));
    const goodsInvoiceTodo = await supplierGoodsInvoiceTodo(context.supplier.name, today);
    return {
      ...supplierProfile(context),
      settlement: settings,
      today,
      month,
      sales: { totals: sales.totals, ranking: sales.ranking.slice(0, 5), hasAnySales: sales.hasAnySales, days: sales.days, payoutDays: sales.payoutDays },
      upcomingSettlement: upcomingSummary,
      // 입금 완료 · 물품 대금 세금계산서 발행 대기·확인 중(최근 3달)
      goodsInvoiceTodo,
      fees: sales.fees,
      products: {
        total: productRows.length,
        soldOut: productRows.filter((row) => row.isSoldOut).length,
        hidden: productRows.filter((row) => !row.isVisible).length
      },
      requests: { pending: Number(pendingRows[0]?.count ?? 0), recent: requestRows.map(requestView) }
    };
  });
}
