// 출금 대조 '예전 내역 올리기'(2026-12-15 네 번째 요청 "1월부터 쭉 보이게 — 그래야 정산이 정확"). 바로빌 계좌조회는 계좌를 등록한 날의 약 석 달 전
// (하나은행 9월 2일)부터만 통장 내역을 주고 기업은행 계좌는 바로빌에 없어서, 그 전 통장 출금·받은 매입 세금계산서는 엑셀(.xlsx)·CSV를 한 번 올려
// 대조에 넣어요. 칸 읽기는 공용 규칙(packages/shared/src/reconcile-import.ts parseReconcileImport).
//  · 2026-12-16(관리자 "홈택스에서 바로 받은 매입 세금계산서 — xls로 업로드 가능하게"): 예전 엑셀(.xls · BIFF8)도 그대로(services/xls-grid.ts) ·
//    같은 종류 파일 여러 개를 한 번에(홈택스는 석 달씩 받아서 1년이면 4~5개) — 파일끼리 겹친 줄(같은 승인번호 · 같은 출금)은 한 번만
//  · 미리보기(apply 없음): 새로 넣을 줄 · 이미 있는 줄(바로빌로 가져왔거나 전에 올린 것) · 건너뛴 줄 · 기간 · 계좌·발행처마다 수
//  · 넣기(apply): 통장 출금은 bank_transactions(id "file:<올린 기록>:<번호>", 입출금내역 키 "file:<올린 기록>", 받는 분 → remark1, 거래 내용 → remark2),
//    세금계산서는 purchase_tax_invoices(승인번호 영문·숫자 24자리 '-' 없이 — 끝 8자리에 영문이 섞일 수 있음). 계좌번호 전체는 저장하지 않고 열쇠(SHA-256 앞 16자리)·끝 4자리만.
//  · 같은 출금: 같은 날 · 같은 금액 · 같은 계좌 끝 4자리 · 시각 2분 안(바로빌 줄과 겹치면 바로빌 줄을 남김 — 읽을 때도 한 번 더 걸러 냄)
//  · 2026-12-16(관리자 "그 달 총 입금금액 · 총 출금금액"): 통장 파일의 입금 줄도 넣음(id "file:<올린 기록>:i<번호>", direction "in" — 출금 대조에는
//    쓰지 않고 달마다 대조 판 '총 입금'에만). 같은 입금은 출금과 같은 규칙으로 한 번만. 그 전에 올린 기록은 출금만 들어 있어(기록에 deposits 없음)
//    같은 파일을 다시 올리면 출금은 '이미 있음'으로 건너뛰고 입금만 들어감
//  · 올린 기록(최근 10개, baljuora_sync_store "purchase_reconcile_imports") · 기록마다 지우기(통장 줄은 그 기록 id로, 세금계산서는 그때 넣고
//    바로빌이 그 뒤 고치지 않은 것만)
//  · 기록(console)에는 건수·날짜만(금액·이름·계좌번호 없음)
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { and, eq, gte, inArray, like, lte, sql } from "drizzle-orm";
import {
  IMPORTED_BANK_PREFIX,
  RECONCILE_IMPORT_MAX_BYTES,
  RECONCILE_IMPORT_MAX_FILES,
  RECONCILE_IMPORT_MAX_ROWS,
  RECONCILE_IMPORT_MAX_TOTAL_BYTES,
  parseReconcileImport,
  sameBankMovement,
  type ImportBankRow,
  type ImportInvoiceRow,
  type ReconcileImportKind,
  type ReconcileImportRecord,
  type ReconcileImportView
} from "@repo/shared/reconcile-import";
import { RECONCILE_START_DATE, addDays, approvalKey } from "@repo/shared/purchase-reconcile";
import { formatTaxBusinessNumber } from "@repo/shared/tax-invoice-records";
import { DatabaseError, getDb } from "../_core/db";
import { bankTransactions, purchaseTaxInvoices } from "../db/schema";
import { getHometaxSettings } from "./baljuora-sales";
import { readSyncStore, writeSyncStore } from "./baljuora-sync";
import { barobillEnv } from "./barobill";
import { RECONCILE_IMPORTS_KEY, bankAccountKey, purchaseReconcileReady } from "./purchase-reconcile";
import { XlsReadError, xlsSheets } from "./xls-grid";

export { RECONCILE_IMPORTS_KEY };
const IMPORTS_KEEP = 10;

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

// ── 파일 → 칸 글자 ─────────────────────────────────────────────────────────────

const pad = (value: number) => String(value).padStart(2, "0");

/** 엑셀 날짜 칸(ExcelJS는 엑셀에 적힌 날짜·시각을 UTC로 줌) → "YYYY-MM-DD HH:MM:SS" */
function dateCellText(value: Date) {
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())} ${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}`;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return dateCellText(value);
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map((part) => part.text).join("").trim();
    if ("text" in value) return String(value.text ?? "").trim();
    if ("result" in value) return value.result instanceof Date ? dateCellText(value.result) : String(value.result ?? "").trim();
    if ("error" in value) return "";
  }
  return String(value).trim();
}

/** 따옴표·쉼표를 지키는 CSV 읽기 */
export function csvGrid(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (rows.length > RECONCILE_IMPORT_MAX_ROWS + 30) break;
    } else field += char;
  }
  if (field || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function decodeText(bytes: Uint8Array) {
  const utf8 = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
  // 한글 엑셀이 '쉼표로 구분'으로 저장하면 EUC-KR(CP949)일 수 있어요
  if ((utf8.match(/\uFFFD/g) ?? []).length > 3) {
    try {
      return new TextDecoder("euc-kr").decode(bytes);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

const isZip = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
const isOldExcel = (bytes: Uint8Array) => bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

/** 예전 엑셀(.xls) — 칸 이름을 찾을 수 있는 첫 시트(보이는 시트 먼저 · 홈택스 목록은 '세금계산서' 시트 다음에 '품목' 시트) */
function xlsGrid(bytes: Uint8Array): string[][] {
  let sheets: ReturnType<typeof xlsSheets>;
  try {
    sheets = xlsSheets(bytes, { maxRows: RECONCILE_IMPORT_MAX_ROWS + 30, maxCols: 60 });
  } catch (error) {
    fail(error instanceof XlsReadError ? error.message : "엑셀 파일(.xls)을 열지 못했어요. 파일이 손상되지 않았는지 확인해 주세요.");
  }
  for (const sheet of sheets) if (parseReconcileImport(sheet.grid).kind) return sheet.grid;
  return sheets[0]?.grid ?? [];
}

export async function fileGrid(bytes: Uint8Array, fileName: string): Promise<string[][]> {
  if (isOldExcel(bytes)) return xlsGrid(bytes);
  if (!isZip(bytes)) {
    if (/\.(xlsx|xlsm)$/i.test(fileName)) fail("엑셀 파일을 열지 못했어요. 파일이 손상되지 않았는지 확인해 주세요.");
    return csvGrid(decodeText(bytes));
  }
  const workbook = new ExcelJS.Workbook();
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    fail("엑셀 파일을 열지 못했어요. .xlsx · .xls 또는 .csv 파일인지 확인해 주세요.");
  }
  // 칸 이름을 찾을 수 있는 첫 시트(통장·세금계산서 순서 상관없이)
  for (const sheet of workbook.worksheets) {
    const grid: string[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      if (number > RECONCILE_IMPORT_MAX_ROWS + 30) return;
      const values: string[] = [];
      for (let column = 1; column <= Math.min(row.cellCount, 60); column += 1) values.push(cellText(row.getCell(column).value));
      grid[number - 1] = values;
    });
    const filled = Array.from({ length: grid.length }, (_, index) => grid[index] ?? []);
    if (parseReconcileImport(filled).kind) return filled;
  }
  return [];
}

// ── 올린 기록 ────────────────────────────────────────────────────────────────

type StoredRecord = ReconcileImportRecord & { env: string; keys?: string[] };

async function readRecords(): Promise<StoredRecord[]> {
  const stored = await readSyncStore<unknown>(RECONCILE_IMPORTS_KEY, []);
  return Array.isArray(stored) ? (stored.filter((item) => item && typeof item === "object" && typeof (item as StoredRecord).id === "string") as StoredRecord[]) : [];
}

const publicRecord = (record: StoredRecord): ReconcileImportRecord => ({
  id: record.id,
  kind: record.kind,
  at: record.at,
  by: record.by ?? null,
  rows: record.rows,
  amount: record.amount,
  from: record.from ?? null,
  to: record.to ?? null,
  removedAt: record.removedAt ?? null,
  files: record.files ?? 1,
  ...(record.kind === "bank" && record.deposits !== undefined ? { deposits: record.deposits, depositAmount: record.depositAmount ?? 0 } : {})
});

export async function listReconcileImports(): Promise<ReconcileImportRecord[]> {
  const env = barobillEnv();
  return (await readRecords()).filter((record) => record.env === env).map(publicRecord);
}

// ── 미리보기 · 넣기 ───────────────────────────────────────────────────────────

const accountKeyOf = (row: ImportBankRow) => (row.account ? bankAccountKey(row.account) : row.accountTail ? `tail:${row.accountTail}` : "file");
const accountLabel = (bankName: string | null, tail: string) => [bankName ?? "계좌", tail ? `끝 ${tail}` : "계좌번호 없음"].join(" ");

function rangeOf(dates: string[]) {
  const sorted = [...dates].sort();
  return { from: sorted[0] ?? null, to: sorted[sorted.length - 1] ?? null };
}

function topGroups(items: Array<{ label: string; amount: number }>) {
  const groups = new Map<string, { label: string; count: number; amount: number }>();
  for (const item of items) {
    const group = groups.get(item.label) ?? { label: item.label, count: 0, amount: 0 };
    group.count += 1;
    group.amount += item.amount;
    groups.set(item.label, group);
  }
  return [...groups.values()].sort((a, b) => b.amount - a.amount || b.count - a.count).slice(0, 8);
}

export type ReconcileImportFile = { bytes: Uint8Array; fileName: string };

/** 파일 이름(알림 글자용 — 길면 앞 40자) */
const shortName = (name: string) => {
  const base = name.split(/[\\/]/).pop() || "파일";
  return base.length > 40 ? `${base.slice(0, 39)}…` : base;
};

/**
 * 파일끼리 겹친 줄 한 번만(files = 파일마다 줄): 세금계산서는 같은 승인번호, 통장은 앞 파일의 같은 줄(같은 날 · 금액 · 계좌 끝 4자리 · 시각 2분 안)과
 * 하나씩 짝. 2026-12-16 고침: 같은 파일 안의 줄끼리는 견주지 않음 — 통장 거래내역 한 장에 같은 줄이 두 번 나오면 다른 거래(같은 시각에 낸
 * 등록면허세 14,200원 세 번 · 몇 초 사이 여러 사람이 보낸 3,000원 입금)인데, 예전에는 여러 파일을 함께 올리면 하나만 남았음
 */
function withoutSameUpload<T extends ImportBankRow | ImportInvoiceRow>(kind: ReconcileImportKind, files: T[][]): { rows: T[]; dropped: number } {
  const total = files.reduce((sum, rows) => sum + rows.length, 0);
  if (kind === "invoices") {
    const seen = new Set<string>();
    const kept = (files.flat() as ImportInvoiceRow[]).filter((row) => {
      const key = approvalKey(row.approvalNo) || row.approvalNo;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }) as T[];
    return { rows: kept, dropped: total - kept.length };
  }
  const bucketOf = (row: ImportBankRow) => `${row.date}|${row.amount}`;
  const movementOf = (row: ImportBankRow) => ({ accountTail: row.accountTail, transAt: `${row.date}T${row.time}`, amount: row.amount });
  // 앞 파일들에서 남긴 줄(같은 날 · 같은 금액끼리)
  const earlier = new Map<string, ImportBankRow[]>();
  const kept: T[] = [];
  for (const rows of files as ImportBankRow[][]) {
    // 이 파일 줄이 앞 파일의 한 줄과 한 번만 짝(같은 거래가 두 번 있으면 두 줄 다 짝)
    const used = new Set<ImportBankRow>();
    const keptHere: ImportBankRow[] = [];
    for (const row of rows) {
      const twin = (earlier.get(bucketOf(row)) ?? []).find((other) => !used.has(other) && sameBankMovement(movementOf(row), movementOf(other)));
      if (twin) {
        used.add(twin);
        continue;
      }
      keptHere.push(row);
      kept.push(row as T);
    }
    for (const row of keptHere) {
      const bucket = earlier.get(bucketOf(row));
      if (bucket) bucket.push(row);
      else earlier.set(bucketOf(row), [row]);
    }
  }
  return { rows: kept, dropped: total - kept.length };
}

/** 한 파일(예전 API 그대로 — 테스트·다른 곳에서 씀) */
export async function importReconcileFile(input: { bytes: Uint8Array; fileName: string; apply: boolean; by: string | null }): Promise<ReconcileImportView> {
  return importReconcileFiles({ files: [{ bytes: input.bytes, fileName: input.fileName }], apply: input.apply, by: input.by });
}

/** 같은 종류 파일 여러 개를 한 번에 미리보기 · 넣기(올린 기록 하나) */
export async function importReconcileFiles(input: { files: ReconcileImportFile[]; apply: boolean; by: string | null }): Promise<ReconcileImportView> {
  if (!(await purchaseReconcileReady())) fail("운영 배포 뒤에 쓸 수 있어요(출금 대조 표가 아직 이 DB에 없음).", 409);
  const files = input.files;
  if (files.length === 0) fail("올릴 엑셀(.xlsx · .xls) 또는 CSV 파일을 골라 주세요.");
  if (files.length > RECONCILE_IMPORT_MAX_FILES) fail(`파일은 한 번에 ${RECONCILE_IMPORT_MAX_FILES}개까지 올릴 수 있어요.`);
  const many = files.length > 1;
  const named = (file: ReconcileImportFile, message: string) => (many ? `${shortName(file.fileName)}: ${message}` : message);
  for (const file of files) {
    if (file.bytes.byteLength === 0) fail(named(file, "빈 파일이에요."));
    if (file.bytes.byteLength > RECONCILE_IMPORT_MAX_BYTES) fail(named(file, "파일은 5MB까지 올릴 수 있어요."));
  }
  if (many && files.reduce((sum, file) => sum + file.bytes.byteLength, 0) > RECONCILE_IMPORT_MAX_TOTAL_BYTES) fail("한 번에 올리는 파일은 합쳐서 4MB까지예요. 나눠서 올려 주세요.");
  let ourCorpNum: string | null = null;
  try {
    ourCorpNum = (await getHometaxSettings()).supplier.businessNumber.replace(/\D/g, "") || null;
  } catch {
    ourCorpNum = null;
  }
  const parsedFiles: Array<{ file: ReconcileImportFile; parsed: Exclude<ReturnType<typeof parseReconcileImport>, { kind: null }> }> = [];
  for (const file of files) {
    let grid: string[][];
    try {
      grid = await fileGrid(file.bytes, file.fileName);
    } catch (error) {
      if (many && error instanceof DatabaseError) fail(named(file, error.message));
      throw error;
    }
    const parsed = parseReconcileImport(grid, { ourCorpNum });
    if (parsed.kind === null) fail(named(file, parsed.problem));
    parsedFiles.push({ file, parsed });
  }
  const kinds = new Set(parsedFiles.map((item) => item.parsed.kind));
  if (kinds.size > 1) fail("통장 출금 파일과 매입 세금계산서 파일은 따로 올려 주세요(한 번에 한 종류).");
  const kind = parsedFiles[0].parsed.kind;
  const skipped = { deposits: 0, invalid: 0, empty: 0, sales: 0, early: 0 } as ReconcileImportView["skipped"];
  const problems: ReconcileImportView["problems"] = [];
  // 파일마다 줄(파일끼리 겹친 줄을 견줄 때 같은 파일 안의 줄끼리는 견주지 않음) · 통장 파일의 입금 줄(2026-12-16 — '총 입금'에만 씀)
  const rowsByFile: Array<Array<ImportBankRow | ImportInvoiceRow>> = [];
  const depositsByFile: ImportBankRow[][] = [];
  for (const { file, parsed } of parsedFiles) {
    for (const [key, value] of Object.entries(parsed.skipped) as Array<[keyof ReconcileImportView["skipped"], number]>) skipped[key] = (skipped[key] ?? 0) + value;
    for (const problem of parsed.problems) problems.push(many ? { ...problem, file: shortName(file.fileName) } : problem);
    rowsByFile.push(parsed.rows as Array<ImportBankRow | ImportInvoiceRow>);
    if (parsed.kind === "bank") depositsByFile.push(parsed.deposits);
  }
  const allRows = rowsByFile.flat();
  const allDeposits = depositsByFile.flat();
  const { rows, dropped } = many ? withoutSameUpload(kind, rowsByFile) : { rows: allRows, dropped: 0 };
  const sameDeposits = many ? withoutSameUpload("bank", depositsByFile) : { rows: allDeposits, dropped: 0 };
  const env = barobillEnv();
  const now = new Date().toISOString();
  const importId = randomUUID().replace(/-/g, "").slice(0, 12);
  const common = { skipped, problems: problems.slice(0, 30), fileRows: allRows.length, sameUpload: dropped };
  const deposits = { rows: sameDeposits.rows, fileRows: allDeposits.length, sameUpload: sameDeposits.dropped };
  const { view, addedKeys } = kind === "bank"
    ? await importBank(rows as ImportBankRow[], deposits, common, env, now, importId, input.apply)
    : await importInvoices(rows as ImportInvoiceRow[], common, env, now, importId, input.apply);
  view.files = files.length;
  if (input.apply) {
    const records = await readRecords();
    const record: StoredRecord = {
      id: importId,
      env,
      kind: view.kind,
      at: now,
      by: input.by,
      rows: view.newRows,
      amount: view.newAmount,
      from: view.from,
      to: view.to,
      removedAt: null,
      files: files.length,
      ...(view.kind === "invoices" ? { keys: addedKeys } : {}),
      ...(view.kind === "bank" ? { deposits: view.deposits?.newRows ?? 0, depositAmount: view.deposits?.newAmount ?? 0 } : {})
    };
    await writeSyncStore(RECONCILE_IMPORTS_KEY, [record, ...records].slice(0, IMPORTS_KEEP));
  }
  const depositLog = view.deposits ? { deposits: { fileRows: view.deposits.fileRows, added: view.deposits.newRows, duplicates: view.deposits.duplicates, early: view.deposits.early } } : {};
  console.info(`[purchase-reconcile] import ${JSON.stringify({ kind: view.kind, env, apply: input.apply, files: files.length, fileRows: view.fileRows, added: view.newRows, duplicates: view.duplicates, skipped: view.skipped, from: view.from, to: view.to, ...depositLog })}`);
  return view;
}

type Imported = { view: ReconcileImportView; addedKeys: string[] };

type ImportCommon = { skipped: ReconcileImportView["skipped"]; problems: ReconcileImportView["problems"]; fileRows: number; sameUpload: number };
/** 통장 파일의 입금 줄 — rows는 함께 올린 파일끼리 겹친 줄을 뺀 것 · fileRows = 읽은 입금 줄 · sameUpload = 파일끼리 겹친 줄 */
type ImportDeposits = { rows: ImportBankRow[]; fileRows: number; sameUpload: number };

/** 대조 시작(2026-01-01) 전 줄을 뺌 */
function splitEarly(rows: ImportBankRow[]) {
  const inRange = rows.filter((row) => row.date >= RECONCILE_START_DATE);
  return { inRange, early: rows.length - inRange.length };
}

/** 이미 있는 통장 줄(바로빌로 가져왔거나 전에 올린 것 — 같은 방향만)과 겹치지 않는 줄 · 겹친 수. 같은 날·같은 금액·같은 계좌 끝 4자리·시각 2분 안이면
 *  같은 줄(하나씩 짝) */
async function withoutExisting(rows: ImportBankRow[], direction: "out" | "in", env: string) {
  const range = rangeOf(rows.map((row) => row.date));
  const existing = range.from && range.to
    ? await getDb().select({ id: bankTransactions.id, accountTail: bankTransactions.accountTail, transAt: bankTransactions.transAt, amount: bankTransactions.amount })
      .from(bankTransactions)
      .where(and(eq(bankTransactions.env, env), eq(bankTransactions.direction, direction), gte(bankTransactions.transDate, range.from), lte(bankTransactions.transDate, range.to)))
    : [];
  const used = new Set<string>();
  const fresh: ImportBankRow[] = [];
  let duplicates = 0;
  for (const row of rows) {
    const movement = { accountTail: row.accountTail, transAt: `${row.date}T${row.time}`, amount: row.amount };
    const twin = existing.find((other) => !used.has(other.id) && sameBankMovement(movement, other));
    if (twin) {
      used.add(twin.id);
      duplicates += 1;
    } else fresh.push(row);
  }
  return { fresh, duplicates };
}

/** 통장 줄 넣기 — 출금 id "file:<올린 기록>:<번호>" · 입금 id "file:<올린 기록>:i<번호>"(지우기는 둘 다 "file:<올린 기록>:%") */
async function insertBankRows(rows: ImportBankRow[], direction: "out" | "in", env: string, now: string, importId: string) {
  const values = rows.map((row, index) => ({
    id: `${IMPORTED_BANK_PREFIX}${importId}:${direction === "in" ? "i" : ""}${index + 1}`,
    env,
    accountKey: accountKeyOf(row),
    accountTail: row.accountTail,
    bankName: row.bankName,
    transRefKey: `${IMPORTED_BANK_PREFIX}${importId}`,
    direction,
    amount: row.amount,
    balance: null,
    transAt: `${row.date}T${row.time}`,
    transDate: row.date,
    transType: row.transType,
    office: null,
    remark1: row.counterparty,
    remark2: row.description,
    memo: row.memo,
    importedAt: now,
    updatedAt: now
  }));
  for (let index = 0; index < values.length; index += 25) {
    await getDb().insert(bankTransactions).values(values.slice(index, index + 25)).onConflictDoNothing();
  }
}

async function importBank(rows: ImportBankRow[], deposits: ImportDeposits, parsed: ImportCommon, env: string, now: string, importId: string, apply: boolean): Promise<Imported> {
  const skipped = { ...parsed.skipped };
  const { inRange, early } = splitEarly(rows);
  skipped.early += early;
  const { fresh, duplicates } = await withoutExisting(inRange, "out", env);
  // 입금 줄(2026-12-16): 출금과 같은 규칙으로 이미 있는 입금은 건너뜀 · 대조 시작 전 입금은 넣지 않음
  const depositSplit = splitEarly(deposits.rows);
  const depositResult = await withoutExisting(depositSplit.inRange, "in", env);
  if (apply && fresh.length > 0) await insertBankRows(fresh, "out", env, now, importId);
  if (apply && depositResult.fresh.length > 0) await insertBankRows(depositResult.fresh, "in", env, now, importId);
  // 기간: 새로 넣을 줄(출금·입금) — 없으면 파일의 대조 기간 안 줄
  const freshRange = rangeOf([...fresh, ...depositResult.fresh].map((row) => row.date));
  const fileRange = rangeOf([...inRange, ...depositSplit.inRange].map((row) => row.date));
  const view: ReconcileImportView = {
    kind: "bank",
    applied: apply,
    importId: apply ? importId : null,
    fileRows: parsed.fileRows,
    newRows: fresh.length,
    duplicates: duplicates + parsed.sameUpload,
    skipped,
    problems: parsed.problems,
    from: freshRange.from ?? fileRange.from,
    to: freshRange.to ?? fileRange.to,
    newAmount: fresh.reduce((sum, row) => sum + row.amount, 0),
    groups: topGroups(fresh.map((row) => ({ label: accountLabel(row.bankName, row.accountTail), amount: row.amount }))),
    sample: fresh.slice(0, 5).map((row) => ({ date: row.date, text: [row.counterparty, row.description].filter(Boolean).join(" · ") || "(받는 분 없음)", amount: row.amount })),
    files: 1,
    deposits: {
      fileRows: deposits.fileRows,
      newRows: depositResult.fresh.length,
      duplicates: depositResult.duplicates + deposits.sameUpload,
      early: depositSplit.early,
      newAmount: depositResult.fresh.reduce((sum, row) => sum + row.amount, 0)
    }
  };
  return { view, addedKeys: [] };
}

async function importInvoices(rows: ImportInvoiceRow[], parsed: ImportCommon, env: string, now: string, importId: string, apply: boolean): Promise<Imported> {
  const skipped = { ...parsed.skipped };
  const floor = addDays(RECONCILE_START_DATE, -31);
  const inRange = rows.filter((row) => {
    if (row.writeDate >= floor) return true;
    skipped.early += 1;
    return false;
  });
  const range = rangeOf(inRange.map((row) => row.writeDate));
  // 이미 있는 세금계산서 — 승인번호 영문·숫자가 같으면 같은 장('-' 있고 없고 · 대소문자)
  const existing = range.from && range.to
    ? await getDb().select({ key: purchaseTaxInvoices.ntsSendKey }).from(purchaseTaxInvoices)
      .where(and(eq(purchaseTaxInvoices.env, env), gte(purchaseTaxInvoices.writeDate, addDays(range.from, -1)), lte(purchaseTaxInvoices.writeDate, addDays(range.to, 1))))
    : [];
  const known = new Set(existing.map((row) => approvalKey(row.key)));
  const fresh = inRange.filter((row) => !known.has(row.approvalNo));
  if (apply && fresh.length > 0) {
    const values = fresh.map((row) => ({
      ntsSendKey: row.approvalNo,
      env,
      taxType: row.taxType,
      modifyCode: row.modified ? "1" : "0",
      purposeType: null,
      writeDate: row.writeDate,
      issueDate: row.issueDate,
      sendDate: null,
      invoicerCorpNum: row.corpNum,
      invoicerName: row.corpName,
      invoicerCeo: row.ceo,
      supplyAmount: row.supply,
      taxAmount: row.tax,
      totalAmount: row.total,
      itemName: row.itemName,
      lateIssue: null,
      importedAt: now,
      updatedAt: now
    }));
    for (let index = 0; index < values.length; index += 25) {
      await getDb().insert(purchaseTaxInvoices).values(values.slice(index, index + 25)).onConflictDoNothing();
    }
  }
  const freshRange = rangeOf(fresh.map((row) => row.writeDate));
  const view: ReconcileImportView = {
    kind: "invoices",
    applied: apply,
    importId: apply ? importId : null,
    fileRows: parsed.fileRows,
    newRows: fresh.length,
    duplicates: inRange.length - fresh.length + parsed.sameUpload,
    skipped,
    problems: parsed.problems,
    from: freshRange.from ?? range.from,
    to: freshRange.to ?? range.to,
    newAmount: fresh.reduce((sum, row) => sum + row.total, 0),
    groups: topGroups(fresh.map((row) => ({ label: row.corpName ? `${row.corpName} (${formatTaxBusinessNumber(row.corpNum)})` : formatTaxBusinessNumber(row.corpNum), amount: row.total }))),
    sample: fresh.slice(0, 5).map((row) => ({ date: row.writeDate, text: `${row.corpName ?? formatTaxBusinessNumber(row.corpNum)}${row.taxType === 3 ? " · 계산서" : ""}`, amount: row.total })),
    files: 1,
    invoiceTypes: { taxable: inRange.filter((row) => row.taxType !== 3).length, exempt: inRange.filter((row) => row.taxType === 3).length }
  };
  return { view, addedKeys: fresh.map((row) => row.approvalNo).slice(0, RECONCILE_IMPORT_MAX_ROWS) };
}

// ── 지우기 ───────────────────────────────────────────────────────────────────

export async function removeReconcileImport(id: unknown, by: string | null): Promise<{ id: string; kind: ReconcileImportKind; removed: number; kept: number }> {
  if (typeof id !== "string" || !/^[0-9a-f]{12}$/.test(id)) fail("지울 올린 기록을 확인해 주세요.");
  const env = barobillEnv();
  const records = await readRecords();
  const record = records.find((item) => item.id === id && item.env === env);
  if (!record) fail("올린 기록을 찾지 못했어요.", 404);
  if (record.removedAt) return { id, kind: record.kind, removed: 0, kept: 0 };
  let removed = 0;
  let kept = 0;
  if (record.kind === "bank") {
    const where = and(eq(bankTransactions.env, env), like(bankTransactions.id, `${IMPORTED_BANK_PREFIX}${id}:%`));
    const [{ count }] = await getDb().select({ count: sql<number>`count(*)` }).from(bankTransactions).where(where);
    await getDb().delete(bankTransactions).where(where);
    removed = Number(count) || 0;
  } else {
    const keys = record.keys ?? [];
    for (let index = 0; index < keys.length; index += 200) {
      const slice = keys.slice(index, index + 200);
      // 그때 넣은 그대로인 것만(그 뒤 바로빌이 같은 장을 가져와 고쳤으면 바로빌 자료라 남김)
      const where = and(eq(purchaseTaxInvoices.env, env), inArray(purchaseTaxInvoices.ntsSendKey, slice), eq(purchaseTaxInvoices.importedAt, record.at), eq(purchaseTaxInvoices.updatedAt, record.at));
      const [{ count }] = await getDb().select({ count: sql<number>`count(*)` }).from(purchaseTaxInvoices).where(where);
      await getDb().delete(purchaseTaxInvoices).where(where);
      removed += Number(count) || 0;
    }
    kept = Math.max(0, keys.length - removed);
  }
  const next = records.map((item) => (item.id === id && item.env === env ? { ...item, removedAt: new Date().toISOString(), keys: undefined } : item));
  await writeSyncStore(RECONCILE_IMPORTS_KEY, next);
  console.info(`[purchase-reconcile] import removed ${JSON.stringify({ kind: record.kind, env, removed, kept, by: by ? "admin" : null })}`);
  return { id, kind: record.kind, removed, kept };
}
