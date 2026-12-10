// 바로빌 연결 1단계(2026-12-10 관리자 요청 "세금계산서 발행을 하면 자동으로 바로빌을 연동해서 나갈 수 있게"):
// 연결 상태(연동인증키·회원사 연결·공동인증서·충전 잔액·국세청 전송설정) · 설정 저장 · 바로빌 화면 주소.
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

const HEALTHY: Record<string, () => { status?: number; body: string }> = {
  GetBalanceCostAmountEx: ok("GetBalanceCostAmountEx", "45200.4"),
  CheckCERTIsValid: ok("CheckCERTIsValid", "1"),
  GetCertificateExpireDate: ok("GetCertificateExpireDate", "2027-03-31"),
  GetNTSSendOption: ok("GetNTSSendOption", "<TaxationOption>1</TaxationOption><TaxationAddTaxAllowYN>0</TaxationAddTaxAllowYN><TaxExemptionOption>1</TaxExemptionOption><TaxExemptionAddTaxAllowYN>1</TaxExemptionAddTaxAllowYN>"),
  GetBaroBillURL: ok("GetBaroBillURL", "https://test.barobill.co.kr/join/login_direct.asp?k=abc&amp;togo=CERT"),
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
      ready: true
    });
    expect(status.data.certificate?.message).toContain("2027-03-31");
    expect(status.text).not.toContain(FAKE_KEY);

    expect(calls.map((item) => item.method).sort()).toEqual(["CheckCERTIsValid", "GetBalanceCostAmountEx", "GetCertificateExpireDate", "GetNTSSendOption"]);
    for (const item of calls) {
      expect(item.url).toBe("https://testws.baroservice.com/TI.asmx");
      expect(item.action).toBe(`"http://ws.baroservice.com/${item.method}"`);
      expect(item.body).toContain(`<${item.method} xmlns="http://ws.baroservice.com/"><CERTKEY>${FAKE_KEY}</CERTKEY><CorpNum>1112233333</CorpNum></${item.method}>`);
    }
    const stored = await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'barobill_settings'");
    expect(JSON.stringify(stored)).toContain("doogo_holdings");
    expect(JSON.stringify(stored)).not.toContain(FAKE_KEY);
  });

  it("1분 안에는 다시 묻지 않고, '다시 확인'(refresh=1)이면 바로 다시 물음", async () => {
    const admin = await adminToken();
    await setSupplier(admin);
    await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(calls).toHaveLength(4);
    await call<Status>(admin, "/admin/tax-invoices/barobill");
    expect(calls).toHaveLength(4);
    const again = await call<Status>(admin, "/admin/tax-invoices/barobill?refresh=1");
    expect(again.ok).toBe(true);
    expect(calls).toHaveLength(8);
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
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toContain(`<GetBaroBillURL xmlns="http://ws.baroservice.com/"><CERTKEY>${FAKE_KEY}</CERTKEY><CorpNum>1112233333</CorpNum><ID>doogo_holdings</ID><PWD></PWD><TOGO>CERT</TOGO></GetBaroBillURL>`);

    answers.GetBaroBillURL = ok("GetBaroBillURL", "-11001");
    const wrongId = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "CHRG" });
    expect(wrongId.status).toBe(400);
    expect(wrongId.message).toContain("바로빌 아이디가 맞지 않아요");

    const badPage = await call(admin, "/admin/tax-invoices/barobill/url", "POST", { page: "MAIN" });
    expect(badPage.status).toBe(400);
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
