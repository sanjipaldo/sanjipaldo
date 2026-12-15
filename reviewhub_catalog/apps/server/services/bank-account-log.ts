// 관리자 메뉴 '입/출금 계좌 조회'(/admin/bankAccount) 서버 — 2026-12-15 관리자 요청
// ("발주오라 정산 관리 > 입/출금 계좌 조회처럼 DB센터에도 메뉴를 만들어, 버튼을 누르면 실시간으로 조회 — 일반 직원은 은행에 접속할 수 없어서").
//  · 바로빌 계좌조회(월정액)가 수집주기마다 은행에서 모아 둔 입금·출금을 화면이 부를 때 바로 읽습니다(GetBankAccountEx2 → 계좌마다
//    GetPeriodBankAccountTransLog 전체(입금+출금) · 최근 것부터 100건씩). 바로빌에 '지금 은행에서 가져와' API는 없어 가장 새 내역은
//    바로빌이 마지막으로 모은 때까지입니다(수집주기 10분이면 10분마다).
//  · DB에 저장하지 않습니다(출금 대조의 bank_transactions와 따로). 같은 기간을 1분 안에 다시 부르면 바로빌에 다시 묻지 않고(서버 메모리),
//    '조회' 버튼(fresh)은 10초가 지났으면 다시 읽습니다.
//  · 화면에는 계좌번호 전체를 보내지 않습니다(은행 · 끝 4자리 · 별칭 · 계좌 열쇠 = 계좌번호 SHA-256 앞 16자리). 메모 저장 때는 서버가
//    열쇠로 계좌번호를 다시 찾습니다(RegistBankAccountLogMemo — 바로빌 입출금내역 메모라 바로빌 화면에도 같이 보임).
//  · 기록(console)에는 계좌번호·금액·이름·메모 내용을 남기지 않습니다(건수·날짜 수·시간만).
import { seoulDateKey } from "@repo/shared/supplier-portal";
import {
  BANK_LOG_DEFAULT_PRESET,
  BANK_LOG_MEMO_MAX,
  BANK_LOG_ROW_LIMIT,
  bankLogPresetRange,
  bankLogRangeProblem,
  bankLogSpanDays,
  type BankLogAccount,
  type BankLogDirection,
  type BankLogMemoResult,
  type BankLogRow,
  type BankLogView
} from "@repo/shared/bank-account-log";
import { DatabaseError } from "../_core/db";
import { barobillContext, barobillEnv, barobillErrorMessage, barobillKeyContext } from "./barobill";
import { barobillCodeOf, callBarobill, callBarobillInt, callBarobillString, xmlText } from "./barobill-client";
import { bankAccountKey, barobillReadiness, httpMessage, parseBankAccounts, parseBankLogs, type BankAccountInfo } from "./purchase-reconcile";

/** 같은 기간을 이만큼 안에 다시 부르면 바로빌에 다시 묻지 않음 */
const CACHE_MS = 60_000;
/** '조회' 버튼(fresh)이어도 이만큼 안이면 같은 결과(버튼 여러 번) */
const FRESH_MIN_MS = 10_000;
/** 기억해 둘 기간 수 */
const CACHE_KEEP = 8;
/** 계좌 목록(메모 저장 때 열쇠 → 계좌번호) 기억 */
const ACCOUNTS_MS = 10 * 60_000;
/** 한 번 읽을 때 쓰는 시간(넘으면 partial — 서버 함수는 60초에 끊김) */
const READ_BUDGET_MS = 22_000;
/** 바로빌 요청 하나의 시간 제한 */
const CALL_TIMEOUT_MS = 20_000;
/** 계좌마다 읽는 쪽 수(100건씩) */
const MAX_PAGES = Math.ceil(BANK_LOG_ROW_LIMIT / 100);

type CacheEntry = { at: number; view: BankLogView };
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<BankLogView>>();
let accountsMemo: { at: number; env: string; accounts: BankAccountInfo[] } | null = null;

export function resetBankAccountLogForTest() {
  cache.clear();
  inflight.clear();
  accountsMemo = null;
}

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

const ymd = (date: string) => date.replace(/-/g, "");

function emptyView(env: BankLogView["env"], from: string, to: string, barobill: BankLogView["barobill"]): BankLogView {
  return { env, barobill, from, to, fetchedAt: null, cached: false, accounts: [], rows: [], total: 0, truncated: false, partial: false, error: null };
}

/** 기간 읽기 — 비어 있으면 처음 여는 기간(일주일: 7일 전 ~ 끝날) */
function rangeOf(input: { from?: unknown; to?: unknown }, today: string) {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const to = text(input.to) || today;
  const from = text(input.from) || bankLogPresetRange(BANK_LOG_DEFAULT_PRESET, to).from;
  const problem = bankLogRangeProblem(from, to, today);
  if (problem) fail(problem);
  // 아직 오지 않은 끝날은 오늘까지만(바로빌이 미래 날짜를 거절할 수 있어서)
  return { from, to: to > today ? today : to };
}

function rowOf(row: ReturnType<typeof parseBankLogs>["rows"][number]): BankLogRow {
  const time = String(row.transAt ?? "").split("T")[1] ?? "00:00:00";
  return {
    id: row.id,
    account: row.accountKey,
    ref: row.transRefKey,
    date: row.transDate,
    time,
    direction: (row.direction === "in" || row.direction === "out" ? row.direction : "other") as BankLogDirection,
    amount: Math.max(0, row.amount ?? 0),
    balance: row.balance ?? null,
    counterpart: row.remark1 ?? "",
    detail: [row.remark2, row.transType, row.office].filter((part): part is string => Boolean(part)).join(" · "),
    memo: row.memo ?? ""
  };
}

/** 계좌 목록(사용 중인 계좌) — 메모 저장 때도 씀 */
async function listAccounts(env: BankLogView["env"], key: string, corpNum: string, timeoutMs: number): Promise<{ code: number | null; accounts: BankAccountInfo[] }> {
  const listed = parseBankAccounts(await callBarobill(env, "BANKACCOUNT", "GetBankAccountEx2", [["CERTKEY", key], ["CorpNum", corpNum], ["AvailOnly", 1]], timeoutMs));
  if (listed.code === null) accountsMemo = { at: Date.now(), env, accounts: listed.accounts };
  return listed;
}

/**
 * 그 기간 입금·출금(바로빌 등록 계좌 모두, 최근 것부터). 바로빌 준비가 안 됐으면 바로빌에 묻지 않고 까닭만.
 * fresh = 화면 '조회' 버튼 — 10초가 지났으면 바로빌에서 다시 읽음(아니면 1분 동안 같은 결과).
 */
export async function getBankAccountLog(input: { from?: unknown; to?: unknown; fresh?: unknown } = {}): Promise<BankLogView> {
  const env = barobillEnv();
  const today = seoulDateKey();
  const { from, to } = rangeOf(input, today);
  const readiness = await barobillReadiness();
  if (!readiness.ready) return emptyView(env, from, to, readiness);
  const fresh = input.fresh === true || input.fresh === "1" || input.fresh === "true";
  const cacheKey = `${env}|${from}|${to}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < (fresh ? FRESH_MIN_MS : CACHE_MS)) return { ...hit.view, cached: true };
  const running = inflight.get(cacheKey);
  if (running) return running;
  const job = readPeriod(env, from, to, fresh ? "fresh" : hit ? "refresh" : "open").finally(() => inflight.delete(cacheKey));
  inflight.set(cacheKey, job);
  const view = await job;
  // 바로빌에 연결하지 못한 결과는 기억하지 않음(다음에 바로 다시)
  if (!view.error || view.accounts.length > 0) {
    cache.set(cacheKey, { at: Date.now(), view });
    while (cache.size > CACHE_KEEP) cache.delete(cache.keys().next().value as string);
  }
  return view;
}

async function readPeriod(env: BankLogView["env"], from: string, to: string, trigger: string): Promise<BankLogView> {
  const started = Date.now();
  const view = emptyView(env, from, to, { ready: true, problem: null });
  const over = () => Date.now() - started > READ_BUDGET_MS;
  const timeout = () => Math.max(3_000, Math.min(CALL_TIMEOUT_MS, READ_BUDGET_MS + 15_000 - (Date.now() - started)));
  // 서버 기록에 남길 까닭(바로빌 오류 코드 · 계좌 없음 · 연결 실패 — 계좌번호·금액·이름은 남기지 않음)
  let issue: number | "no_account" | "http" | "barobill" | null = null;
  let context: Awaited<ReturnType<typeof barobillContext>>;
  try {
    context = await barobillContext();
  } catch (error) {
    view.error = httpMessage(error);
    issue = "barobill";
    console.info(`[bank-account-log] read ${JSON.stringify({ env, trigger, days: bankLogSpanDays(from, to), accounts: 0, rows: 0, issue, ms: Date.now() - started })}`);
    return view;
  }
  const { key, corpNum, userId } = context;
  const rows: BankLogRow[] = [];
  const accounts: BankLogAccount[] = [];
  let total = 0;
  try {
    const listed = await listAccounts(env, key, corpNum, timeout());
    if (listed.code !== null) {
      issue = listed.code;
      view.error = await barobillErrorMessage(env, listed.code);
    } else if (listed.accounts.length === 0) {
      issue = "no_account";
      view.error = "바로빌에 등록된 계좌가 없어요. 위 '계좌 관리'에서 조회할 계좌를 등록해 주세요(바로빌 계좌조회 월정액 · 은행 빠른조회 등록 필요).";
    }
    const now = new Date().toISOString();
    for (const account of listed.code === null ? listed.accounts : []) {
      const info: BankLogAccount = { key: bankAccountKey(account.num), bankName: account.bankName, tail: account.num.slice(-4), alias: account.alias, cycle: account.cycle || null, balance: null, balanceAt: null, rows: 0, error: null };
      accounts.push(info);
      if (view.partial) continue;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        if (over()) {
          view.partial = true;
          break;
        }
        let xml: string;
        try {
          // 최근 것부터(OrderDirection 2 = DESC) · 입금·출금 모두(TransDirection 1)
          xml = await callBarobill(env, "BANKACCOUNT", "GetPeriodBankAccountTransLog", [
            ["CERTKEY", key], ["CorpNum", corpNum], ["ID", userId], ["BankAccountNum", account.num],
            ["StartDate", ymd(from)], ["EndDate", ymd(to)], ["TransDirection", 1], ["CountPerPage", 100], ["CurrentPage", page], ["OrderDirection", 2]
          ], timeout());
        } catch (error) {
          issue = "http";
          info.error = httpMessage(error);
          break;
        }
        const parsed = parseBankLogs(xml, env, account, now);
        if (parsed.code !== null) {
          issue = parsed.code;
          info.error = await barobillErrorMessage(env, parsed.code);
          break;
        }
        if (page === 1) total += Math.max(Number(xmlText(xml, "MaxIndex") ?? 0) || 0, parsed.rows.length);
        const mapped = parsed.rows.map(rowOf);
        if (page === 1 && mapped.length > 0) {
          const latest = mapped.find((row) => row.balance !== null);
          if (latest) {
            info.balance = latest.balance;
            info.balanceAt = `${latest.date}T${latest.time}`;
          }
        }
        rows.push(...mapped);
        info.rows += mapped.length;
        if (page >= parsed.maxPage || info.rows >= BANK_LOG_ROW_LIMIT) break;
      }
    }
  } catch (error) {
    issue = "http";
    view.error = httpMessage(error);
  }
  // 계좌마다 최근 것부터 온 줄을 합쳐 다시 최근 것부터(같은 시각이면 바로빌이 준 순서 그대로 — 정렬은 안정)
  const stamp = (row: BankLogRow) => `${row.date}T${row.time}`;
  rows.sort((a, b) => (stamp(a) < stamp(b) ? 1 : stamp(a) > stamp(b) ? -1 : 0));
  view.accounts = accounts;
  view.total = Math.max(total, rows.length);
  view.truncated = rows.length > BANK_LOG_ROW_LIMIT || view.total > rows.length;
  view.rows = rows.slice(0, BANK_LOG_ROW_LIMIT);
  view.fetchedAt = new Date().toISOString();
  if (!view.error && accounts.length > 0 && accounts.every((account) => account.error)) view.error = accounts[0].error;
  console.info(`[bank-account-log] read ${JSON.stringify({ env, trigger, days: bankLogSpanDays(from, to), accounts: accounts.length, rows: view.rows.length, total: view.total, partial: view.partial, issue, ms: Date.now() - started })}`);
  return view;
}

/** 열쇠(계좌번호 SHA-256 앞 16자리) → 계좌번호 — 기억한 목록에 없으면 바로빌에 다시 물음 */
async function accountNumOf(env: BankLogView["env"], key: string, corpNum: string, accountKey: string): Promise<string> {
  const find = (list: BankAccountInfo[]) => list.find((account) => bankAccountKey(account.num) === accountKey)?.num ?? null;
  if (accountsMemo && accountsMemo.env === env && Date.now() - accountsMemo.at < ACCOUNTS_MS) {
    const remembered = find(accountsMemo.accounts);
    if (remembered) return remembered;
  }
  let listed: Awaited<ReturnType<typeof listAccounts>>;
  try {
    listed = await listAccounts(env, key, corpNum, CALL_TIMEOUT_MS);
  } catch (error) {
    fail(httpMessage(error), 502);
  }
  if (listed.code !== null) fail(await barobillErrorMessage(env, listed.code));
  const num = find(listed.accounts);
  if (!num) fail("바로빌에서 이 계좌를 찾지 못했어요. 화면을 새로 조회한 뒤 다시 해 주세요.", 404);
  return num;
}

/** 입출금 한 줄에 메모(바로빌 입출금내역 메모 — 바로빌 화면에도 같이 보임). 빈 글자면 메모를 지움 */
export async function saveBankLogMemo(input: { account?: unknown; ref?: unknown; memo?: unknown }): Promise<BankLogMemoResult> {
  const accountKey = typeof input.account === "string" ? input.account.trim() : "";
  const ref = typeof input.ref === "string" ? input.ref.trim() : "";
  const memo = typeof input.memo === "string" ? input.memo.replace(/\s+/g, " ").trim() : "";
  if (!/^[0-9a-f]{16}$/.test(accountKey) || !ref || ref.length > 40) fail("메모를 남길 거래를 확인해 주세요.");
  if (memo.length > BANK_LOG_MEMO_MAX) fail(`메모는 ${BANK_LOG_MEMO_MAX}자까지 쓸 수 있어요.`);
  const readiness = await barobillReadiness();
  if (!readiness.ready) fail(readiness.problem ?? "바로빌 연결을 먼저 확인해 주세요.");
  const { env, key, corpNum } = await barobillKeyContext();
  const num = await accountNumOf(env, key, corpNum, accountKey);
  let result: number;
  try {
    result = await callBarobillInt(env, "RegistBankAccountLogMemo", [["CERTKEY", key], ["CorpNum", corpNum], ["BankAccountNum", num], ["TransRefKey", ref], ["Memo", memo]], "BANKACCOUNT");
  } catch (error) {
    fail(httpMessage(error), 502);
  }
  console.info(`[bank-account-log] memo ${JSON.stringify({ env, ok: result > 0, code: result > 0 ? null : result, length: memo.length })}`);
  if (result <= 0) fail(await barobillErrorMessage(env, result));
  // 기억해 둔 결과에도 바로(다음 조회까지 기다리지 않게)
  const id = `${accountKey}|${ref}`;
  for (const entry of cache.values()) {
    const row = entry.view.rows.find((item) => item.id === id);
    if (row) row.memo = memo;
  }
  return { id, memo, savedAt: new Date().toISOString() };
}

/** 바로빌 화면: log = 입출금내역(바로빌 화면 그대로) · manage = 계좌 등록·관리 — 60초 안에 열어야 함(바로빌 아이디로 로그인된 채) */
export async function getBankAccountBarobillUrl(page: unknown): Promise<{ page: "log" | "manage"; url: string; env: string }> {
  if (page !== "log" && page !== "manage") fail("열 바로빌 화면을 확인해 주세요(log · manage).");
  const readiness = await barobillReadiness();
  if (!readiness.ready) fail(readiness.problem ?? "바로빌 연결을 먼저 확인해 주세요.");
  const { env, key, corpNum, userId } = await barobillContext();
  let result: string;
  try {
    result = await callBarobillString(env, page === "log" ? "GetBankAccountLogURL" : "GetBankAccountManagementURL", [["CERTKEY", key], ["CorpNum", corpNum], ["ID", userId], ["PWD", ""]], "BANKACCOUNT");
  } catch (error) {
    fail(httpMessage(error), 502);
  }
  const code = barobillCodeOf(result);
  if (code !== null) fail(await barobillErrorMessage(env, code));
  if (!/^https?:\/\//i.test(result)) fail("바로빌이 주소를 돌려주지 않았어요. 잠시 뒤 다시 해 주세요.", 502);
  console.info(`[bank-account-log] barobill page ${JSON.stringify({ env, page })}`);
  return { page, url: result, env };
}
