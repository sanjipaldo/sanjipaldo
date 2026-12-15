// 입/출금 계좌 조회(2026-12-15 — services/bank-account-log.ts · 공용 규칙 packages/shared/src/bank-account-log.ts).
// 진짜 바로빌·은행에는 접속하지 않습니다: 가짜 바로빌(GetBankAccountEx2 · GetPeriodBankAccountTransLog · RegistBankAccountLogMemo ·
// GetBankAccountLogURL · GetBankAccountManagementURL)이 하나은행(두 쪽)·국민은행 계좌의 입금·출금을 돌려줍니다. 오늘은 2026-12-14로 고정합니다.
//  · 기본 기간 일주일(7일 전 ~ 오늘) · 두 계좌를 합쳐 최근 것부터 · 계좌마다 마지막 잔액·수집주기 · 응답·기록에 계좌번호 전체·연동인증키 없음
//  · 같은 기간 1분 안이면 바로빌에 다시 묻지 않음 · '조회'(fresh)는 10초 뒤부터 다시 · 시간이 모자라면 읽은 데까지(partial)
//  · 메모 = 바로빌 입출금내역 메모(계좌번호는 서버가 열쇠로 다시 찾음) · 기간 검사 400 · 로그인 없음 401 · 공개 단가표 바뀜 표시 안 올림
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bankLogCsv, bankLogMatches, bankLogPresetOf, bankLogPresetRange, bankLogRangeProblem, bankLogTotals, type BankLogMemoResult, type BankLogView } from "@repo/shared/bank-account-log";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "bank-account-log-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const client = await import("../services/barobill-client");
const barobill = await import("../services/barobill");
const bankLog = await import("../services/bank-account-log");
const { bankAccountKey } = await import("../services/purchase-reconcile");

// 시험용 가짜 키(UUID 모양 — 진짜 키 아님). 응답·기록에 이 글자가 나오면 안 됨
const FAKE_KEY = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const HANA = "12345678901234";
const KB = "98765432109876";
const SUPPLIER = { businessNumber: "111-22-33333", branchNumber: "", companyName: "(주)두고홀딩스", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };
const TODAY = new Date("2026-12-14T03:00:00.000Z");

type Call = { method: string; body: string };
let calls: Call[] = [];
let logs: Record<string, string[][]> = {};
let accountsXml = "";
let memoResult = "1";
let onLogPage: ((account: string, page: number) => void) | null = null;

function envelope(method: string, inner: string) {
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method}Response xmlns="http://ws.baroservice.com/"><${method}Result>${inner}</${method}Result></${method}Response></soap:Body></soap:Envelope>`;
}

const tag = (body: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1] ?? "";

function account(num: string, bank: string, alias: string, cycle: string) {
  return `<BankAccountEx><CollectCycle>${cycle}</CollectCycle><BankCode>X</BankCode><BankName>${bank}</BankName><BankAccountType>C</BankAccountType><BankAccountNum>${num}</BankAccountNum><Alias>${alias}</Alias><Usage>운영</Usage></BankAccountEx>`;
}

/** 입출금 한 줄(보낸 분·받는 분 = 비고1) */
function log(num: string, ref: string, at: string, kind: "입금" | "출금", amount: number, balance: number, remark1: string, remark2 = "", memo = "") {
  const deposit = kind === "입금" ? amount : 0;
  const withdraw = kind === "출금" ? amount : 0;
  return `<BankAccountTransLog><CorpNum>1112233333</CorpNum><BankAccountNum>${num}</BankAccountNum><TransRefKey>${ref}</TransRefKey><TransDirection>${kind}</TransDirection><Deposit>${deposit}</Deposit><Withdraw>${withdraw}</Withdraw><Balance>${balance}</Balance><TransDT>${at}</TransDT><TransType>인터넷</TransType><TransOffice>본점</TransOffice><TransRemark1>${remark1}</TransRemark1><TransRemark2>${remark2}</TransRemark2><CurrencyCode>KRW</CurrencyCode><CmsCode></CmsCode><Memo>${memo}</Memo></BankAccountTransLog>`;
}

function answer(method: string, body: string): string {
  if (method === "GetCorpMemberContacts") return "<Contact><ID>doogo_holdings</ID><ContactName>정산 담당</ContactName></Contact>";
  if (method === "GetBankAccountEx2") return accountsXml;
  if (method === "GetPeriodBankAccountTransLog") {
    const num = tag(body, "BankAccountNum");
    const page = Number(tag(body, "CurrentPage")) || 1;
    onLogPage?.(num, page);
    const pages = logs[num] ?? [];
    const items = pages[page - 1] ?? [];
    return `<CurrentPage>${page}</CurrentPage><CountPerPage>100</CountPerPage><MaxIndex>${pages.flat().length}</MaxIndex><MaxPageNum>${pages.length}</MaxPageNum><BankAccountLogList>${items.join("")}</BankAccountLogList>`;
  }
  if (method === "RegistBankAccountLogMemo") return memoResult;
  if (method === "GetBankAccountLogURL") return "https://test.barobill.co.kr/bankaccount/log?token=abc";
  if (method === "GetBankAccountManagementURL") return "https://test.barobill.co.kr/bankaccount/manage?token=abc";
  if (method === "GetErrString") return "바로빌 오류";
  return "";
}

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
  await resetDatabase();
  bankLog.resetBankAccountLogForTest();
  barobill.resetBarobillForTest();
  await executeSql("DELETE FROM baljuora_sync_store");
  calls = [];
  memoResult = "1";
  onLogPage = null;
  accountsXml = account(HANA, "하나은행", "운영 입금", "MINUTE10") + account(KB, "국민은행", "", "HOUR1");
  logs = {
    [HANA]: [
      [
        log(HANA, "H-0005", "20261214093000", "입금", 1_250_000, 9_250_000, "나도건강", "12월 정산"),
        log(HANA, "H-0004", "20261213170500", "출금", 550_000, 8_000_000, "바다상회"),
        log(HANA, "H-0003", "20261212101500", "입금", 330_000, 8_550_000, "김하늘", "", "11월 미수 입금")
      ],
      [
        log(HANA, "H-0002", "20261208110000", "입금", 120_000, 8_220_000, "봄날마트"),
        log(HANA, "H-0001", "20261207090000", "출금", 1_000_000, 8_100_000, "건물임대료", "12월분")
      ]
    ],
    [KB]: [
      [
        log(KB, "K-0002", "20261213120000", "입금", 45_000, 1_045_000, "이마트에브리데이"),
        log(KB, "K-0001", "20261210080000", "출금", 15_000, 1_000_000, "카드대금")
      ]
    ]
  };
  process.env.BAROBILL_CERT_KEY = FAKE_KEY;
  delete process.env.BAROBILL_ENV;
  client.setBarobillTransportForTest(async (_url, init) => {
    const method = (init.headers.SOAPAction ?? "").replace(/^"http:\/\/ws\.baroservice\.com\//, "").replace(/"$/, "");
    calls.push({ method, body: init.body });
    return { status: 200, text: async () => envelope(method, answer(method, init.body)) };
  });
});

afterEach(() => {
  client.setBarobillTransportForTest(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete process.env.BAROBILL_CERT_KEY;
  delete process.env.BAROBILL_ENV;
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function call<T>(admin: string | null, path: string, method = "GET", body?: unknown) {
  const init = body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = admin ? await fetchWithAuth(app, admin, `/api/baljuora${path}`, init) : await app.fetch(new Request(`http://localhost/api/baljuora${path}`, init));
  const text = await res.text();
  const parsed = JSON.parse(text) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message, text };
}

async function seed(admin: string) {
  const hometax = await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER });
  expect(hometax.ok, hometax.message).toBe(true);
  const saved = await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings" });
  expect(saved.ok, saved.message).toBe(true);
}

const logCalls = () => calls.filter((item) => item.method === "GetPeriodBankAccountTransLog");

describe("공용 규칙", () => {
  it("빠른 기간(발주오라와 같게: 일주일 = 7일 전부터 · 15일 = 15일 전부터) · 지금 기간이 어느 것인지", () => {
    expect(bankLogPresetRange("today", "2026-12-15")).toEqual({ from: "2026-12-15", to: "2026-12-15" });
    expect(bankLogPresetRange("week", "2026-12-15")).toEqual({ from: "2026-12-08", to: "2026-12-15" });
    expect(bankLogPresetRange("half", "2026-12-15")).toEqual({ from: "2026-11-30", to: "2026-12-15" });
    expect(bankLogPresetRange("month", "2026-12-15")).toEqual({ from: "2026-11-15", to: "2026-12-15" });
    expect(bankLogPresetOf("2026-11-30", "2026-12-15", "2026-12-15")).toBe("half");
    expect(bankLogPresetOf("2026-11-30", "2026-12-14", "2026-12-15")).toBeNull();
  });

  it("기간 검사: 형식 · 시작이 늦음 · 아직 오지 않은 날 · 200일(바로빌 한도)", () => {
    expect(bankLogRangeProblem("2026-12-01", "2026-12-15", "2026-12-15")).toBeNull();
    expect(bankLogRangeProblem("2026-12-1", "2026-12-15", "2026-12-15")).toContain("2026-12-15처럼");
    expect(bankLogRangeProblem("2026-02-30", "2026-03-15", "2026-12-15")).toContain("2026-12-15처럼");
    expect(bankLogRangeProblem("2026-12-10", "2026-12-01", "2026-12-15")).toContain("늦어요");
    expect(bankLogRangeProblem("2026-12-16", "2026-12-20", "2026-12-15")).toContain("오지 않은");
    expect(bankLogRangeProblem("2026-05-29", "2026-12-15", "2026-12-15")).toContain("200일");
    expect(bankLogRangeProblem("2026-05-30", "2026-12-15", "2026-12-15")).toBeNull();
  });

  it("검색(보낸 분·내용·메모, 띄어쓰기 무시 · 숫자는 금액) · 합계 · 엑셀(CSV)", () => {
    const row = { counterpart: "나도 건강", detail: "12월 정산 · 인터넷", memo: "확인 완료", amount: 1_250_000 };
    expect(bankLogMatches(row, "나도건강")).toBe(true);
    expect(bankLogMatches(row, "정산")).toBe(true);
    expect(bankLogMatches(row, "확인")).toBe(true);
    expect(bankLogMatches(row, "1,250,000")).toBe(true);
    expect(bankLogMatches(row, "250000원")).toBe(true);
    expect(bankLogMatches(row, "12")).toBe(true);
    expect(bankLogMatches(row, "바다")).toBe(false);
    expect(bankLogMatches(row, "999")).toBe(false);
    expect(bankLogTotals([{ direction: "in", amount: 100 }, { direction: "out", amount: 30 }, { direction: "in", amount: 5 }, { direction: "other", amount: 7 }])).toEqual({ count: 4, inCount: 2, inAmount: 105, outCount: 1, outAmount: 30 });
    const csv = bankLogCsv([{ id: "a|1", account: "a", ref: "1", date: "2026-12-14", time: "09:30:00", direction: "in", amount: 1000, balance: 5000, counterpart: "콤마, 회사", detail: "따옴표 \"정산\"", memo: "" }], [{ key: "a", bankName: "하나은행", tail: "1234", alias: "운영", cycle: "MINUTE10", balance: 5000, balanceAt: null, rows: 1, error: null }]);
    expect(csv.split("\r\n")).toEqual([
      "입출금일시,구분,내 계좌,보낸 분·받는 분,거래 내용,입금액,출금액,잔액,메모",
      "2026-12-14 09:30:00,입금,하나은행 1234 (운영),\"콤마, 회사\",\"따옴표 \"\"정산\"\"\",1000,,5000,"
    ]);
  });
});

describe("입/출금 계좌 조회 API", () => {
  it("바로빌 연동인증키가 없으면 바로빌에 묻지 않고 까닭만(ready false)", async () => {
    const admin = await adminToken();
    await seed(admin);
    delete process.env.BAROBILL_CERT_KEY;
    calls = [];
    const result = await call<BankLogView>(admin, "/admin/bank-account");
    expect(result.ok, result.message).toBe(true);
    expect(result.data.barobill.ready).toBe(false);
    expect(result.data.barobill.problem).toContain("BAROBILL_CERT_KEY");
    expect(result.data.rows).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("기본 일주일 · 두 계좌 입금·출금을 합쳐 최근 것부터 · 계좌마다 잔액·수집주기 · 계좌번호 전체·키 없음 · 기록은 건수만", async () => {
    const admin = await adminToken();
    await seed(admin);
    const info = vi.spyOn(console, "info");
    calls = [];
    const result = await call<BankLogView>(admin, "/admin/bank-account");
    expect(result.ok, result.message).toBe(true);
    const view = result.data;
    expect(view).toMatchObject({ env: "test", from: "2026-12-07", to: "2026-12-14", cached: false, partial: false, truncated: false, error: null, total: 7 });
    expect(view.barobill).toEqual({ ready: true, problem: null });
    expect(view.accounts).toEqual([
      { key: bankAccountKey(HANA), bankName: "하나은행", tail: "1234", alias: "운영 입금", cycle: "MINUTE10", balance: 9_250_000, balanceAt: "2026-12-14T09:30:00", rows: 5, error: null },
      { key: bankAccountKey(KB), bankName: "국민은행", tail: "9876", alias: "", cycle: "HOUR1", balance: 1_045_000, balanceAt: "2026-12-13T12:00:00", rows: 2, error: null }
    ]);
    expect(view.rows.map((row) => row.ref)).toEqual(["H-0005", "H-0004", "K-0002", "H-0003", "K-0001", "H-0002", "H-0001"]);
    expect(view.rows[0]).toEqual({
      id: `${bankAccountKey(HANA)}|H-0005`, account: bankAccountKey(HANA), ref: "H-0005", date: "2026-12-14", time: "09:30:00",
      direction: "in", amount: 1_250_000, balance: 9_250_000, counterpart: "나도건강", detail: "12월 정산 · 인터넷 · 본점", memo: ""
    });
    expect(view.rows.find((row) => row.ref === "H-0004")).toMatchObject({ direction: "out", amount: 550_000, counterpart: "바다상회" });
    expect(view.rows.find((row) => row.ref === "H-0003")?.memo).toBe("11월 미수 입금");
    // 바로빌에 보낸 것: 입금·출금 모두(1) · 최근 것부터(2) · 100건씩 · 하나은행은 2쪽까지
    const sent = logCalls();
    expect(sent.map((item) => [tag(item.body, "BankAccountNum"), tag(item.body, "CurrentPage")])).toEqual([[HANA, "1"], [HANA, "2"], [KB, "1"]]);
    for (const item of sent) {
      expect([tag(item.body, "TransDirection"), tag(item.body, "OrderDirection"), tag(item.body, "CountPerPage"), tag(item.body, "StartDate"), tag(item.body, "EndDate"), tag(item.body, "ID")]).toEqual(["1", "2", "100", "20261207", "20261214", "doogo_holdings"]);
    }
    expect(calls.find((item) => item.method === "GetBankAccountEx2")?.body).toContain("<AvailOnly>1</AvailOnly>");
    // 응답에 계좌번호 전체·연동인증키 없음
    expect(result.text).not.toContain(HANA);
    expect(result.text).not.toContain(KB);
    expect(result.text).not.toContain(FAKE_KEY);
    // 기록: 건수·날짜 수만(계좌번호·금액·이름 없음)
    const lines = info.mock.calls.map((args) => String(args[0])).filter((line) => line.startsWith("[bank-account-log]"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"accounts":2');
    expect(lines[0]).toContain('"rows":7');
    for (const secret of [HANA, KB, "1250000", "나도건강", "바다상회", FAKE_KEY]) expect(lines[0]).not.toContain(secret);
  });

  it("같은 기간을 1분 안에 다시 부르면 바로빌에 다시 묻지 않음 · '조회'(fresh)는 10초 뒤부터 다시 읽음", async () => {
    const admin = await adminToken();
    await seed(admin);
    calls = [];
    const first = await call<BankLogView>(admin, "/admin/bank-account?from=2026-12-01&to=2026-12-14");
    expect(first.data.cached).toBe(false);
    const after = logCalls().length;
    expect(after).toBe(3);
    const again = await call<BankLogView>(admin, "/admin/bank-account?from=2026-12-01&to=2026-12-14");
    expect(again.data.cached).toBe(true);
    expect(again.data.fetchedAt).toBe(first.data.fetchedAt);
    const quickFresh = await call<BankLogView>(admin, "/admin/bank-account?from=2026-12-01&to=2026-12-14&fresh=1");
    expect(quickFresh.data.cached).toBe(true);
    expect(logCalls()).toHaveLength(after);
    // 다른 기간은 따로
    await call<BankLogView>(admin, "/admin/bank-account?from=2026-12-10&to=2026-12-14");
    expect(logCalls()).toHaveLength(after * 2);
    vi.setSystemTime(new Date(TODAY.getTime() + 11_000));
    const fresh = await call<BankLogView>(admin, "/admin/bank-account?from=2026-12-01&to=2026-12-14&fresh=1");
    expect(fresh.data.cached).toBe(false);
    expect(logCalls()).toHaveLength(after * 3);
    vi.setSystemTime(new Date(TODAY.getTime() + 61_000));
    const cachedAgain = await call<BankLogView>(admin, "/admin/bank-account?from=2026-12-01&to=2026-12-14");
    expect(cachedAgain.data.cached).toBe(true);
    vi.setSystemTime(new Date(TODAY.getTime() + 72_000));
    const stale = await call<BankLogView>(admin, "/admin/bank-account?from=2026-12-01&to=2026-12-14");
    expect(stale.data.cached).toBe(false);
  });

  it("시간이 모자라면 읽은 데까지(partial) · 남은 계좌는 읽지 않음", async () => {
    const admin = await adminToken();
    await seed(admin);
    onLogPage = (num, page) => {
      // 하나은행 1쪽을 읽는 데 23초가 걸린 것처럼
      if (num === HANA && page === 1) vi.setSystemTime(new Date(Date.now() + 23_000));
    };
    calls = [];
    const result = await call<BankLogView>(admin, "/admin/bank-account");
    expect(result.ok, result.message).toBe(true);
    expect(result.data.partial).toBe(true);
    expect(result.data.rows.map((row) => row.ref)).toEqual(["H-0005", "H-0004", "H-0003"]);
    expect(result.data.accounts.map((item) => item.rows)).toEqual([3, 0]);
    expect(result.data.total).toBe(5);
    expect(result.data.truncated).toBe(true);
    expect(logCalls()).toHaveLength(1);
  });

  it("계좌가 없으면 안내 · 한 계좌만 바로빌 오류면 그 계좌에만 까닭 · 목록 오류 코드는 문구로", async () => {
    const admin = await adminToken();
    await seed(admin);
    accountsXml = "";
    const none = await call<BankLogView>(admin, "/admin/bank-account");
    expect(none.ok).toBe(true);
    expect(none.data.error).toContain("등록된 계좌가 없어요");
    expect(none.data.accounts).toEqual([]);

    bankLog.resetBankAccountLogForTest();
    accountsXml = account(HANA, "하나은행", "운영 입금", "MINUTE10") + account(KB, "국민은행", "", "HOUR1");
    logs[KB] = [];
    const original = answer;
    client.setBarobillTransportForTest(async (_url, init) => {
      const method = (init.headers.SOAPAction ?? "").replace(/^"http:\/\/ws\.baroservice\.com\//, "").replace(/"$/, "");
      calls.push({ method, body: init.body });
      const inner = method === "GetPeriodBankAccountTransLog" && tag(init.body, "BankAccountNum") === KB ? "<CurrentPage>-50102</CurrentPage>" : original(method, init.body);
      return { status: 200, text: async () => envelope(method, inner) };
    });
    const oneFails = await call<BankLogView>(admin, "/admin/bank-account");
    expect(oneFails.ok).toBe(true);
    expect(oneFails.data.error).toBeNull();
    expect(oneFails.data.accounts[0].error).toBeNull();
    expect(oneFails.data.accounts[1].error).toBeTruthy();
    expect(oneFails.data.rows).toHaveLength(5);

    bankLog.resetBankAccountLogForTest();
    accountsXml = "<BankAccountEx><BankAccountNum>-50101</BankAccountNum></BankAccountEx>";
    const listFails = await call<BankLogView>(admin, "/admin/bank-account?fresh=1");
    expect(listFails.ok).toBe(true);
    expect(listFails.data.error).toBeTruthy();
    expect(listFails.data.rows).toEqual([]);
  });

  it("기간 검사 400 · 로그인 없음 401", async () => {
    const admin = await adminToken();
    await seed(admin);
    for (const query of ["from=2026-12-10&to=2026-12-01", "from=2026-05-01&to=2026-12-14", "from=2026-12-20&to=2026-12-21", "from=20261201&to=2026-12-14"]) {
      const result = await call<BankLogView>(admin, `/admin/bank-account?${query}`);
      expect(result.status, query).toBe(400);
    }
    expect((await call(null, "/admin/bank-account")).status).toBe(401);
    expect((await call(null, "/admin/bank-account/memo", "POST", { account: bankAccountKey(HANA), ref: "H-0005", memo: "x" })).status).toBe(401);
    expect((await call(null, "/admin/bank-account/barobill-url", "POST", { page: "log" })).status).toBe(401);
  });

  it("메모: 바로빌 입출금내역 메모로(계좌번호는 서버가 열쇠로 찾음) · 기억한 결과에도 바로 · 공개 단가표 바뀜 표시 안 올림 · 오류", async () => {
    const admin = await adminToken();
    await seed(admin);
    const before = await call<BankLogView>(admin, "/admin/bank-account");
    expect(before.data.rows[0].memo).toBe("");
    const revision = async () => ((await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'catalog_revision'")) as unknown as { rows: Array<{ value: string }> }).rows?.[0]?.value ?? null;
    const revisionBefore = await revision();
    calls = [];
    const saved = await call<BankLogMemoResult>(admin, "/admin/bank-account/memo", "POST", { account: bankAccountKey(HANA), ref: "H-0005", memo: "  12월 정산   입금 확인 " });
    expect(saved.ok, saved.message).toBe(true);
    expect(saved.data).toMatchObject({ id: `${bankAccountKey(HANA)}|H-0005`, memo: "12월 정산 입금 확인" });
    const sent = calls.find((item) => item.method === "RegistBankAccountLogMemo");
    expect(sent).toBeTruthy();
    expect([tag(sent!.body, "BankAccountNum"), tag(sent!.body, "TransRefKey"), tag(sent!.body, "Memo")]).toEqual([HANA, "H-0005", "12월 정산 입금 확인"]);
    // 계좌 목록은 조회 때 기억한 것으로(다시 묻지 않음)
    expect(calls.filter((item) => item.method === "GetBankAccountEx2")).toHaveLength(0);
    expect(saved.text).not.toContain(HANA);
    const after = await call<BankLogView>(admin, "/admin/bank-account");
    expect(after.data.cached).toBe(true);
    expect(after.data.rows[0].memo).toBe("12월 정산 입금 확인");
    expect(await revision()).toBe(revisionBefore);

    // 너무 긴 메모 · 모르는 계좌 · 잘못된 열쇠 · 바로빌 오류
    expect((await call(admin, "/admin/bank-account/memo", "POST", { account: bankAccountKey(HANA), ref: "H-0005", memo: "가".repeat(101) })).status).toBe(400);
    expect((await call(admin, "/admin/bank-account/memo", "POST", { account: "zz", ref: "H-0005", memo: "x" })).status).toBe(400);
    const unknown = await call(admin, "/admin/bank-account/memo", "POST", { account: "0123456789abcdef", ref: "H-0005", memo: "x" });
    expect(unknown.status).toBe(404);
    expect(unknown.message).toContain("찾지 못했어요");
    memoResult = "-50201";
    const failed = await call(admin, "/admin/bank-account/memo", "POST", { account: bankAccountKey(KB), ref: "K-0002", memo: "확인" });
    expect(failed.status).toBe(400);
    expect(failed.message).toBeTruthy();
  });

  it("바로빌 화면 주소: 입출금내역(GetBankAccountLogURL) · 계좌 관리 · 모르는 화면 400", async () => {
    const admin = await adminToken();
    await seed(admin);
    calls = [];
    const logPage = await call<{ url: string; page: string }>(admin, "/admin/bank-account/barobill-url", "POST", { page: "log" });
    expect(logPage.ok, logPage.message).toBe(true);
    expect(logPage.data.url).toContain("bankaccount/log");
    const sent = calls.find((item) => item.method === "GetBankAccountLogURL");
    expect(tag(sent!.body, "ID")).toBe("doogo_holdings");
    const manage = await call<{ url: string }>(admin, "/admin/bank-account/barobill-url", "POST", { page: "manage" });
    expect(manage.data.url).toContain("bankaccount/manage");
    expect((await call(admin, "/admin/bank-account/barobill-url", "POST", { page: "hometax" })).status).toBe(400);
  });
});
