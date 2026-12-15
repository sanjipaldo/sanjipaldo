// 관리자 메뉴 '입/출금 계좌 조회'(/admin/bankAccount) 공용 규칙·모양 — 2026-12-15 관리자 요청
// ("바로빌 기능에 입/출금 계좌조회가 있으니 DB센터에도 발주오라 정산 관리 > 입/출금 계좌 조회처럼 메뉴를 만들어, 버튼을 누르면 실시간으로
//  조회 — 직원이 입금 내역·돈이 들어왔는지 확인할 때마다 은행에 접속할 수 없어서").
//  · 바로빌 계좌조회(월정액)가 등록한 수집주기(10분·30분·1시간·4시간·하루)마다 은행에서 모은 입금·출금을, 화면에서 '조회'를 누를 때
//    서버가 바로빌에서 그 기간만 바로 읽어 옵니다(DB에 따로 저장하지 않음 · 계좌번호 전체는 화면에 보내지 않음 — 은행·끝 4자리·별칭만).
//  · 메모는 바로빌 입출금내역 메모(RegistBankAccountLogMemo)에 저장해 바로빌 화면과 같이 보입니다.
import { addDays } from "./purchase-reconcile";

export type BankLogDirection = "in" | "out" | "other";
export type BankLogFilter = "all" | "in" | "out";
export const BANK_LOG_FILTERS = ["all", "in", "out"] as const satisfies readonly BankLogFilter[];
export const BANK_LOG_FILTER_LABELS: Record<BankLogFilter, string> = { all: "전체", in: "입금", out: "출금" };

/** 바로빌 입출금내역 조회 한 번에 볼 수 있는 기간(StartDate ~ EndDate 200일) */
export const BANK_LOG_MAX_DAYS = 200;
/** 화면에 보내는 줄 수(최근 것부터) — 넘으면 truncated */
export const BANK_LOG_ROW_LIMIT = 3000;
/** 바로빌 메모 길이 */
export const BANK_LOG_MEMO_MAX = 100;

/** 바로빌 계좌 수집주기(GetBankAccountEx2 CollectCycle) */
export const BANK_COLLECT_CYCLE_LABELS: Record<string, string> = {
  MINUTE10: "10분",
  MINUTE30: "30분",
  HOUR1: "1시간",
  HOUR4: "4시간",
  DAY1: "하루"
};
export const bankCollectCycleText = (cycle: string | null | undefined) => (cycle ? BANK_COLLECT_CYCLE_LABELS[cycle] ?? null : null);

export type BankLogAccount = {
  /** 계좌 열쇠(계좌번호 SHA-256 앞 16자리 — 출금 대조와 같은 bankAccountKey) */
  key: string;
  bankName: string;
  /** 계좌번호 끝 4자리 */
  tail: string;
  alias: string;
  /** 바로빌 수집주기 코드(MINUTE10 …, 모르면 null) */
  cycle: string | null;
  /** 이 기간 가장 최근 거래 뒤 잔액(거래가 없으면 null) */
  balance: number | null;
  balanceAt: string | null;
  /** 이 계좌에서 읽은 줄 수 */
  rows: number;
  /** 이 계좌만 읽지 못했을 때 까닭 */
  error: string | null;
};

export type BankLogRow = {
  /** `${계좌 열쇠}|${바로빌 입출금내역 키}` */
  id: string;
  account: string;
  /** 바로빌 입출금내역 키(TransRefKey — 메모 저장에 씀) */
  ref: string;
  date: string;
  time: string;
  direction: BankLogDirection;
  amount: number;
  balance: number | null;
  /** 보낸 분·받는 분(은행 적요 — 바로빌 TransRemark1) */
  counterpart: string;
  /** 거래 내용(TransRemark2 · 입출금 구분 · 취급점) */
  detail: string;
  memo: string;
};

export type BankLogView = {
  env: "test" | "live";
  barobill: { ready: boolean; problem: string | null };
  from: string;
  to: string;
  /** 바로빌에서 읽은 때(ISO) — 짧은 시간 안에 다시 부르면 같은 결과(cached) */
  fetchedAt: string | null;
  cached: boolean;
  accounts: BankLogAccount[];
  rows: BankLogRow[];
  /** 자르기 전 줄 수 */
  total: number;
  /** BANK_LOG_ROW_LIMIT을 넘어 최근 것만 보냄 */
  truncated: boolean;
  /** 시간이 모자라 일부 계좌·쪽만 읽음 */
  partial: boolean;
  /** 바로빌 오류(계좌 없음 · 연결 실패 …) */
  error: string | null;
};

/** 메모 저장 결과 */
export type BankLogMemoResult = { id: string; memo: string; savedAt: string };

export type BankLogPreset = "today" | "week" | "half" | "month";
/** 빠른 기간(발주오라 입/출금 계좌 조회와 같게 — 일주일 = 7일 전부터 · 15일 = 15일 전부터 오늘까지) */
export const BANK_LOG_PRESETS: Array<{ key: BankLogPreset; label: string; days: number }> = [
  { key: "today", label: "오늘", days: 0 },
  { key: "week", label: "일주일", days: 7 },
  { key: "half", label: "15일", days: 15 },
  { key: "month", label: "한 달", days: 30 }
];
/** 처음 여는 기간 */
export const BANK_LOG_DEFAULT_PRESET: BankLogPreset = "week";

export function bankLogPresetRange(preset: BankLogPreset, today: string): { from: string; to: string } {
  const days = BANK_LOG_PRESETS.find((item) => item.key === preset)?.days ?? 7;
  return { from: addDays(today, -days), to: today };
}

/** 지금 기간이 빠른 선택 중 어느 것인지(없으면 null) */
export function bankLogPresetOf(from: string, to: string, today: string): BankLogPreset | null {
  if (to !== today) return null;
  return BANK_LOG_PRESETS.find((item) => addDays(today, -item.days) === from)?.key ?? null;
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** 두 날짜 사이 날 수(같은 날이면 1) */
export function bankLogSpanDays(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** 기간이 틀렸으면 까닭(맞으면 null) */
export function bankLogRangeProblem(from: string, to: string, today: string): string | null {
  if (!isDate(from) || !isDate(to)) return "날짜를 2026-12-15처럼 넣어 주세요.";
  if (from > to) return "시작일이 끝날보다 늦어요.";
  if (from > today) return "아직 오지 않은 날이에요.";
  if (bankLogSpanDays(from, to) > BANK_LOG_MAX_DAYS) return `한 번에 ${BANK_LOG_MAX_DAYS}일까지 조회할 수 있어요(바로빌 한도).`;
  return null;
}

const squash = (value: string) => value.toLowerCase().replace(/\s+/g, "");

/** 검색: 보낸 분·받는 분 · 거래 내용 · 메모(띄어쓰기 무시) · 숫자 3자 이상이면 금액도 */
export function bankLogMatches(row: Pick<BankLogRow, "counterpart" | "detail" | "memo" | "amount">, query: string) {
  const text = squash(query);
  if (!text) return true;
  if (squash(`${row.counterpart}|${row.detail}|${row.memo}`).includes(text)) return true;
  const digits = query.replace(/[^\d]/g, "");
  return digits.length >= 3 && digits.length === query.replace(/[\s,원]/g, "").length && String(row.amount).includes(digits);
}

export type BankLogTotals = { count: number; inCount: number; inAmount: number; outCount: number; outAmount: number };

export function bankLogTotals(rows: Array<Pick<BankLogRow, "direction" | "amount">>): BankLogTotals {
  const totals: BankLogTotals = { count: 0, inCount: 0, inAmount: 0, outCount: 0, outAmount: 0 };
  for (const row of rows) {
    totals.count += 1;
    if (row.direction === "in") {
      totals.inCount += 1;
      totals.inAmount += row.amount;
    } else if (row.direction === "out") {
      totals.outCount += 1;
      totals.outAmount += row.amount;
    }
  }
  return totals;
}

export const bankLogInFilter = (row: Pick<BankLogRow, "direction">, filter: BankLogFilter) => filter === "all" || row.direction === filter;

export const bankAccountLabel = (account: Pick<BankLogAccount, "bankName" | "tail" | "alias"> | undefined) =>
  account ? [account.bankName || "계좌", account.tail, account.alias ? `(${account.alias})` : ""].filter(Boolean).join(" ") : "계좌";

const DIRECTION_TEXT: Record<BankLogDirection, string> = { in: "입금", out: "출금", other: "기타" };
export const bankLogDirectionText = (direction: BankLogDirection) => DIRECTION_TEXT[direction];

const csvCell = (value: string | number | null) => {
  const text = value === null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** 엑셀로 여는 CSV(맨 앞 BOM은 받는 쪽에서) — 지금 보이는 줄 그대로 */
export function bankLogCsv(rows: BankLogRow[], accounts: BankLogAccount[]): string {
  const byKey = new Map(accounts.map((account) => [account.key, account]));
  const head = ["입출금일시", "구분", "내 계좌", "보낸 분·받는 분", "거래 내용", "입금액", "출금액", "잔액", "메모"];
  const lines = rows.map((row) => [
    `${row.date} ${row.time}`,
    bankLogDirectionText(row.direction),
    bankAccountLabel(byKey.get(row.account)),
    row.counterpart,
    row.detail,
    row.direction === "in" ? row.amount : "",
    row.direction === "out" ? row.amount : "",
    row.balance,
    row.memo
  ].map((cell) => csvCell(cell as string | number | null)).join(","));
  return [head.join(","), ...lines].join("\r\n");
}
