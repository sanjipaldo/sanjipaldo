// 공급사 입점 시스템화(2026-12-17): 입점 승인 → 메일(가입 링크) → 공급사가 직접 아이디 만들기 → 입점 정보(서류 사진 JPG·PNG 5MB 미만, PDF 안 됨)
// → 관리자 보기 · 다시 보내기 · 튜토리얼 기록.
// 2026-12-29 관리자 요청: 메일 이름 '공급사 계약서 전달' · 가입 화면에서 입점 정보(사업자 정보·연락처·세금계산서 이메일·정산 계좌)와 서류 사진까지 받고
// 모두 있어야 계정을 만듦 → 첫 로그인은 미리 채운 정보 확인(prefilledAt → confirmedAt) → 공급 계약서 서명 → 튜토리얼. 가입 전 계약서 미리 보기(서명 없음).
// 로컬 테스트 DB · 가짜 SMTP · 가짜 서류 저장소만 씁니다(운영 DB·실제 메일·실제 파일 저장소를 건드리지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  checkOnboardingField,
  cleanOnboardingInfo,
  formatPhoneNumber,
  joinPasswordProblem,
  maskEmail,
  normalizeHomepageUrl,
  onboardingMissing,
  onboardingNeedsConfirm,
  sniffImageType,
  supplierDocProblem
} from "@repo/shared/supplier-onboarding";
import { SUPPLY_CONTRACT_VERSION, supplyContractTermsOf } from "@repo/shared/supply-contract";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "supplier-onboarding-")), "test.db")}`;
for (const key of ["RESEND_API_KEY", "SMTP_USER", "SMTP_PASS", "SMTP_HOST", "SMTP_PORT", "MAIL_NOTIFY_TO", "MAIL_FROM"]) delete process.env[key];
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, openSellerGates, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { startFakeSmtp, decodeMailSubject } = await import("../_test/fake-smtp");
const onboarding = await import("../services/supplier-onboarding");

let smtp: Awaited<ReturnType<typeof startFakeSmtp>>;
const stored: Array<{ key: string; type: string; size: number }> = [];
const storedFiles = new Map<string, { bytes: Uint8Array; contentType: string }>();

beforeAll(async () => {
  await applyMigrations();
  smtp = await startFakeSmtp();
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_USER = "cs.doogo@gmail.com";
  process.env.SMTP_PASS = "abcd efgh ijkl mnop";
  onboarding.setSupplierDocStorageForTest({
    put: async (key, bytes, type) => {
      stored.push({ key, type, size: bytes.length });
      const id = `file-${stored.length}`;
      storedFiles.set(id, { bytes: new Uint8Array(bytes), contentType: type });
      return { id };
    },
    read: async (fileId) => {
      const file = storedFiles.get(fileId);
      if (!file) throw new Error(`없는 파일 ${fileId}`);
      return file;
    }
  });
});

afterAll(async () => {
  onboarding.setSupplierDocStorageForTest(null);
  for (const key of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]) delete process.env[key];
  await smtp.close();
});

beforeEach(async () => {
  await resetDatabase();
  // 셀러 회원 잠금(가격·입점 신청)은 seller-auth.route.test.ts에서 봅니다.
  await openSellerGates();
  await executeSql("DELETE FROM partner_deals");
  await executeSql("DELETE FROM sourcing_requests");
  await executeSql("DELETE FROM supplier_accounts");
  await executeSql("DELETE FROM supplier_profile_changes");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key LIKE 'supplier_%' OR key LIKE 'partner_%'");
  await executeSql("DELETE FROM suppliers WHERE name IN ('햇살농원')");
  smtp.messages.length = 0;
  smtp.rcpt.length = 0;
  stored.length = 0;
});

/** 검증 숫자까지 맞는 사업자등록번호(시험용 — 실제 업체 번호 아님) */
function validBusinessNumber(nine = "220811234") {
  const weights = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let index = 0; index < 9; index += 1) sum += Number(nine[index]) * weights[index];
  sum += Math.floor((Number(nine[8]) * 5) / 10);
  const check = (10 - (sum % 10)) % 10;
  const digits = `${nine}${check}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function call<T>(token: string | null, path: string, method = "GET", body?: unknown) {
  const init: RequestInit = body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = token ? await fetchWithAuth(app, token, path, init) : await app.fetch(new Request(`http://localhost${path}`, init));
  return { status: res.status, body: (await res.json()) as { ok: boolean; data: T; error?: { message?: string } } };
}

async function applyPartner(email: string) {
  const res = await app.fetch(new Request("http://localhost/api/catalog/partner", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({
      companyName: "햇살농원", businessType: "농가", productName: "사과", representative: "김대표", businessNumber: validBusinessNumber(),
      shipFrom: "충북", requesterName: "박담당", contact: "010-1234-5678", email, details: "부사", agreePrivacy: true, hp_extra: ""
    })
  }));
  expect(res.status).toBe(201);
  return ((await res.json()) as { data: { request: { id: string } } }).data.request.id;
}

async function signIn(username: string, password: string) {
  const res = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ username, password })
  }));
  const token = res.headers.get("set-auth-token");
  expect(token).toBeTruthy();
  return token!;
}

function tokenFrom(link: string) {
  const token = new URL(link).hash.replace(/^#t=/, "");
  expect(token.length).toBeGreaterThan(20);
  return token;
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

async function upload(token: string, kind: string, bytes: Uint8Array, name: string, type: string) {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  // fetchWithAuth는 본문이 있으면 JSON 머리를 붙여서, 사진 올리기는 직접 보냄(multipart)
  const res = await app.fetch(new Request(`http://localhost/api/supplier/onboarding/documents/${kind}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; data: { document: { kind: string; name: string; size: number } }; error?: { message?: string } } };
}

/** 가입 화면 서류 올리기(로그인 없음 — multipart `token` + `file`) */
async function joinUpload(token: string, kind: string, bytes: Uint8Array | null, name = "a.jpg", type = "image/jpeg") {
  const form = new FormData();
  form.append("token", token);
  if (bytes) form.append("file", new File([bytes], name, { type }));
  const res = await app.fetch(new Request(`http://localhost/api/supplier-join/documents/${kind}`, { method: "POST", body: form }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; data: { document: { kind: string; name: string; size: number } }; error?: { message?: string } } };
}

const BANNED = String.fromCharCode(0xbc1c, 0xc8fc, 0xc624, 0xb77c);

const INFO = {
  representative: "김대표",
  bizType: "도소매",
  bizItem: "농산물",
  address: "충북 괴산군 괴산읍 시험로 1",
  csPhone: "15881234",
  mobile: "01098765432",
  taxEmail: "TAX@Haetsal.co.kr",
  homepage: "www.haetsal.co.kr",
  businessNumber: validBusinessNumber(),
  bankName: "농협은행",
  accountNumber: "301-1234-5678-91",
  accountHolder: "햇살농원"
};

describe("입점 정보 공용 규칙", () => {
  it("서류: JPG·PNG만, 5MB 미만, PDF는 따로 안내 · 파일 머리로 진짜 사진인지", () => {
    expect(supplierDocProblem({ name: "사업자등록증.pdf", type: "application/pdf", size: 1000 })).toContain("PDF는 올릴 수 없어요");
    expect(supplierDocProblem({ name: "scan.heic", type: "image/heic", size: 1000 })).toBe("JPG·PNG 파일만 올릴 수 있어요.");
    expect(supplierDocProblem({ name: "big.jpg", type: "image/jpeg", size: 5 * 1024 * 1024 })).toContain("5MB보다 작은 파일만");
    expect(supplierDocProblem({ name: "ok.png", type: "image/png", size: 5 * 1024 * 1024 - 1 })).toBeNull();
    expect(supplierDocProblem({ name: "ok.JPEG", type: "", size: 100 })).toBeNull();
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(new TextEncoder().encode("%PDF-1.7"))).toBeNull();
  });

  it("칸 검사: 전화·휴대폰·이메일·홈페이지(선택) 모양", () => {
    expect(formatPhoneNumber("01012345678")).toBe("010-1234-5678");
    expect(formatPhoneNumber("15881234")).toBe("1588-1234");
    expect(formatPhoneNumber("0212345678")).toBe("02-1234-5678");
    expect(checkOnboardingField("mobile", "031-123-4567").error).toContain("010");
    expect(checkOnboardingField("taxEmail", "tax@").error).toContain("이메일");
    expect(checkOnboardingField("homepage", "").error).toBeNull();
    expect(normalizeHomepageUrl("smartstore.naver.com/haetsal")).toBe("https://smartstore.naver.com/haetsal");
    expect(normalizeHomepageUrl("없음")).toBeNull();
    const cleaned = cleanOnboardingInfo({ ...INFO, representative: " ", taxEmail: " TAX@A.CO.KR " });
    expect(cleaned.errors.representative).toBeTruthy();
    expect(cleaned.value.taxEmail).toBe("tax@a.co.kr");
    expect(onboardingMissing({ info: cleaned.value, businessNumberOk: true, bankOk: false, docs: { bankbook: {} } })).toEqual(["representative", "bank", "businessLicense"]);
    expect(joinPasswordProblem("abc12345")).toBeNull();
    expect(joinPasswordProblem("abcdefgh")).toContain("영문과 숫자");
    expect(joinPasswordProblem("haetsal12", "haetsal")).toContain("아이디");
    expect(maskEmail("doogofood@gmail.com")).toBe("do••••••@gmail.com");
    // 가입 때 미리 채운 정보는 첫 로그인에 한 번 확인(확인하면 끝)
    expect(onboardingNeedsConfirm({ prefilledAt: "2026-12-29T01:00:00.000Z", confirmedAt: null })).toBe(true);
    expect(onboardingNeedsConfirm({ prefilledAt: "2026-12-29T01:00:00.000Z", confirmedAt: "2026-12-29T02:00:00.000Z" })).toBe(false);
    expect(onboardingNeedsConfirm({ prefilledAt: null, confirmedAt: null })).toBe(false);
    expect(onboardingNeedsConfirm(null)).toBe(false);
  });

  it("'공급사 계약서 전달' 메일: 계약 조건 한눈에 · 입점 순서 · 상품·품절 안내(조건을 못 읽으면 조건 칸만 뺌)", () => {
    const terms = supplyContractTermsOf({ type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "mon" }, true);
    const mail = onboarding.buildSupplierWelcomeMail({ supplierName: "햇살농원", link: "https://doogofood.site/supplier/join#t=abc", expiresAt: "2027-01-12T00:00:00.000Z", terms });
    expect(mail.subject).toBe("[두고푸드] 햇살농원 대표님, 공급 계약서와 공급사 가입 안내드려요");
    expect(mail.html).toContain("계약서 확인하고 가입하기");
    expect(mail.html).toContain("https://doogofood.site/supplier/join#t=abc");
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("판매수수료형");
      expect(text).toContain("매주 월요일");
      expect(text).toContain("물품 대금 100% + 배송비 100%");
      expect(text).toContain("배송비 제외)의 10%(부가세 포함)");
      expect(text).toContain("다음 달 1~3일");
      expect(text).toContain("공급 계약서");
      expect(text).toContain("품절");
      expect(text).toContain("두고푸드 도매몰");
      expect(text).not.toContain(BANNED);
    }
    const plain = onboarding.buildSupplierWelcomeMail({ supplierName: "햇살농원", link: "https://doogofood.site/supplier/join#t=abc", expiresAt: "2027-01-12T00:00:00.000Z", terms: null });
    expect(plain.text).not.toContain("판매수수료형");
    expect(plain.html).toContain("계약서 확인하고 가입하기");
    const wholesale = onboarding.buildSupplierWelcomeMail({ supplierName: "햇살농원", link: "https://doogofood.site/supplier/join#t=abc", expiresAt: "2027-01-12T00:00:00.000Z", terms: supplyContractTermsOf({ type: "wholesale", cycle: "monthly" }) });
    expect(wholesale.text).toContain("매입형(도매)");
    expect(wholesale.text).toContain("매달 1~3일");
    expect(wholesale.text).toContain("없어요(매입형)");
  });
});

describe("입점 승인 → 공급사 계약서 전달 메일 → 가입(입점 정보·서류) → 첫 로그인 확인", () => {
  it("승인하면 공급사 등록 + 메일(가입 링크) · 가입 화면에서 입점 정보·서류를 모두 받아야 계정 · 첫 로그인은 미리 채운 정보 확인 → 계약서 서명", async () => {
    const admin = await adminToken();
    const requestId = await applyPartner("haetsal@example.com");
    expect((await call(admin, `/api/catalog/admin/partner/${requestId}/deal`, "PUT", { stage: "contracted", contractType: "commission", commissionRate: 12 })).status).toBe(200);

    // 입점 승인 = 공급사 등록 + 정산 방식 + '공급사 계약서 전달' 메일
    const approved = await call<any>(admin, `/api/catalog/admin/partner/${requestId}/approve`, "POST", { cycle: "weekly" });
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ created: true, supplierName: "햇살농원", mail: "sent", invite: { status: "sent", email: "haetsal@example.com", sendCount: 1 } });
    expect(approved.body.data.request.supplierLink).toMatchObject({ linked: true, hasAccount: false, invite: { status: "sent" } });
    const supplierId = approved.body.data.supplierId as string;
    const welcome = smtp.messages.find((raw) => decodeMailSubject(raw).includes("공급 계약서와 공급사 가입 안내"));
    expect(welcome).toBeTruthy();
    expect(smtp.rcpt).toContain("<haetsal@example.com>");
    const firstToken = tokenFrom(approved.body.data.link);

    // 다시 보내면 예전 링크는 막힘
    const resent = await call<any>(admin, `/api/catalog/admin/suppliers/${supplierId}/invite`, "POST", {});
    expect(resent.body.data.invite).toMatchObject({ status: "sent", sendCount: 2 });
    const token = tokenFrom(resent.body.data.link);
    expect((await call<any>(null, "/api/supplier-join/info", "POST", { token: firstToken })).body.data.join.status).toBe("replaced");
    expect((await call<any>(null, "/api/supplier-join/info", "POST", { token: `${token}x` })).body.data.join.status).toBe("invalid");

    // 가입 화면: 미리 채울 값(입점 신청의 사업자등록번호·대표자 · 연락처 · 받은 메일 주소) + 계약 조건 — 정산 계좌는 미리 채우지 않음
    const info = await call<any>(null, "/api/supplier-join/info", "POST", { token });
    expect(info.body.data.join).toMatchObject({
      status: "ok",
      supplierName: "햇살농원",
      emailHint: "ha•••••@example.com",
      suggestion: "haetsal",
      docs: {},
      prefill: { businessNumber: INFO.businessNumber, info: { representative: "김대표", mobile: "010-1234-5678", taxEmail: "haetsal@example.com" } },
      terms: { type: "commission", commissionRate: 12, cycle: "weekly", weekStart: "mon" }
    });
    expect(JSON.stringify(info.body.data.join)).not.toMatch(/accountNumber|bankName|accountHolder/);

    // 가입 전 계약서 미리 보기(지금 거래 조건 · 서명 없음)
    const preview = await call<any>(null, "/api/supplier-join/contract", "POST", { token });
    expect(preview.status).toBe(200);
    expect(preview.body.data.contract).toMatchObject({ version: SUPPLY_CONTRACT_VERSION, terms: { type: "commission", commissionRate: 12 }, parties: { supplier: { name: "햇살농원" } } });
    expect(preview.body.data.contract.rows.length).toBeGreaterThan(5);
    expect(JSON.stringify(preview.body.data)).not.toMatch(/signature|userAgent|signedAt|"ip"/i);
    expect((await call<any>(null, "/api/supplier-join/contract", "POST", { token: firstToken })).status).toBe(409);
    expect((await call<any>(null, "/api/supplier-join/contract", "POST", { token: "nope" })).status).toBe(404);

    // 1단계 '다음': 아이디를 쓸 수 있는지 먼저 — 대문자는 소문자로 · 모양이 틀리면 까닭 · 이미 쓰는 아이디 · 링크가 있어야 물을 수 있음
    const ask = (username: unknown, joinToken: string = token) => call<any>(null, "/api/supplier-join/username", "POST", { token: joinToken, username });
    expect((await ask("Haetsal")).body.data.check).toEqual({ username: "haetsal", available: true, message: null });
    expect((await ask("ab")).body.data.check).toMatchObject({ username: "ab", available: false, message: expect.stringContaining("3~30자") });
    await executeSql("UPDATE user SET username = ? WHERE role = 'admin'", ["taken.id"]);
    expect((await ask("Taken.ID")).body.data.check).toEqual({ username: "taken.id", available: false, message: "'taken.id'는 이미 쓰고 있는 아이디예요. 다른 아이디를 정해 주세요." });
    expect((await ask("haetsal", firstToken)).status).toBe(409);
    expect((await ask("haetsal", "nope")).status).toBe(404);
    expect((await call<any>(null, "/api/supplier-join/username", "POST", {})).status).toBe(404);

    // 예전 화면(아이디·비밀번호만) · 약한 비밀번호 · 틀린 칸은 막음 — 계정은 아직 없음
    expect((await call<any>(null, "/api/supplier-join", "POST", { token, username: "haetsal", password: "sunny-farm-2026" })).body.error?.message).toContain("입점 정보");
    expect((await call<any>(null, "/api/supplier-join", "POST", { token, username: "haetsal", password: "abcdefgh", ...INFO })).body.error?.message).toContain("영문과 숫자");
    expect((await call<any>(null, "/api/supplier-join", "POST", { token, username: "haetsal", password: "sunny-farm-2026", ...INFO, mobile: "02-123-4567" })).body.error?.message).toContain("010");
    expect((await call<any>(null, "/api/supplier-join", "POST", { token, username: "haetsal", password: "sunny-farm-2026", ...INFO, accountNumber: "" })).status).toBe(400);

    // 서류 사진이 없으면 막음
    const noDocs = await call<any>(null, "/api/supplier-join", "POST", { token, username: "haetsal", password: "sunny-farm-2026", ...INFO });
    expect(noDocs.status).toBe(400);
    expect(noDocs.body.error?.message).toContain("사업자등록증·통장 사본");

    // 가입 화면 서류 올리기: 링크가 틀리거나 바뀌었으면 막고, PDF·이름만 바꾼 PDF·큰 파일·모르는 서류·파일 없음도 막음
    expect((await joinUpload("bad-token", "businessLicense", JPEG)).status).toBe(404);
    expect((await joinUpload(firstToken, "businessLicense", JPEG)).status).toBe(409);
    expect((await joinUpload(token, "passport", JPEG)).status).toBe(404);
    expect((await joinUpload(token, "businessLicense", null)).body.error?.message).toContain("파일을 골라 주세요");
    expect((await joinUpload(token, "businessLicense", new TextEncoder().encode("%PDF-1.7 test"), "사업자등록증.pdf", "application/pdf")).body.error?.message).toContain("PDF는 올릴 수 없어요");
    expect((await joinUpload(token, "businessLicense", new TextEncoder().encode("%PDF-1.7 test"), "license.jpg", "image/jpeg")).body.error?.message).toContain("JPG·PNG 사진 파일이 아니에요");
    expect((await joinUpload(token, "businessLicense", new Uint8Array(5 * 1024 * 1024), "big.jpg", "image/jpeg")).body.error?.message).toContain("5MB보다 작은 파일만");
    expect(stored).toHaveLength(0);
    const license = await joinUpload(token, "businessLicense", JPEG, "사업자등록증.jpg", "image/jpeg");
    expect(license.status).toBe(201);
    expect(license.body.data.document).toMatchObject({ kind: "businessLicense", name: "사업자등록증.jpg", size: JPEG.length });
    expect(stored[0]).toMatchObject({ type: "image/jpeg" });
    expect(stored[0].key).toMatch(new RegExp(`^catalog/supplier-private/${supplierId}/businessLicense-[0-9a-f]{20}\\.jpg$`));
    // 통장 사본이 아직 없으면 막음
    const oneDoc = await call<any>(null, "/api/supplier-join", "POST", { token, username: "haetsal", password: "sunny-farm-2026", ...INFO });
    expect(oneDoc.body.error?.message).toContain("통장 사본 사진을 올려 주세요");
    expect((await joinUpload(token, "bankbook", PNG, "통장.png", "image/png")).status).toBe(201);
    // 새로 고쳐도 올린 서류는 남음(가입 화면 정보)
    expect((await call<any>(null, "/api/supplier-join/info", "POST", { token })).body.data.join.docs).toMatchObject({ businessLicense: { name: "사업자등록증.jpg" }, bankbook: { name: "통장.png" } });
    expect((await call<any>(null, "/api/catalog/admin/suppliers", "GET")).status).toBe(401);
    expect((await call<any>(admin, "/api/catalog/admin/suppliers")).body.data.onboarding[supplierId] ?? null).not.toMatchObject({ submittedAt: expect.any(String) });

    // 가입 = 계정 + 입점 정보 저장(공급사 관리 칸 · 정산 계좌 · 변경 기록)
    const created = await call<any>(null, "/api/supplier-join", "POST", { token, username: "Haetsal", password: "sunny-farm-2026", ...INFO });
    expect(created.status).toBe(201);
    expect(created.body.data).toEqual({ username: "haetsal", supplierName: "햇살농원" });
    expect((await call<any>(null, "/api/supplier-join", "POST", { token, username: "haetsal2", password: "sunny-farm-2026", ...INFO })).status).toBe(409);
    expect((await call<any>(null, "/api/supplier-join/info", "POST", { token })).body.data.join).toMatchObject({ status: "used", username: "haetsal" });
    expect((await call<any>(null, "/api/supplier-join/contract", "POST", { token })).status).toBe(409);
    expect((await joinUpload(token, "bankbook", PNG, "통장.png", "image/png")).status).toBe(409);
    expect((await call<any>(null, "/api/supplier-join/username", "POST", { token, username: "haetsal" })).status).toBe(409);
    // 계정이 생기면 메일은 더 보내지 않음(비밀번호는 공급사 관리에서)
    expect((await call<any>(admin, `/api/catalog/admin/suppliers/${supplierId}/invite`, "POST", {})).status).toBe(409);
    // 정산 방식은 계약대로(계정을 만들어도 그대로)
    const suppliers = await call<any>(admin, "/api/catalog/admin/suppliers");
    expect(suppliers.body.data.settlements[supplierId]).toMatchObject({ type: "commission", commissionRate: 12, cycle: "weekly" });
    // 공급사 관리 칸(대표자·주소·사업자등록번호) — 담당자 연락처는 원래 값 그대로
    const row = (await executeSql("SELECT businessNumber, representative, address, phone FROM suppliers WHERE id = ?", [supplierId])).rows[0];
    expect(row).toMatchObject({ businessNumber: INFO.businessNumber, representative: "김대표", address: INFO.address, phone: "010-1234-5678" });

    // 공급사 로그인 → 미리 채운 정보 확인(빠진 칸 없음 · 확인 전) → 계약서 서명
    const supplier = await signIn("haetsal", "sunny-farm-2026");
    const me = await call<any>(supplier, "/api/supplier/me");
    expect(me.body.data.onboarding).toMatchObject({
      supplierName: "햇살농원",
      required: true,
      tourDoneAt: null,
      confirmedAt: null,
      missing: [],
      businessNumber: INFO.businessNumber,
      bank: { bankName: "농협은행", accountNumber: INFO.accountNumber, accountHolder: "햇살농원" },
      info: { csPhone: "1588-1234", mobile: "010-9876-5432", taxEmail: "tax@haetsal.co.kr", homepage: "https://www.haetsal.co.kr", address: INFO.address },
      docs: { businessLicense: { name: "사업자등록증.jpg" }, bankbook: { name: "통장.png" } }
    });
    expect(me.body.data.onboarding.prefilledAt).toBeTruthy();
    expect(onboardingNeedsConfirm(me.body.data.onboarding)).toBe(true);
    expect(me.body.data.payout).toMatchObject({ missing: [], bank: { accountNumber: INFO.accountNumber } });
    expect(me.body.data.contract).toMatchObject({ mustSign: true, status: "unsigned" });

    // 아직 안 올린 서류·모르는 서류는 404 · 공급사 센터에서 다시 올릴 때도 같은 규칙
    expect((await call<any>(supplier, "/api/supplier/onboarding/documents/passport")).status).toBe(404);
    expect((await upload(supplier, "businessLicense", new TextEncoder().encode("%PDF-1.7 test"), "사업자등록증.pdf", "application/pdf")).body.error?.message).toContain("PDF는 올릴 수 없어요");
    expect((await upload(supplier, "passport", JPEG, "a.jpg", "image/jpeg")).status).toBe(404);
    const own = await fetchWithAuth(app, supplier, "/api/supplier/onboarding/documents/businessLicense", { method: "GET" });
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(JPEG);

    // 확인 = 같은 칸 저장(틀린 칸은 막음) → confirmedAt
    const bad = await call<any>(supplier, "/api/supplier/onboarding", "PUT", { ...INFO, mobile: "02-123-4567" });
    expect(bad.body.error?.message).toContain("010");
    const saved = await call<any>(supplier, "/api/supplier/onboarding", "PUT", INFO);
    expect(saved.status).toBe(200);
    expect(saved.body.data.onboarding).toMatchObject({ missing: [], businessNumber: INFO.businessNumber, bank: { bankName: "농협은행", accountHolder: "햇살농원" } });
    expect(saved.body.data.onboarding.confirmedAt).toBeTruthy();
    expect(onboardingNeedsConfirm(saved.body.data.onboarding)).toBe(false);
    expect(onboardingNeedsConfirm((await call<any>(supplier, "/api/supplier/me")).body.data.onboarding)).toBe(false);

    // 관리자: 입점 정보 · 서류 사진(서버가 내용을 직접 보냄 — 공개 주소·캐시 없음) · 알림 기록
    const view = await call<any>(admin, `/api/catalog/admin/suppliers/${supplierId}/onboarding`);
    expect(view.body.data).toMatchObject({ username: "haetsal", invite: { status: "used" }, onboarding: { missing: [], docs: { businessLicense: { name: "사업자등록증.jpg" }, bankbook: { name: "통장.png" } } } });
    expect(JSON.stringify(view.body.data)).not.toContain("file-");
    const doc = await fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${supplierId}/documents/bankbook`, { method: "GET" });
    expect(doc.status).toBe(200);
    expect(doc.headers.get("content-type")).toBe("image/png");
    expect(doc.headers.get("cache-control")).toBe("private, no-store");
    expect(doc.headers.get("x-content-type-options")).toBe("nosniff");
    expect(doc.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent("통장.png")}`);
    expect(new Uint8Array(await doc.arrayBuffer())).toEqual(PNG);
    const changes = await call<any>(admin, "/api/catalog/admin/supplier-profile-changes?scope=all");
    const fields = (changes.body.data.changes as Array<{ fields: string[] }>).flatMap((change) => change.fields);
    expect(fields).toEqual(expect.arrayContaining(["businessLicense", "bankbook", "bank", "csPhone", "taxEmail"]));
    const list = await call<any>(admin, "/api/catalog/admin/suppliers");
    expect(list.body.data.onboarding[supplierId]).toMatchObject({ docs: 2, required: true });
    expect(list.body.data.onboarding[supplierId].submittedAt).toBeTruthy();

    // 튜토리얼 끝냄 → 다른 기기에서도 다시 안 뜸
    expect((await call<any>(supplier, "/api/supplier/onboarding/tour", "POST", {})).status).toBe(200);
    expect((await call<any>(supplier, "/api/supplier/me")).body.data.onboarding.tourDoneAt).toBeTruthy();
  });

  it("로그인·권한: 공개 가입 API는 링크(토큰)만, 입점 정보·서류는 그 공급사와 관리자만", async () => {
    const admin = await adminToken();
    const user = await signUpAndGetToken(app);
    expect((await call(null, "/api/supplier/onboarding")).status).toBe(401);
    expect((await call(user.token, "/api/supplier/onboarding")).status).toBe(403);
    expect((await call(user.token, "/api/catalog/admin/suppliers/x/onboarding")).status).toBe(403);
    expect((await call(null, "/api/catalog/admin/suppliers/x/documents/bankbook")).status).toBe(401);
    expect((await call(user.token, "/api/catalog/admin/suppliers/x/documents/bankbook")).status).toBe(403);
    expect((await call(null, "/api/supplier/onboarding/documents/bankbook")).status).toBe(401);
    expect((await call(user.token, "/api/supplier/onboarding/documents/bankbook")).status).toBe(403);
    expect((await call<any>(null, "/api/supplier-join/info", "POST", {})).body.data.join.status).toBe("invalid");
    expect((await call<any>(null, "/api/supplier-join/contract", "POST", {})).status).toBe(404);
    expect((await joinUpload("", "bankbook", PNG, "a.png", "image/png")).status).toBe(404);
    expect((await call<any>(null, "/api/supplier-join", "POST")).status).toBe(400);
    expect(stored).toHaveLength(0);
    expect((await call<any>(admin, "/api/catalog/admin/suppliers/nope/invite", "POST", { email: "a@b.co" })).status).toBe(404);
  });
});
