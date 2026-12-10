// 바로빌 연결 1단계(2026-12-10 관리자 요청 "세금계산서 발행을 하면 자동으로 바로빌을 연동해서 나갈 수 있게"):
// 연결 상태(연동인증키·회원사 연결·바로빌 아이디·공동인증서·충전 잔액·국세청 전송설정) · 설정 저장 · 바로빌 화면 주소.
// 같은 날 -24005("사업자번호와 아이디가 맞지 않습니다" — 운영 아이디로 시험 서버 화면을 엶): 이 환경의 계정 목록(GetCorpMemberContacts)으로 실제로 쓸 아이디를 고름.
// 진짜 바로빌에는 접속하지 않습니다 — setBarobillTransportForTest로 가짜 바로빌(SOAP 응답)을 끼워 요청 모양(주소·SOAPAction·칸 순서)을 확인합니다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "barobill-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const client = await import("../services/barobill-client");
const barobill = await import("../services/barobill");

// 시험용 가짜 키(UUID 모양 — 진짜 키 아님). 응답·저장소에 이 글자가 나오면 안 됨
const FAKE_KEY = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const SUPPLIER = { businessNumber: "111-22-33333", branchNumber: "", companyName: "(주)두고홀딩스", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };

type Call = { url: string; action: string; method: string; body: string };
let calls: Call[] = [];
let answers: Record<string, () => { status?: number; body: string }> = {};

function envelope(method: string, inner: string) {
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><soap:Body><${method}Response xmlns="http://ws.baroservice.com/"><${method}Result>${inner}</${method}Result></${method}Response></soap:Body></soap:Envelope>`;
}

function ok(method: string, inner: string) {
  return () => ({ body: envelope(method, inner) });
}

/** 계정 목록 응답(Contact[] — 메일·전화도 오지만 화면 응답에는 아이디·이름만 실어야 함) */
function contacts(...items: Array<{ id: string; name?: string }>) {
  return ok("GetCorpMemberContacts", items.map((item) => `<Contact><ID>${item.id}</ID><ContactName>${item.name ?? ""}</ContactName><Grade>대리</Grade><Email>${item.id}@contact.test</Email><TEL>02-000-0000</TEL><HP>010-0000-0000</HP></Contact>`).join(""));
}

const HEALTHY: Record<string, () => { status?: number; body: string }> = {
  GetBalanceCostAmountEx: ok("GetBalanceCostAmountEx", "45200.4"),
  CheckCERTIsValid: ok("CheckCERTIsValid", "1"),
  GetCertificateExpireDate: ok("GetCertificateExpireDate", "2027-03-31"),
  GetNTSSendOption: ok("GetNTSSendOption", "<TaxationOption>1</TaxationOption><TaxationAddTaxAllowYN>0</TaxationAddTaxAllowYN><TaxExemptionOption>1</TaxExemptionOption><TaxExemptionAddTaxAllowYN>1</TaxExemptionAddTaxAllowYN>"),
  GetBaroBillURL: ok("GetBaroBillURL", "https://test.barobill.co.kr/join/login_direct.asp?k=abc&amp;togo=CERT"),
  GetCorpMemberContacts: contacts({ id: "doogo_holdings", name: "정산 담당" }),
  GetErrString: ok("GetErrString", "알 수 없는 오류 설명")
};

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sync_store");
  barobill.resetBarobillForTest();
  calls = [];
  answers = { ...HEALTHY };
  process.env.BAROBILL_CERT_KEY = FAKE_KEY;
  delete process.env.BAROBILL_ENV;
  client.setBarobillTransportForTest(async (url, init) => {
    const action = init.headers.SOAPAction ?? "";
    const method = action.replace(/^"http:\/\/ws\.baroservice\.com\//, "").replace(/"$/, "");
    calls.push({ url, action, method, body: init.body });
    const answer = answers[method]?.() ?? { status: 500, body: "<soap:Envelope><soap:Body><soap:Fault><faultstring>모르는 메서드</faultstring></soap:Fault></soap:Body></soap:Envelope>" };
    return { status: answer.status ?? 200, text: async () => answer.body };
  });
});

afterEach(() => {
  client.setBarobillTransportForTest(null);
  delete process.env.BAROBILL_CERT_KEY;
  delete process.env.BAROBILL_ENV;
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function call<T>(admin: string, path: string, method = "GET", body?: unknown) {
  const res = await fetchWithAuth(app, admin, `/api/baljuora${path}`, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  const parsed = JSON.parse(text) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message, text };
}

type Status = {
  env: string;
  keyReady: boolean;
  corpNum: string;
  settings: { userId: string; contactName: string; contactPhone: string; testEmail: string };
  problems: string[];
  checkedAt: string | null;
  connection: { ok: boolean; code: number | null; message: string } | null;
  balance: number | null;
  certificate: { ok: boolean; code: number | null; message: string; expireDate: string | null } | null;
  ntsOption: { taxation: number; taxationLateAllowed: boolean; exemption: number; exemptionLateAllowed: boolean } | null;
  accounts: Array<{ id: string; name: string }> | null;
  account: { ok: boolean; code: number | null; message: string; userId: string | null; how: string } | null;
  ready: boolean;
};

async function setSupplier(admin: string) {
  const saved = await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER });
  expect(saved.ok, saved.message).toBe(true);
}

describe("바로빌 연결 상태", () => {
  it("연동인증키·사업자번호·바로빌 아이디가 없으면 바로빌에 묻지 않고 채울 것을 알려 줌", async () => {
    delete process.env.BAROBILL_CERT_KEY;
    const admin = await adminToken();
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(status.ok, status.message).toBe(true);
    expect(status.data.env).toBe("test");
    expect(status.data.keyReady).toBe(false);
    expect(status.data.problems.join(" ")).toContain("BAROBILL_CERT_KEY");
    expect(status.data.problems.join(" ")).toContain("사업자등록번호");
    expect(status.data.problems.join(" ")).toContain("바로빌 아이디");
    expect(status.data.connection).toBeNull();
    expect(status.data.ready).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("시험 서버에 바른 요청(주소·SOAPAction·칸 순서)을 보내고 잔액·인증서·국세청 전송설정을 보여 줌 — 키는 응답에 없음", async () => {
    const admin = await adminToken();
    await setSupplier(admin);
    const saved = await call<Status>(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings", contactName: "정산 담당", contactPhone: "02-123-4567", testEmail: "me@doogo.test" });
    expect(saved.ok, saved.message).toBe(true);
    calls = [];
    barobill.resetBarobillForTest();

    const status = await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(status.ok, status.message).toBe(true);
    expect(status.data).toMatchObject({
      env: "test",
      keyReady: true,
      corpNum: "1112233333",
      problems: [],
      balance: 45200,
      connection: { ok: true, code: null },
      certificate: { ok: true, code: null, expireDate: "2027-03-31" },
      ntsOption: { taxation: 1, taxationLateAllowed: false, exemption: 1, exemptionLateAllowed: true },
      settings: { userId: "doogo_holdings", contactName: "정산 담당", contactPhone: "02-123-4567", testEmail: "me@doogo.test" },
      accounts: [{ id: "doogo_holdings", name: "정산 담당" }],
      account: { ok: true, code: null, userId: "doogo_holdings", how: "exact" },
      ready: true
    });
    expect(status.data.certificate?.message).toContain("2027-03-31");
    expect(status.data.account?.message).toBe("바로빌 아이디 'doogo_holdings'를 시험 서버에서 확인했어요.");
    expect(status.text).not.toContain(FAKE_KEY);
    // 계정의 메일·전화는 화면 응답에 싣지 않음
    expect(status.text).not.toContain("@contact.test");
    expect(status.text).not.toContain("010-0000-0000");

    expect(calls.map((item) => item.method).sort()).toEqual(["CheckCERTIsValid", "GetBalanceCostAmountEx", "GetCertificateExpireDate", "GetCorpMemberContacts", "GetNTSSendOption"]);
    for (const item of calls) {
      expect(item.url).toBe("https://testws.baroservice.com/TI.asmx");
      expect(item.action).toBe(`"http://ws.baroservice.com/${item.method}"`);
      // WSDL 칸 순서: CERTKEY → CorpNum(→ 계정 목록은 CheckCorpNum)
      const tail = item.method === "GetCorpMemberContacts" ? "<CheckCorpNum>1112233333</CheckCorpNum>" : "";
      expect(item.body).toContain(`<${item.method} xmlns="http://ws.baroservice.com/"><CERTKEY>${FAKE_KEY}</CERTKEY><CorpNum>1112233333</CorpNum>${tail}</${item.method}>`);
    }
    const stored = await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'barobill_settings'");
    expect(JSON.stringify(stored)).toContain("doogo_holdings");
    expect(JSON.stringify(stored)).not.toContain(FAKE_KEY);
  });

  it("1분 안에는 다시 묻지 않고, '다시 확인'(refresh=1)이면 바로 다시 물음", async () => {
    const admin = await adminToken();
    await setSupplier(admin);
    await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(calls).toHaveLength(5);
    await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(calls).toHaveLength(5);
    const again = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(again.ok).toBe(true);
    expect(calls).toHaveLength(10);
  });

  it("운영(BAROBILL_ENV=live)이면 운영 서버로", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    await setSupplier(admin);
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(status.data.env).toBe("live");
    expect(new Set(calls.map((item) => item.url))).toEqual(new Set(["https://ws.baroservice.com/TI.asmx"]));
  });

  it("연동인증키를 못 찾으면(-10002) 연결 실패 안내 · 인증서는 보지 않음", async () => {
    answers.GetBalanceCostAmountEx = ok("GetBalanceCostAmountEx", "-10002");
    const admin = await adminToken();
    await setSupplier(admin);
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(status.data.connection).toMatchObject({ ok: false, code: -10002 });
    expect(status.data.connection?.message).toContain("연동인증키를 찾을 수 없어요");
    expect(status.data.certificate).toBeNull();
    expect(status.data.account).toBeNull();
    expect(status.data.balance).toBeNull();
    expect(status.data.ready).toBe(false);
  });

  it("공동인증서가 없으면(-26001) 인증서 칸만 실패 · 발행 준비 안 됨", async () => {
    answers.CheckCERTIsValid = ok("CheckCERTIsValid", "-26001");
    answers.GetCertificateExpireDate = ok("GetCertificateExpireDate", "-26001");
    const admin = await adminToken();
    await setSupplier(admin);
    await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings" });
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(status.data.connection?.ok).toBe(true);
    expect(status.data.certificate).toMatchObject({ ok: false, code: -26001, expireDate: null });
    expect(status.data.certificate?.message).toContain("공동인증서가 등록되어 있지 않아요");
    expect(status.data.ready).toBe(false);
  });

  it("모르는 오류 코드는 바로빌 GetErrString으로 설명을 받아 옴", async () => {
    answers.GetBalanceCostAmountEx = ok("GetBalanceCostAmountEx", "-24999");
    const admin = await adminToken();
    await setSupplier(admin);
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(status.data.connection?.message).toBe("알 수 없는 오류 설명 (바로빌 오류 -24999)");
    const errCall = calls.find((item) => item.method === "GetErrString");
    expect(errCall?.body).toContain(`<CERTKEY>${FAKE_KEY}</CERTKEY><ErrCode>-24999</ErrCode>`);
  });

  it("바로빌 서버 오류(SOAP Fault)·연결 끊김이면 이유를 보여 주고 키 모양 글자는 가림", async () => {
    answers.GetBalanceCostAmountEx = () => ({ status: 500, body: `<soap:Envelope><soap:Body><soap:Fault><faultcode>soap:Server</faultcode><faultstring>Server was unable to process request. key=${FAKE_KEY}</faultstring></soap:Fault></soap:Body></soap:Envelope>` });
    const admin = await adminToken();
    await setSupplier(admin);
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(status.data.connection?.ok).toBe(false);
    expect(status.data.connection?.message).toContain("HTTP 500");
    expect(status.data.connection?.message).toContain("(가림)");
    expect(status.text).not.toContain(FAKE_KEY);

    client.setBarobillTransportForTest(async () => {
      throw new TypeError("fetch failed");
    });
    const broken = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(broken.ok).toBe(true);
    expect(broken.data.connection).toMatchObject({ ok: false, message: "바로빌 서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요." });
  });
});

describe("바로빌 설정 · 화면 열기", () => {
  it("바로빌 아이디·메일 모양을 검사하고, 비밀 값은 받지 않음", async () => {
    const admin = await adminToken();
    const bad = await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "두고 홀딩스!", testEmail: "not-mail" });
    expect(bad.status).toBe(400);
    expect(bad.message).toContain("바로빌 아이디");
    expect(bad.message).toContain("메일");
    const notObject = await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", ["x"]);
    expect(notObject.status).toBe(400);
    const good = await call<Status>(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: " DooGo.Holdings ", contactPhone: "010-1234-5678 (휴대폰)", certKey: FAKE_KEY, password: "secret" });
    expect(good.ok, good.message).toBe(true);
    expect(good.data.settings).toEqual({ userId: "DooGo.Holdings", contactName: "", contactPhone: "010-1234-5678", testEmail: "" });
    const stored = await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'barobill_settings'");
    expect(JSON.stringify(stored)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(stored)).not.toContain("secret");
  });

  it("공동인증서 등록 화면 주소: 바로빌 아이디로 GetBaroBillURL(PWD 빈칸·TOGO) → 주소", async () => {
    const admin = await adminToken();
    await setSupplier(admin);
    const noId = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CERT" });
    expect(noId.status).toBe(400);
    expect(noId.message).toContain("바로빌 아이디");
    await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings" });
    calls = [];
    const opened = await call<{ page: string; url: string; env: string }>(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CERT" });
    expect(opened.ok, opened.message).toBe(true);
    expect(opened.data).toEqual({ page: "CERT", url: "https://test.barobill.co.kr/join/login_direct.asp?k=abc&togo=CERT", env: "test" });
    // 계정 목록으로 아이디를 확인한 뒤 화면 주소
    expect(calls.map((item) => item.method)).toEqual(["GetCorpMemberContacts", "GetBaroBillURL"]);
    expect(calls[1]!.body).toContain(`<GetBaroBillURL xmlns="http://ws.baroservice.com/"><CERTKEY>${FAKE_KEY}</CERTKEY><CorpNum>1112233333</CorpNum><ID>doogo_holdings</ID><PWD></PWD><TOGO>CERT</TOGO></GetBaroBillURL>`);

    answers.GetBaroBillURL = ok("GetBaroBillURL", "-11001");
    const wrongId = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CHRG" });
    expect(wrongId.status).toBe(400);
    expect(wrongId.message).toContain("바로빌 아이디가 맞지 않아요");

    const badPage = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "MAIN" });
    expect(badPage.status).toBe(400);
  });

  it("-24005 재현: 시험 서버에 운영 아이디가 없으면 시험 서버 계정으로 상태·화면을 엶(운영 아이디는 그대로 저장)", async () => {
    // 운영처럼: 시험 서버의 두고 계정은 운영 아이디(doogobiz)와 다름 — 운영 아이디로 화면을 열면 바로빌이 -24005
    answers.GetCorpMemberContacts = contacts({ id: "doogo_test", name: "두고" });
    answers.GetBaroBillURL = () => (calls.at(-1)!.body.includes("<ID>doogo_test</ID>")
      ? ok("GetBaroBillURL", "https://test.barobill.co.kr/direct?k=1")()
      : ok("GetBaroBillURL", "-24005")());
    const admin = await adminToken();
    await setSupplier(admin);
    await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogobiz" });
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(status.data.account).toMatchObject({ ok: true, userId: "doogo_test", how: "test" });
    expect(status.data.account?.message).toBe("시험 서버에는 'doogobiz' 계정이 없어 시험 서버 계정 'doogo_test'로 써요. 운영으로 바꾸면 저장한 'doogobiz'를 써요.");
    expect(status.data.settings.userId).toBe("doogobiz");
    expect(status.data.ready).toBe(true);

    calls = [];
    const opened = await call<{ url: string }>(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CERT" });
    expect(opened.ok, opened.message).toBe(true);
    expect(opened.data.url).toBe("https://test.barobill.co.kr/direct?k=1");
    expect(calls.find((item) => item.method === "GetBaroBillURL")?.body).toContain("<ID>doogo_test</ID>");

    // 계정 목록을 못 읽으면 저장한 아이디 그대로 → 바로빌 -24005는 알아듣는 말로
    answers.GetCorpMemberContacts = () => ({ status: 500, body: "<soap:Envelope><soap:Body><soap:Fault><faultstring>점검 중</faultstring></soap:Fault></soap:Body></soap:Envelope>" });
    const failed = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CERT" });
    expect(failed.status).toBe(400);
    expect(failed.message).toContain("사업자번호와 바로빌 아이디가 맞지 않아요");
    expect(failed.message).toContain("'바로빌 아이디' 줄");
  });

  it("대소문자만 다르면 바로빌에 있는 글자 그대로 씀(운영)", async () => {
    process.env.BAROBILL_ENV = "live";
    answers.GetCorpMemberContacts = contacts({ id: "Doogobiz", name: "두고" });
    const admin = await adminToken();
    await setSupplier(admin);
    await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogobiz" });
    const status = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(status.data.account).toMatchObject({ ok: true, userId: "Doogobiz", how: "case" });
    expect(status.data.account?.message).toContain("대소문자만 다른 'Doogobiz'");
    calls = [];
    const opened = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "TI_SALESBOX" });
    expect(opened.ok, opened.message).toBe(true);
    expect(calls.find((item) => item.method === "GetBaroBillURL")?.body).toContain("<ID>Doogobiz</ID><PWD></PWD><TOGO>TI_SALESBOX</TOGO>");
    expect(new Set(calls.map((item) => item.url))).toEqual(new Set(["https://ws.baroservice.com/TI.asmx"]));
  });

  it("운영 서버에 저장한 아이디가 없으면 막고 그 서버의 아이디를 알려 줌 · 화면 주소도 만들지 않음 · 기록엔 아이디 없음", async () => {
    process.env.BAROBILL_ENV = "live";
    answers.GetCorpMemberContacts = contacts({ id: "doogo_main", name: "대표" }, { id: "doogo_tax", name: "세무" });
    const logged: string[] = [];
    const info = console.info;
    console.info = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
    try {
      const admin = await adminToken();
      await setSupplier(admin);
      await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogobiz" });
      const status = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
      expect(status.data.account).toMatchObject({ ok: false, userId: null, how: "none" });
      expect(status.data.account?.message).toBe("운영 서버에 바로빌 아이디 'doogobiz'가 없어요. 운영 서버에 있는 아이디: 'doogo_main', 'doogo_tax'. 맞는 아이디로 저장해 주세요.");
      expect(status.data.accounts).toEqual([{ id: "doogo_main", name: "대표" }, { id: "doogo_tax", name: "세무" }]);
      expect(status.data.ready).toBe(false);

      calls = [];
      const blocked = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CERT" });
      expect(blocked.status).toBe(400);
      expect(blocked.message).toContain("'doogo_main', 'doogo_tax'");
      expect(calls.map((item) => item.method)).toEqual(["GetCorpMemberContacts"]);

      // 다른 서버가 아이디를 바꿔 저장했으면(1분 기억 안) 기억한 계정 목록으로 아이디 확인만 다시 — 바로빌에 다시 묻지 않음
      await executeSql("UPDATE baljuora_sync_store SET value = ? WHERE key = 'barobill_settings'", [JSON.stringify({ userId: "doogo_tax", contactName: "", contactPhone: "", testEmail: "" })]);
      calls = [];
      const cached = await call<Status>(admin, "/admin/tax-invoices/barobill");
      expect(calls).toHaveLength(0);
      expect(cached.data.account).toMatchObject({ ok: true, userId: "doogo_tax", how: "exact" });
      expect(cached.data.ready).toBe(true);
    } finally {
      console.info = info;
    }
    const barobillLogs = logged.filter((line) => line.startsWith("[barobill]"));
    expect(barobillLogs.some((line) => line.includes('"account":"none"') && line.includes('"accounts":2'))).toBe(true);
    for (const line of barobillLogs) {
      expect(line).not.toContain("doogo");
      expect(line).not.toContain("대표");
    }
  });

  it("계정 목록을 못 읽으면(음수 코드) 저장한 아이디 그대로 · 이유 표시 / 계정이 하나도 없으면 회원사 관리 안내", async () => {
    answers.GetCorpMemberContacts = ok("GetCorpMemberContacts", "<Contact><ContactName>-21000</ContactName></Contact>");
    const admin = await adminToken();
    await setSupplier(admin);
    await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings" });
    const unknown = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(unknown.data.accounts).toBeNull();
    expect(unknown.data.account).toMatchObject({ ok: true, code: -21000, userId: "doogo_holdings", how: "unknown" });
    expect(unknown.data.account?.message).toBe("바로빌 계정 목록을 읽지 못해 저장한 아이디 'doogo_holdings'를 그대로 써요 (알 수 없는 오류 설명 (바로빌 오류 -21000)).");
    expect(unknown.data.ready).toBe(true);

    answers.GetCorpMemberContacts = ok("GetCorpMemberContacts", "");
    const empty = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(empty.data.accounts).toEqual([]);
    expect(empty.data.account).toMatchObject({ ok: false, userId: null, how: "none" });
    expect(empty.data.account?.message).toContain("시험 서버에서 두고 사업자 아래 바로빌 계정을 찾지 못했어요");
    expect(empty.data.account?.message).toContain("회원사 관리");
    expect(empty.data.ready).toBe(false);
  });

  it("연동인증키가 없으면 화면 주소를 만들지 않음", async () => {
    delete process.env.BAROBILL_CERT_KEY;
    const admin = await adminToken();
    await setSupplier(admin);
    await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings" });
    const res = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CERT" });
    expect(res.status).toBe(400);
    expect(res.message).toContain("BAROBILL_CERT_KEY");
    expect(calls).toHaveLength(0);
  });

  it("로그인하지 않으면 401", async () => {
    for (const [path, method] of [["/admin/tax-invoices/barobill", "GET"], ["/admin/tax-invoices/barobill/settings", "PUT"], ["/admin/tax-invoices/barobill/url", "POST"]] as const) {
      const res = await app.fetch(new Request(`http://localhost/api/baljuora${path}`, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" }));
      expect(res.status).toBe(401);
    }
    expect(calls).toHaveLength(0);
  });
});
