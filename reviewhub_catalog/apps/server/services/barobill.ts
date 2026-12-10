// 바로빌 연결(2026-12-10 관리자 요청 "바로빌을 이용해서, 우리가 세금계산서 발행을 하면 자동으로 바로빌을 연동해서 나갈 수 있게").
// 1단계: 연결 상태(연동인증키·회원사 연결·공동인증서·충전 잔액·국세청 전송설정) · 설정(바로빌 아이디·담당자·시험 발행 받는 메일) ·
// 바로빌 화면 바로 열기(GetBaroBillURL — 공동인증서 등록·충전·국세청 전송설정·매출 목록). 발행은 다음 단계(tax-invoice-records.ts와 연결).
//  · 바로빌 아이디: 시험 서버와 운영 서버는 회원 정보(DB)가 따로라 아이디가 다를 수 있음(2026-12-10 운영: 운영 아이디로 시험 서버 화면을 열면 -24005)
//    → 이 환경의 계정 목록(GetCorpMemberContacts)으로 실제로 쓸 아이디를 고름(pickBarobillUserId — 대소문자만 다르면 바로빌 글자, 시험 서버에 없으면 시험 서버 계정)
//  · 시험/운영: 서버 환경 변수 BAROBILL_ENV(test·live, 기본 test) · 연동인증키: BAROBILL_CERT_KEY(그 환경의 키 — 화면·DB·기록에 넣지 않음)
//  · 공급자(두고홀딩스) 사업자번호·상호 등은 세금계산서 메뉴 '공급자(두고푸드) 정보 · 발급 설정'(baljuora-sales.ts getHometaxSettings) 그대로
//  · 설정 저장 baljuora_sync_store "barobill_settings"(비밀 값 없음)
import {
  barobillErrorText,
  isBarobillPage,
  pickBarobillUserId,
  knownBarobillError,
  readBarobillSettingsValue,
  cleanBarobillSettings,
  type BarobillAccount,
  type BarobillAccountPick,
  type BarobillCheck,
  type BarobillEnv,
  type BarobillNtsOption,
  type BarobillPage,
  type BarobillSettings,
  type BarobillStatusView
} from "@repo/shared/barobill";
import { DatabaseError } from "../_core/db";
import { getHometaxSettings } from "./baljuora-sales";
import { readSyncStore, writeSyncStore } from "./baljuora-sync";
import { BarobillHttpError, barobillCodeOf, callBarobill, callBarobillInt, callBarobillString, xmlBlocks, xmlDecode, xmlText } from "./barobill-client";

export const BAROBILL_SETTINGS_KEY = "barobill_settings";
/** 연결 상태를 다시 묻지 않고 쓰는 시간(화면을 열 때마다 바로빌을 5번씩 부르지 않게 — '다시 확인'은 바로 다시 물음) */
const STATUS_CACHE_MS = 60_000;
const MISSING_USER_ID = "두고홀딩스 바로빌 아이디를 넣어 주세요(세금계산서 발행·바로빌 화면 열기에 써요).";

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

/** 서버 환경 변수로 정한 시험/운영 */
export function barobillEnv(): BarobillEnv {
  return String(process.env.BAROBILL_ENV ?? "").trim().toLowerCase() === "live" ? "live" : "test";
}

/** 연동인증키(없으면 null) — 이 값은 바로빌 요청 본문에만 씁니다 */
function certKey(): string | null {
  const value = String(process.env.BAROBILL_CERT_KEY ?? "").trim();
  return value ? value : null;
}

export async function readBarobillSettings(): Promise<BarobillSettings> {
  return readBarobillSettingsValue(await readSyncStore<unknown>(BAROBILL_SETTINGS_KEY, null));
}

export async function saveBarobillSettings(input: unknown, by: string | null): Promise<BarobillSettings> {
  const { settings, problems } = cleanBarobillSettings(input);
  if (problems.length > 0) fail(problems.join(" "));
  await writeSyncStore(BAROBILL_SETTINGS_KEY, { ...settings, updatedAt: new Date().toISOString(), updatedBy: by ? by.slice(0, 120) : null });
  statusCache = null;
  console.info(`[barobill] settings saved ${JSON.stringify({ hasUserId: Boolean(settings.userId), hasTestEmail: Boolean(settings.testEmail) })}`);
  return settings;
}

/** 오류 코드 → 안내 문구(모르는 코드는 바로빌 GetErrString으로 물어봄) */
export async function barobillErrorMessage(env: BarobillEnv, code: number): Promise<string> {
  if (knownBarobillError(code)) return barobillErrorText(code);
  const key = certKey();
  if (!key) return barobillErrorText(code);
  try {
    const text = await callBarobillString(env, "GetErrString", [["CERTKEY", key], ["ErrCode", code]]);
    return barobillErrorText(code, barobillCodeOf(text) === null ? text : null);
  } catch {
    return barobillErrorText(code);
  }
}

function okCheck(message: string): BarobillCheck {
  return { ok: true, code: null, message };
}

async function failCheck(env: BarobillEnv, code: number): Promise<BarobillCheck> {
  return { ok: false, code, message: await barobillErrorMessage(env, code) };
}

function httpCheck(error: unknown): BarobillCheck {
  return { ok: false, code: null, message: error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요. 잠시 뒤 다시 해 주세요." };
}

function parseNtsOption(xml: string): { code: number | null; option: BarobillNtsOption | null } {
  const taxation = Number(xmlText(xml, "TaxationOption") ?? NaN);
  if (!Number.isFinite(taxation)) return { code: -10000, option: null };
  if (taxation < 0) return { code: taxation, option: null };
  return {
    code: null,
    option: {
      taxation,
      taxationLateAllowed: Number(xmlText(xml, "TaxationAddTaxAllowYN") ?? 0) === 1,
      exemption: Number(xmlText(xml, "TaxExemptionOption") ?? 1),
      exemptionLateAllowed: Number(xmlText(xml, "TaxExemptionAddTaxAllowYN") ?? 0) === 1
    }
  };
}

/** 만료일 "YYYY-MM-DD"(문서) · "YYYYMMDD"도 받아 줌 · 실패 코드(음수)면 null */
function expireDateOf(value: string): string | null {
  const text = value.trim();
  const dashed = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (dashed) return `${dashed[1]}-${dashed[2]}-${dashed[3]}`;
  const plain = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  return plain ? `${plain[1]}-${plain[2]}-${plain[3]}` : null;
}

/** 계정 목록(GetCorpMemberContacts 결과 Contact[]) — 실패면 Contact[0].ContactName이 음수 코드 */
function parseAccounts(xml: string): { code: number | null; accounts: BarobillAccount[] } {
  const accounts: BarobillAccount[] = [];
  for (const block of xmlBlocks(xml, "Contact")) {
    const id = (xmlText(block, "ID") ?? "").trim();
    const name = (xmlText(block, "ContactName") ?? "").trim();
    if (!id) {
      const code = barobillCodeOf(name);
      if (code !== null && accounts.length === 0) return { code, accounts: [] };
      continue;
    }
    if (!accounts.some((account) => account.id === id)) accounts.push({ id: id.slice(0, 40), name: name.slice(0, 40) });
  }
  return { code: null, accounts: accounts.slice(0, 50) };
}

/** 이 환경의 계정 목록(못 읽으면 accounts null + 까닭) */
async function readAccounts(env: BarobillEnv, key: string, corpNum: string): Promise<{ accounts: BarobillAccount[] | null; error: BarobillCheck | null }> {
  try {
    const parsed = parseAccounts(await callBarobill(env, "TI", "GetCorpMemberContacts", [["CERTKEY", key], ["CorpNum", corpNum], ["CheckCorpNum", corpNum]]));
    if (parsed.code !== null) return { accounts: null, error: await failCheck(env, parsed.code) };
    return { accounts: parsed.accounts, error: null };
  } catch (error) {
    return { accounts: null, error: httpCheck(error) };
  }
}

function accountIdsText(accounts: BarobillAccount[]) {
  return accounts.slice(0, 5).map((account) => `'${account.id}'`).join(", ") + (accounts.length > 5 ? ` 외 ${accounts.length - 5}개` : "");
}

/** 바로빌 아이디 확인(화면 '바로빌 아이디' 줄) — 저장한 아이디가 이 환경에 있는지, 없으면 무엇을 대신 쓰는지 */
function accountCheck(env: BarobillEnv, savedId: string, accounts: BarobillAccount[] | null, readError: BarobillCheck | null): BarobillCheck & BarobillAccountPick {
  const pick = pickBarobillUserId(env, savedId, accounts);
  const where = env === "live" ? "운영 서버" : "시험 서버";
  if (pick.how === "exact") return { ok: true, code: null, message: `바로빌 아이디 '${pick.userId}'를 ${where}에서 확인했어요.`, ...pick };
  if (pick.how === "case") return { ok: true, code: null, message: `${where}에는 대소문자만 다른 '${pick.userId}'로 있어 그 글자 그대로 써요.`, ...pick };
  if (pick.how === "test") {
    const message = savedId
      ? `시험 서버에는 '${savedId}' 계정이 없어 시험 서버 계정 '${pick.userId}'로 써요. 운영으로 바꾸면 저장한 '${savedId}'를 써요.`
      : `시험 서버 계정 '${pick.userId}'로 써요. 운영으로 바꾸기 전에 운영 바로빌 아이디를 넣어 주세요.`;
    return { ok: true, code: null, message, ...pick };
  }
  if (pick.how === "unknown") {
    const why = readError ? ` (${readError.message})` : "";
    return { ok: Boolean(pick.userId), code: readError?.code ?? null, message: pick.userId ? `바로빌 계정 목록을 읽지 못해 저장한 아이디 '${pick.userId}'를 그대로 써요${why}.` : `바로빌 아이디를 넣어 주세요${why}.`, ...pick };
  }
  const list = accounts && accounts.length > 0 ? ` ${where}에 있는 아이디: ${accountIdsText(accounts)}.` : "";
  const message = accounts && accounts.length === 0
    ? `${where}에서 두고 사업자 아래 바로빌 계정을 찾지 못했어요. 바로빌 개발자센터 콘솔 › 회원사 관리에서 두고 회원사를 골라 계정을 추가한 뒤 '연결 다시 확인'을 눌러 주세요.`
    : savedId
      ? `${where}에 바로빌 아이디 '${savedId}'가 없어요.${list} 맞는 아이디로 저장해 주세요.`
      : `바로빌 아이디를 넣어 주세요.${list}`;
  return { ok: false, code: null, message, ...pick };
}

let statusCache: { at: number; key: string; view: BarobillStatusView; accountsError: BarobillCheck | null } | null = null;

export function resetBarobillForTest() {
  statusCache = null;
}

function readyOf(problems: string[], connection: BarobillCheck | null, certificate: BarobillCheck | null, account: BarobillCheck | null) {
  return problems.length === 0 && Boolean(connection?.ok) && Boolean(certificate?.ok) && Boolean(account?.ok);
}

/** 1분 기억한 상태에 지금 설정을 얹음 — 다른 서버가 아이디를 바꿔 저장했으면 기억한 계정 목록으로 아이디 확인만 다시 */
function withSettings(cached: NonNullable<typeof statusCache>, settings: BarobillSettings): BarobillStatusView {
  const { view } = cached;
  if (view.settings.userId === settings.userId) return { ...view, settings };
  const problems = view.problems.filter((problem) => problem !== MISSING_USER_ID);
  if (!settings.userId) problems.push(MISSING_USER_ID);
  const account = view.connection?.ok ? accountCheck(view.env, settings.userId, view.accounts, cached.accountsError) : view.account;
  return { ...view, settings, problems, account, ready: readyOf(problems, view.connection, view.certificate, account) };
}

/**
 * 연결 상태(읽기만 — 바로빌·DB를 바꾸지 않음). refresh면 1분 기억을 무시하고 다시 물음.
 * 연동인증키·공급자 사업자번호가 없으면 바로빌에 묻지 않고 채울 것만 알려 줍니다.
 */
export async function getBarobillStatus(options: { refresh?: boolean } = {}): Promise<BarobillStatusView> {
  const env = barobillEnv();
  const [settings, hometax] = await Promise.all([readBarobillSettings(), getHometaxSettings()]);
  const key = certKey();
  const corpNum = hometax.supplier.businessNumber.replace(/\D/g, "");
  // 1분 기억은 같은 환경·같은 사업자번호·키 있음/없음이 같을 때만(공급자 정보를 고치면 바로 다시 물음)
  const cacheKey = `${env}|${corpNum}|${key ? "key" : "nokey"}`;
  if (!options.refresh && statusCache && statusCache.key === cacheKey && Date.now() - statusCache.at < STATUS_CACHE_MS) return withSettings(statusCache, settings);
  const problems: string[] = [];
  if (!key) problems.push(`서버에 바로빌 연동인증키가 없어요 — Vercel 환경 변수 BAROBILL_CERT_KEY(${env === "live" ? "운영용" : "테스트용"} 키)를 넣고 다시 배포해 주세요.`);
  if (corpNum.length !== 10) problems.push("공급자(두고푸드) 정보의 사업자등록번호(숫자 10자리)를 먼저 채워 주세요.");
  if (!settings.userId) problems.push(MISSING_USER_ID);
  const base: BarobillStatusView = {
    env,
    keyReady: Boolean(key),
    corpNum,
    settings,
    problems,
    checkedAt: null,
    connection: null,
    balance: null,
    certificate: null,
    ntsOption: null,
    accounts: null,
    account: null,
    ready: false
  };
  if (!key || corpNum.length !== 10) return base;
  const head: Array<[string, string]> = [["CERTKEY", key], ["CorpNum", corpNum]];
  const [balanceResult, certResult, expireResult, ntsResult, accountsResult] = await Promise.allSettled([
    callBarobill(env, "TI", "GetBalanceCostAmountEx", head),
    callBarobillInt(env, "CheckCERTIsValid", head),
    callBarobillString(env, "GetCertificateExpireDate", head),
    callBarobill(env, "TI", "GetNTSSendOption", head),
    readAccounts(env, key, corpNum)
  ]);
  // 연결(연동인증키 + 회원사 연결): 충전 잔액을 물어 확인
  let connection: BarobillCheck;
  let balance: number | null = null;
  if (balanceResult.status === "fulfilled") {
    const amount = Number(xmlDecode(balanceResult.value.trim()));
    if (Number.isFinite(amount) && amount >= 0) {
      balance = Math.round(amount);
      connection = okCheck("연동인증키와 두고홀딩스 회원사 연결을 확인했어요.");
    } else {
      connection = await failCheck(env, Number.isFinite(amount) ? Math.round(amount) : -10000);
    }
  } else {
    connection = httpCheck(balanceResult.reason);
  }
  let certificate: BarobillStatusView["certificate"] = null;
  let ntsOption: BarobillNtsOption | null = null;
  let accounts: BarobillAccount[] | null = null;
  let accountsError: BarobillCheck | null = null;
  let account: BarobillStatusView["account"] = null;
  if (connection.ok) {
    const expireDate = expireResult.status === "fulfilled" ? expireDateOf(expireResult.value) : null;
    if (certResult.status === "fulfilled") {
      certificate = certResult.value === 1
        ? { ...okCheck(expireDate ? `공동인증서가 등록되어 있어요(${expireDate}까지).` : "공동인증서가 등록되어 있어요."), expireDate }
        : { ...(await failCheck(env, certResult.value < 0 ? certResult.value : -10000)), expireDate };
    } else {
      certificate = { ...httpCheck(certResult.reason), expireDate };
    }
    if (ntsResult.status === "fulfilled") ntsOption = parseNtsOption(ntsResult.value).option;
    const read = accountsResult.status === "fulfilled" ? accountsResult.value : { accounts: null, error: httpCheck(accountsResult.reason) };
    accounts = read.accounts;
    accountsError = read.error;
    account = accountCheck(env, settings.userId, accounts, accountsError);
  }
  const view: BarobillStatusView = {
    ...base,
    checkedAt: new Date().toISOString(),
    connection,
    balance,
    certificate,
    ntsOption,
    accounts,
    account,
    ready: readyOf(problems, connection, certificate, account)
  };
  // 기록에는 아이디·이름을 남기지 않음(계정 수와 고른 방법만)
  console.info(`[barobill] status ${JSON.stringify({ env, connection: connection.ok ? "ok" : connection.code, certificate: certificate ? (certificate.ok ? "ok" : certificate.code) : null, balance: balance !== null, nts: ntsOption?.taxation ?? null, accounts: accounts ? accounts.length : null, account: account ? account.how : null })}`);
  statusCache = { at: Date.now(), key: cacheKey, view, accountsError };
  return view;
}

/** 바로빌을 부를 준비물(연동인증키·공급자 사업자번호) — 모자라면 알아듣는 말로 막음(바로빌에 묻지 않음) */
export async function barobillKeyContext() {
  const env = barobillEnv();
  const key = certKey();
  if (!key) fail("서버에 바로빌 연동인증키가 없어요(Vercel 환경 변수 BAROBILL_CERT_KEY).");
  const [settings, hometax] = await Promise.all([readBarobillSettings(), getHometaxSettings()]);
  const corpNum = hometax.supplier.businessNumber.replace(/\D/g, "");
  if (corpNum.length !== 10) fail("공급자(두고푸드) 정보의 사업자등록번호를 먼저 채워 주세요.");
  return { env, key, corpNum, settings, hometax };
}

/** 바로빌 아이디가 필요한 일(발행·화면 열기) 준비물 — 이 환경(시험/운영)에 있는 아이디로(계정 목록을 못 읽으면 저장한 아이디 그대로) */
export async function barobillContext() {
  const base = await barobillKeyContext();
  if (!base.settings.userId) fail("두고홀딩스 바로빌 아이디를 먼저 넣어 주세요.");
  const { accounts, error: readError } = await readAccounts(base.env, base.key, base.corpNum);
  const account = accountCheck(base.env, base.settings.userId, accounts, readError);
  if (!account.ok || !account.userId) fail(account.message);
  return { ...base, userId: account.userId, how: account.how };
}

/** 바로빌 화면 주소(60초 안에 열어야 함 — 바로빌 아이디로 로그인된 채 열림) */
export async function getBarobillPageUrl(page: unknown): Promise<{ page: BarobillPage; url: string; env: BarobillEnv }> {
  if (!isBarobillPage(page)) fail("열 바로빌 화면을 확인해 주세요.");
  const { env, key, corpNum, userId, how } = await barobillContext();
  const account = { userId, how };
  let result: string;
  try {
    result = await callBarobillString(env, "GetBaroBillURL", [["CERTKEY", key], ["CorpNum", corpNum], ["ID", account.userId], ["PWD", ""], ["TOGO", page]]);
  } catch (error) {
    fail(error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요.", 502);
  }
  const code = barobillCodeOf(result);
  if (code !== null) fail(await barobillErrorMessage(env, code));
  if (!/^https?:\/\//i.test(result)) fail("바로빌이 주소를 돌려주지 않았어요. 잠시 뒤 다시 해 주세요.", 502);
  console.info(`[barobill] page ${JSON.stringify({ env, page, account: account.how })}`);
  return { page, url: result, env };
}
