// 출금 대조 '예전 내역 올리기'(2026-12-15 네 번째 요청 "1월부터 쭉 보이게 — 그래야 정산이 정확"): 바로빌 계좌조회는 계좌를 등록한 날의 약 석 달 전
// (하나은행 9월 2일)부터만 통장 내역을 주고 기업은행 계좌는 바로빌에 없어서, 그 전 통장 출금과 받은 매입 세금계산서는 엑셀(.xlsx · 2026-12-16부터
// 홈택스가 주는 예전 엑셀 .xls 그대로도) 또는 CSV 파일을 한 번 올려 대조에 넣어요(같은 종류 여러 파일을 한 번에). 칸 이름으로 찾아서 칸 순서는 상관없어요:
//   · 통장 출금 — 은행 인터넷뱅킹 거래내역(거래일시 · 출금액 · 받는 분/거래내용 · 메모 · 계좌번호) · DB센터 양식
//   · 매입 세금계산서 — 홈택스 매입 전자(세금)계산서 목록(승인번호 · 작성일자 · 공급자 사업자등록번호 · 상호 · 합계금액) · DB센터 양식
// 서버(services/reconcile-import.ts)는 엑셀 칸 값을 글자로 바꿔 여기 parseReconcileImport에 넘기고, 이미 있는 줄(바로빌로 가져온 줄 포함)은
// 건너뛰고 새 줄만 넣어요. 빈 줄·금액 없는 줄은 건너뜀. 통장 파일의 입금 줄은 2026-12-16부터(관리자 "그 달 총 입금금액 · 총 출금금액") 출금 대조에는
// 쓰지 않고 통장 입금으로 따로 넣어 달마다 대조 판 '총 입금'에만 써요(그 전에 올린 파일은 출금만 — 같은 파일을 다시 올리면 입금이 채워짐).
import { addDays, approvalKey, type ReconcileBankGap } from "./purchase-reconcile";

export type ReconcileImportKind = "bank" | "invoices";
export const RECONCILE_IMPORT_KIND_LABELS: Record<ReconcileImportKind, string> = { bank: "통장 출금", invoices: "매입 세금계산서" };
/** 한 파일에서 읽는 줄 수(머리 줄 빼고) */
export const RECONCILE_IMPORT_MAX_ROWS = 5000;
/** 파일 크기(바이트) */
export const RECONCILE_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** 한 번에 고르는 파일 수(2026-12-16 — 홈택스는 석 달씩 받아서 1년이면 4~5개 · 전자세금계산서와 전자계산서를 따로) */
export const RECONCILE_IMPORT_MAX_FILES = 12;
/** 한 번에 올리는 파일 크기 합(서버 요청 한도 4.5MB 안) */
export const RECONCILE_IMPORT_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
/** 같은 출금으로 볼 시각 차이(초) — 바로빌과 은행 엑셀의 시각이 몇 초 다를 수 있어서 */
export const RECONCILE_IMPORT_SAME_SECONDS = 120;

export type ImportBankRow = {
  /** 파일의 줄 번호(1부터 — 엑셀 줄 번호와 같음) */
  line: number;
  date: string;
  time: string;
  amount: number;
  /** 계좌번호 숫자(모르면 "") */
  account: string;
  accountTail: string;
  bankName: string | null;
  /** 받는 분(통장 글자) */
  counterparty: string | null;
  /** 거래 내용·적요 */
  description: string | null;
  memo: string | null;
  transType: string | null;
};

export type ImportInvoiceRow = {
  line: number;
  /** 국세청 승인번호(영문·숫자 24자리 — '-' 없이 소문자 approvalKey · 끝 8자리에 영문이 섞일 수 있음) */
  approvalNo: string;
  writeDate: string;
  issueDate: string | null;
  /** 공급자(공급사) 사업자등록번호 숫자 10자리 */
  corpNum: string;
  corpName: string | null;
  ceo: string | null;
  supply: number;
  tax: number;
  total: number;
  /** 1 과세 세금계산서 · 2 영세 · 3 면세 계산서 */
  taxType: number;
  /** 수정세금계산서면 true */
  modified: boolean;
  itemName: string | null;
};

/** 출금으로 넣지 않은 줄: deposits 입금 줄(2026-12-16부터 통장 입금으로 따로 넣음 — 미리보기·결과의 deposits) · invalid 날짜·금액을 못 읽음(합계 줄 등) ·
 *  empty 빈 줄 · sales 우리가 발행한 매출 세금계산서 · early 대조 시작 전(서버가 셈) */
export type ImportSkipped = { deposits: number; invalid: number; empty: number; sales: number; early: number };
/** 읽지 못한 줄(여러 파일을 함께 올리면 file = 그 파일 이름) */
export type ImportProblem = { line: number; text: string; file?: string };

export type ReconcileImportParse =
  | { kind: "bank"; headerLine: number; rows: ImportBankRow[]; deposits: ImportBankRow[]; skipped: ImportSkipped; problems: ImportProblem[] }
  | { kind: "invoices"; headerLine: number; rows: ImportInvoiceRow[]; skipped: ImportSkipped; problems: ImportProblem[] }
  | { kind: null; headerLine: 0; rows: []; skipped: ImportSkipped; problems: ImportProblem[]; problem: string };

/** 칸 이름 비교용: 띄어쓰기·괄호 안 단위·기호를 빼고 소문자로 */
export function importHeaderKey(value: string) {
  return String(value ?? "")
    .replace(/\((원|￦|₩|krw)\)/gi, "")
    .replace(/[\s_·:/\\()[\]{}.,'"`~!@#$%^&*+=|<>?-]/g, "")
    .toLowerCase();
}

const keys = (...names: string[]) => names.map(importHeaderKey);

// 칸 이름들(앞에 있는 이름이 먼저) — 같은 이름이 여럿이면(홈택스 '상호'는 공급자·공급받는자 두 번) 앞의 것
const BANK_COLUMNS = {
  date: keys("거래일시", "거래일자", "거래일", "출금일시", "출금일", "거래날짜", "일시", "날짜", "일자"),
  time: keys("거래시간", "거래시각", "시간", "시각"),
  withdraw: keys("출금액", "출금금액", "출금", "찾으신금액", "지급금액", "지급액"),
  deposit: keys("입금액", "입금금액", "입금", "맡기신금액"),
  signedAmount: keys("거래금액", "금액"),
  direction: keys("입출금구분", "입출금", "입금출금구분"),
  counterparty: keys("받는분(통장글자)", "받는분", "받는사람", "수취인", "수취인명", "의뢰인/수취인", "의뢰인수취인", "보낸분/받는분", "받는분/보낸분", "거래처", "거래처명", "거래자", "거래자명", "상대방", "예금주"),
  description: keys("거래내용", "적요", "기재내용", "내용", "거래기록사항", "비고"),
  memo: keys("메모", "내메모", "통장메모"),
  account: keys("계좌번호", "출금계좌번호", "출금계좌", "내계좌", "계좌"),
  bank: keys("은행", "은행명", "출금은행"),
  transType: keys("거래구분", "구분", "거래종류", "거래방법", "취급점")
};

const INVOICE_COLUMNS = {
  approval: keys("승인번호", "국세청승인번호", "전자세금계산서승인번호"),
  writeDate: keys("작성일자", "작성일"),
  issueDate: keys("발급일자", "발급일", "전송일자"),
  corpNum: keys("공급자사업자등록번호", "공급자등록번호", "공급자사업자번호", "공급자사업자등록번호(종사업장번호)", "사업자등록번호", "사업자번호"),
  buyerNum: keys("공급받는자사업자등록번호", "공급받는자등록번호", "공급받는자사업자번호"),
  corpName: keys("공급자상호", "상호", "발행처", "공급자"),
  ceo: keys("공급자대표자명", "대표자명", "대표자"),
  total: keys("합계금액", "합계", "총금액", "총액"),
  supply: keys("공급가액", "공급가"),
  tax: keys("세액", "부가세"),
  kind: keys("전자세금계산서분류", "전자계산서분류", "과세형태", "과세구분", "분류"),
  modify: keys("전자세금계산서종류", "전자계산서종류", "수정사유", "종류"),
  item: keys("품목명", "품목")
};

type ColumnSet<T> = { [K in keyof T]: number };

function findColumns<T extends Record<string, string[]>>(header: string[], spec: T): ColumnSet<T> {
  const normalized = header.map(importHeaderKey);
  const found = {} as ColumnSet<T>;
  for (const [field, names] of Object.entries(spec) as Array<[keyof T, string[]]>) {
    let index = -1;
    for (const name of names) {
      index = normalized.indexOf(name);
      if (index >= 0) break;
    }
    found[field] = index;
  }
  return found;
}

function isBankHeader(columns: ColumnSet<typeof BANK_COLUMNS>) {
  const amount = columns.withdraw >= 0 || (columns.signedAmount >= 0 && columns.direction >= 0);
  return columns.date >= 0 && amount && (columns.counterparty >= 0 || columns.description >= 0);
}

function isInvoiceHeader(columns: ColumnSet<typeof INVOICE_COLUMNS>) {
  return columns.approval >= 0 && columns.writeDate >= 0 && columns.corpNum >= 0 && (columns.total >= 0 || columns.supply >= 0);
}

/** "1,234,000" · "1234000원" · "(5,000)" · "-" → 원(정수, 음수는 그대로) */
export function importAmount(value: string): number | null {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "-") return null;
  const negative = /^\(.*\)$/.test(raw) || raw.startsWith("-");
  const digits = raw.replace(/[^0-9.]/g, "");
  if (!digits) return null;
  const number = Number(digits);
  if (!Number.isFinite(number)) return null;
  return Math.round(negative ? -number : number);
}

/** 날짜·시각 글자 → { date: YYYY-MM-DD, time: HH:MM:SS | null } — "2026-01-03 17:04:01" · "2026.01.03 17:04" · "2026/1/3" · "20260103" · "2026-01-03T17:04:01" */
export function importDateTime(value: string): { date: string; time: string | null } | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const compact = raw.match(/^(\d{4})(\d{2})(\d{2})(?:\s*(\d{2})(\d{2})(\d{2})?)?$/);
  // '일' 앞 띄어쓰기만 먹음(그냥 \s*일?이면 날짜 뒤 띄어쓰기를 먼저 먹어 시각을 못 읽음)
  const loose = raw.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?:\s*일)?(?:[T\s]+(?:(오전|오후)\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  let parts: { y: string; m: string; d: string; hh?: string; mm?: string; ss?: string; half?: string } | null = null;
  if (compact) parts = { y: compact[1], m: compact[2], d: compact[3], hh: compact[4], mm: compact[5], ss: compact[6] };
  else if (loose) parts = { y: loose[1], m: loose[2], d: loose[3], half: loose[4], hh: loose[5], mm: loose[6], ss: loose[7] };
  if (!parts) return null;
  const month = Number(parts.m);
  const day = Number(parts.d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = `${parts.y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const check = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== date) return null;
  if (parts.hh === undefined || parts.mm === undefined) return { date, time: null };
  let hour = Number(parts.hh);
  if (parts.half === "오후" && hour < 12) hour += 12;
  if (parts.half === "오전" && hour === 12) hour = 0;
  if (hour > 23 || Number(parts.mm) > 59) return { date, time: null };
  return { date, time: `${String(hour).padStart(2, "0")}:${parts.mm}:${(parts.ss ?? "00").padStart(2, "0")}` };
}

function importTime(value: string): string | null {
  const match = String(value ?? "").trim().match(/^(?:(오전|오후)\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  let hour = Number(match[2]);
  if (match[1] === "오후" && hour < 12) hour += 12;
  if (match[1] === "오전" && hour === 12) hour = 0;
  if (hour > 23 || Number(match[3]) > 59) return null;
  return `${String(hour).padStart(2, "0")}:${match[3]}:${(match[4] ?? "00").padStart(2, "0")}`;
}

const digits = (value: string) => String(value ?? "").replace(/\D/g, "");
const cell = (row: string[], index: number) => (index >= 0 ? String(row[index] ?? "").replace(/\u3000/g, " ").trim() : "");
const textOrNull = (value: string, max: number) => (value ? value.slice(0, max) : null);

/** 머리 줄을 찾는 범위(홈택스 엑셀은 제목·조회 조건 줄 몇 개 뒤에 머리 줄) */
const HEADER_SEARCH_ROWS = 20;

/**
 * 엑셀·CSV 칸 글자(줄마다 칸 배열)를 읽어 통장 출금 또는 매입 세금계산서 줄로 바꿈.
 * ourCorpNum = 우리 사업자등록번호(알면) — 공급자가 우리인 줄(매출 세금계산서)은 건너뜀.
 */
export function parseReconcileImport(grid: string[][], options: { ourCorpNum?: string | null } = {}): ReconcileImportParse {
  const skipped: ImportSkipped = { deposits: 0, invalid: 0, empty: 0, sales: 0, early: 0 };
  const problems: ImportProblem[] = [];
  for (let headerIndex = 0; headerIndex < Math.min(grid.length, HEADER_SEARCH_ROWS); headerIndex += 1) {
    const header = (grid[headerIndex] ?? []).map((value) => String(value ?? ""));
    const invoiceColumns = findColumns(header, INVOICE_COLUMNS);
    if (isInvoiceHeader(invoiceColumns)) {
      return { kind: "invoices", headerLine: headerIndex + 1, ...parseInvoiceRows(grid, headerIndex, invoiceColumns, options.ourCorpNum ?? null, skipped, problems), skipped, problems };
    }
    const bankColumns = findColumns(header, BANK_COLUMNS);
    if (isBankHeader(bankColumns)) {
      return { kind: "bank", headerLine: headerIndex + 1, ...parseBankRows(grid, headerIndex, bankColumns, skipped, problems), skipped, problems };
    }
  }
  return {
    kind: null,
    headerLine: 0,
    rows: [],
    skipped,
    problems,
    problem: "칸 이름을 찾지 못했어요. 통장 거래내역은 '거래일시 · 출금액 · 받는 분(또는 거래내용)' 칸이, 매입 세금계산서는 '승인번호 · 작성일자 · 공급자 사업자등록번호 · 합계금액' 칸이 있어야 해요."
  };
}

/**
 * 계좌번호 칸이 없는 은행 엑셀(2026-12-16): 칸 이름 줄 위 조회 조건 줄의 "계좌번호 : 123-456789-01234" 글자(같은 칸 또는 오른쪽 세 칸)에서 찾아요.
 * 계좌마다 빈 기간(bankHistoryGaps)·같은 출금 찾기에 끝 4자리가 필요해서. 가린 번호("****1234")도 끝 4자리는 씀 · 날짜("2026-01-01")는 빼요.
 */
export function accountAboveHeader(grid: string[][], headerIndex: number): string {
  for (let index = 0; index < Math.min(headerIndex, HEADER_SEARCH_ROWS); index += 1) {
    const row = (grid[index] ?? []).map((value) => String(value ?? ""));
    for (let col = 0; col < row.length; col += 1) {
      if (!/계좌/.test(row[col])) continue;
      for (const candidate of [row[col], ...row.slice(col + 1, col + 4)]) {
        for (const text of candidate.match(/[\d*][\d*-]{6,}\d/g) ?? []) {
          // 날짜("2026-01-01" · "20260101")는 계좌번호가 아님
          if (/^\d{4}[-.]\d{1,2}[-.]\d{1,2}$/.test(text) || /^20\d{6}$/.test(text)) continue;
          if (digits(text).length >= 4) return text;
        }
      }
    }
  }
  return "";
}

/** 통장 줄 → 출금(rows) · 입금(deposits — 2026-12-16부터 '총 입금'에 씀, 금액은 입금액) */
function parseBankRows(grid: string[][], headerIndex: number, columns: ColumnSet<typeof BANK_COLUMNS>, skipped: ImportSkipped, problems: ImportProblem[]) {
  const rows: ImportBankRow[] = [];
  const deposits: ImportBankRow[] = [];
  // 계좌번호 칸이 없으면 칸 이름 줄 위에서(파일 하나 = 계좌 하나)
  const aboveAccount = columns.account < 0 ? accountAboveHeader(grid, headerIndex) : "";
  const body = grid.slice(headerIndex + 1, headerIndex + 1 + RECONCILE_IMPORT_MAX_ROWS);
  body.forEach((row, offset) => {
    const line = headerIndex + 2 + offset;
    if (row.every((value) => !String(value ?? "").trim())) {
      skipped.empty += 1;
      return;
    }
    const stamp = importDateTime(cell(row, columns.date));
    if (!stamp) {
      // 합계 줄·안내 줄 등
      skipped.invalid += 1;
      if (problems.length < 8 && cell(row, columns.date)) problems.push({ line, text: `날짜를 읽지 못했어요(${cell(row, columns.date).slice(0, 20)})` });
      return;
    }
    let out = columns.withdraw >= 0 ? importAmount(cell(row, columns.withdraw)) : null;
    let deposit = columns.deposit >= 0 ? importAmount(cell(row, columns.deposit)) : null;
    if (columns.withdraw < 0 && columns.signedAmount >= 0) {
      const amount = importAmount(cell(row, columns.signedAmount));
      const direction = cell(row, columns.direction);
      out = /출금|지급|out/i.test(direction) ? Math.abs(amount ?? 0) : /입금|in/i.test(direction) ? null : amount !== null && amount < 0 ? -amount : null;
      // 거래금액 + 입출금구분 모양: 출금이 아니고 금액이 있으면 입금
      if (out === null && amount) deposit = Math.abs(amount);
    }
    const accountText = columns.account >= 0 ? cell(row, columns.account) : aboveAccount;
    const account = digits(accountText);
    // 가린 번호("123-****-1234" · "****1234")는 끝 4자리만(계좌 열쇠는 번호 전체가 보일 때만)
    const masked = /\*/.test(accountText);
    const time = stamp.time ?? importTime(cell(row, columns.time)) ?? "00:00:00";
    const movement = (amount: number): ImportBankRow => ({
      line,
      date: stamp.date,
      time,
      amount,
      account: account.length >= 8 && !masked ? account : "",
      accountTail: masked ? (accountText.match(/(\d{4})\D*$/)?.[1] ?? "") : account.slice(-4),
      bankName: textOrNull(cell(row, columns.bank), 30),
      counterparty: textOrNull(cell(row, columns.counterparty), 120),
      description: textOrNull(cell(row, columns.description), 120),
      memo: textOrNull(cell(row, columns.memo), 120),
      transType: textOrNull(cell(row, columns.transType), 60)
    });
    if (!out || out <= 0) {
      if (deposit && deposit > 0) {
        skipped.deposits += 1;
        deposits.push(movement(deposit));
      } else skipped.invalid += 1;
      return;
    }
    rows.push(movement(out));
  });
  return { rows, deposits };
}

function parseInvoiceRows(grid: string[][], headerIndex: number, columns: ColumnSet<typeof INVOICE_COLUMNS>, ourCorpNum: string | null, skipped: ImportSkipped, problems: ImportProblem[]) {
  const rows: ImportInvoiceRow[] = [];
  const seen = new Set<string>();
  const ours = digits(ourCorpNum ?? "");
  const body = grid.slice(headerIndex + 1, headerIndex + 1 + RECONCILE_IMPORT_MAX_ROWS);
  body.forEach((row, offset) => {
    const line = headerIndex + 2 + offset;
    if (row.every((value) => !String(value ?? "").trim())) {
      skipped.empty += 1;
      return;
    }
    // 승인번호: 작성일자 8자리로 시작하는 영문·숫자 20~40자(끝 8자리에 영문 소문자가 섞일 수 있어 숫자만 남기지 않음)
    const approvalNo = approvalKey(cell(row, columns.approval));
    const write = importDateTime(cell(row, columns.writeDate));
    const corpNum = digits(cell(row, columns.corpNum)).slice(0, 10);
    if (approvalNo.length < 20 || approvalNo.length > 40 || !/^\d{8}/.test(approvalNo) || !write || corpNum.length !== 10) {
      skipped.invalid += 1;
      if (problems.length < 8 && cell(row, columns.approval)) problems.push({ line, text: "승인번호·작성일자·공급자 사업자등록번호 중 읽지 못한 칸이 있어요" });
      return;
    }
    // 품목 줄마다 한 줄씩 나오는 엑셀(홈택스 '품목 포함')이면 같은 승인번호는 한 번만
    if (seen.has(approvalNo)) return;
    seen.add(approvalNo);
    const buyer = digits(cell(row, columns.buyerNum));
    if (ours && (corpNum === ours || (buyer.length === 10 && buyer !== ours))) {
      skipped.sales += 1;
      return;
    }
    const supply = importAmount(cell(row, columns.supply)) ?? 0;
    const tax = importAmount(cell(row, columns.tax)) ?? 0;
    const total = importAmount(cell(row, columns.total)) ?? supply + tax;
    const kindText = cell(row, columns.kind);
    const header = importHeaderKey(String(grid[headerIndex]?.[columns.kind] ?? ""));
    const taxType = /면세|계산서$/.test(kindText) && !/세금계산서/.test(kindText) ? 3 : /영세/.test(kindText) ? 2 : header.includes("전자계산서") || (columns.tax < 0 && /면세/.test(kindText)) ? 3 : 1;
    const issue = importDateTime(cell(row, columns.issueDate));
    rows.push({
      line,
      approvalNo,
      writeDate: write.date,
      issueDate: issue?.date ?? null,
      corpNum,
      corpName: textOrNull(cell(row, columns.corpName), 120),
      ceo: textOrNull(cell(row, columns.ceo), 60),
      supply,
      tax: taxType === 3 ? 0 : tax,
      total,
      taxType,
      modified: /수정/.test(cell(row, columns.modify)),
      itemName: textOrNull(cell(row, columns.item), 120)
    });
  });
  return { rows };
}

/** 미리보기·결과(POST …/reconcile/import) */
export type ReconcileImportView = {
  kind: ReconcileImportKind;
  applied: boolean;
  /** 이번에 넣은 기록 id(applied일 때) */
  importId: string | null;
  fileRows: number;
  newRows: number;
  /** 이미 있는 줄(바로빌로 가져왔거나 전에 올린 것) */
  duplicates: number;
  skipped: ImportSkipped;
  problems: ImportProblem[];
  from: string | null;
  to: string | null;
  newAmount: number;
  /** 통장: 계좌마다 · 세금계산서: 발행처마다(금액 큰 순 8곳) */
  groups: Array<{ label: string; count: number; amount: number }>;
  /** 새로 넣을 줄 앞 5개 */
  sample: Array<{ date: string; text: string; amount: number }>;
  /** 함께 올린 파일 수(2026-12-16 — 여러 파일을 한 번에) */
  files: number;
  /** 매입 세금계산서: 파일에 든 전자세금계산서(과세·영세) · 전자계산서(면세) 장 수(대조 기간 안) — 홈택스는 둘을 따로 내려받아서 한쪽이 없으면 알려 줌 */
  invoiceTypes?: { taxable: number; exempt: number };
  /**
   * 통장: 파일의 입금 줄(2026-12-16 — 출금 대조에는 쓰지 않고 달마다 대조 판 '총 입금'에만). fileRows = 읽은 입금 줄 = newRows + duplicates + early ·
   * duplicates = 이미 있는 입금(바로빌로 가져왔거나 전에 올린 것 · 함께 올린 파일끼리 겹친 것) · early = 대조 시작(2026-01-01) 전
   */
  deposits?: { fileRows: number; newRows: number; duplicates: number; early: number; newAmount: number };
};

/** 올린 기록(최근 10개) */
export type ReconcileImportRecord = {
  id: string;
  kind: ReconcileImportKind;
  at: string;
  by: string | null;
  rows: number;
  amount: number;
  from: string | null;
  to: string | null;
  /** 지운 때(지웠으면) */
  removedAt: string | null;
  /** 함께 올린 파일 수(2026-12-16부터 · 예전 기록은 없음 = 1개) */
  files?: number;
  /** 통장: 함께 넣은 입금 줄 수 · 금액(2026-12-16부터 — 없으면 입금을 넣기 전에 올린 기록이라 출금만 들어 있음) */
  deposits?: number;
  depositAmount?: number;
};

// ── 읽을 때 한 번만 세기(올린 줄 ↔ 바로빌 줄) ──────────────────────────────────────

/** 올린 줄 id 앞글자 — 바로빌 줄 id는 `계좌 열쇠|입출금내역 키` */
export const IMPORTED_BANK_PREFIX = "file:";

type BankMovement = { id: string; accountTail: string; transAt: string; amount: number };

const secondsOf = (transAt: string) => {
  const time = Date.parse(`${transAt.slice(0, 19)}Z`);
  return Number.isNaN(time) ? null : time / 1000;
};

/** 같은 출금인지: 같은 날 · 같은 금액 · 계좌 끝 4자리가 같거나(한쪽이라도 모르면 상관없음) · 시각 차이 RECONCILE_IMPORT_SAME_SECONDS 안 */
export function sameBankMovement(a: Omit<BankMovement, "id">, b: Omit<BankMovement, "id">) {
  if (a.amount !== b.amount || a.transAt.slice(0, 10) !== b.transAt.slice(0, 10)) return false;
  if (a.accountTail && b.accountTail && a.accountTail !== b.accountTail) return false;
  const left = secondsOf(a.transAt);
  const right = secondsOf(b.transAt);
  if (left === null || right === null) return true;
  // 시각을 모르는 줄(00:00:00)은 같은 날·같은 금액이면 같은 출금으로
  if (a.transAt.slice(11, 19) === "00:00:00" || b.transAt.slice(11, 19) === "00:00:00") return true;
  return Math.abs(left - right) <= RECONCILE_IMPORT_SAME_SECONDS;
}

/** 올린 줄 중 바로빌로도 가져온 출금(또는 입금 — 한 가지만 넘김)은 빼고(바로빌 줄을 남김) — 한 바로빌 줄은 올린 줄 하나만 지움 */
export function withoutDuplicateImports<T extends BankMovement>(rows: T[]): T[] {
  const barobill = rows.filter((row) => !row.id.startsWith(IMPORTED_BANK_PREFIX));
  if (barobill.length === rows.length) return rows;
  // 같은 날 · 같은 금액끼리만 견줌(sameBankMovement가 먼저 보는 두 칸 — 입금 줄이 많아도 빠르게, 순서는 그대로)
  const bucketOf = (row: Omit<BankMovement, "id">) => `${row.transAt.slice(0, 10)}|${row.amount}`;
  const buckets = new Map<string, T[]>();
  for (const row of barobill) {
    const bucket = buckets.get(bucketOf(row));
    if (bucket) bucket.push(row);
    else buckets.set(bucketOf(row), [row]);
  }
  const used = new Set<string>();
  const drop = new Set<string>();
  for (const row of rows) {
    if (!row.id.startsWith(IMPORTED_BANK_PREFIX)) continue;
    const twin = (buckets.get(bucketOf(row)) ?? []).find((other) => !used.has(other.id) && sameBankMovement(row, other));
    if (twin) {
      used.add(twin.id);
      drop.add(row.id);
    }
  }
  return drop.size === 0 ? rows : rows.filter((row) => !drop.has(row.id));
}

/**
 * 바로빌 계좌마다 통장 내역이 빈 앞 기간(2026-12-16 관리자 "8월 데이터를 안 가져온다"): 바로빌 계좌조회는 계좌를 등록한 날의 약 석 달 전부터만
 * 출금을 줘요(하나은행 9월 2일부터). 바로빌이 준 그 계좌의 가장 이른 출금이 대조 시작(start)보다 7일 넘게 늦고, 같은 계좌(끝 4자리)의 그보다
 * 앞 출금을 올린 적도 없으면 알려 줘요 — 다른 계좌(기업은행) 엑셀을 올려 가장 이른 출금이 1월이 돼도 이 계좌로 보낸 공급사 지급은 빠져 있어서.
 * 끝 4자리를 모르는 올린 줄(계좌번호 칸이 없는 엑셀)은 어느 계좌인지 몰라 채운 것으로 보지 않아요.
 */
export function bankHistoryGaps(rows: Array<{ id: string; bankName: string | null; accountTail: string | null; transDate: string }>, start: string): ReconcileBankGap[] {
  const firstBarobill = new Map<string, ReconcileBankGap>();
  const firstImported = new Map<string, string>();
  for (const row of rows) {
    const tail = String(row.accountTail ?? "").trim();
    if (row.id.startsWith(IMPORTED_BANK_PREFIX)) {
      const before = firstImported.get(tail);
      if (tail && (!before || row.transDate < before)) firstImported.set(tail, row.transDate);
      continue;
    }
    const before = firstBarobill.get(tail);
    if (!before || row.transDate < before.from) firstBarobill.set(tail, { bankName: String(row.bankName ?? "").trim(), tail, from: row.transDate });
  }
  const late = addDays(start, 7);
  return [...firstBarobill.values()]
    .filter((gap) => {
      const imported = firstImported.get(gap.tail);
      return gap.from > late && !(imported && imported < gap.from);
    })
    .sort((a, b) => a.from.localeCompare(b.from) || a.tail.localeCompare(b.tail));
}

/** 같은 승인번호('-' 있고 없고 · 영문 대소문자)는 한 장만(앞의 것) */
export function withoutDuplicateInvoices<T extends { ntsSendKey: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = approvalKey(row.ntsSendKey) || row.ntsSendKey;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
