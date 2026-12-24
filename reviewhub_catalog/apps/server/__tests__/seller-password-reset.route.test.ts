// 위탁셀러 아이디 회원 '비밀번호 찾기'(2026-12-24 관리자 요청 "비밀번호 초기화 하는것도 있어야 할 것 같고", 마이그레이션 없음):
// 로그인 창 '아이디·비밀번호 찾기' → 가입한 이메일로 재설정 링크(30분 · 한 번만) → 새 비밀번호 → 잠금 풀림 · 다른 로그인 끝 · 이 기기 로그인,
// 관리자 '셀러 회원' → 비밀번호 초기화(임시 비밀번호를 만들어 회원 이메일로도 보냄, 2026-12-24 두 번째 요청). 로컬 테스트 DB · 가짜 SMTP만 씁니다(실제 메일은 나가지 않음).
// 이메일·아이디·비밀번호는 테스트용 가짜 값입니다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "seller-reset-")), "test.db")}`;
for (const key of ["RESEND_API_KEY", "SMTP_USER", "SMTP_PASS", "SMTP_HOST", "SMTP_PORT", "MAIL_NOTIFY_TO", "MAIL_FROM"]) delete process.env[key];
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { startFakeSmtp, decodeMailSubject } = await import("../_test/fake-smtp");
const { resetSellerMembersForTest } = await import("../services/seller-members");
const reset = await import("../services/seller-password-reset");

const HOST = "doogofood.test";
let smtp: Awaited<ReturnType<typeof startFakeSmtp>>;
let logs: string[] = [];

beforeAll(async () => {
  await applyMigrations();
  smtp = await startFakeSmtp();
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_USER = "cs.doogo@gmail.com";
  process.env.SMTP_PASS = "abcd efgh ijkl mnop";
});

afterAll(async () => {
  for (const key of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]) delete process.env[key];
  await smtp.close();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["seller_sessions", "seller_members"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM baljuora_sync_store WHERE key LIKE 'seller_%'");
  resetSellerMembersForTest();
  smtp.messages.length = 0;
  smtp.rcpt.length = 0;
  logs = [];
  for (const level of ["info", "warn", "error", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Payload = { ok: boolean; data?: Record<string, unknown> & { member?: Record<string, unknown>; message?: string; username?: string; expiresAt?: string; email?: string; sent?: boolean }; error?: { code?: string; message?: string; field?: string } };

function cookieOf(response: Response, name: string) {
  const header = response.headers.get("set-cookie") ?? "";
  const match = header.match(new RegExp(`${name}=([^;]+)`));
  return match && match[1] ? `${name}=${match[1]}` : null;
}

async function post(path: string, body: unknown, headers: Record<string, string> = {}, method = "POST") {
  const response = await app.request(`/api/seller-auth${path}`, {
    method,
    headers: { host: HOST, origin: `https://${HOST}`, "x-forwarded-proto": "https", "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
  return { status: response.status, payload: (await response.json()) as Payload, session: cookieOf(response, "doogo_seller") };
}

const signupBody = (overrides: Record<string, unknown> = {}) => ({
  username: "haetsal01",
  password: "sun2026!!",
  name: "김햇살",
  email: "sun@example.com",
  phone: "01022223333",
  age14: true,
  terms: true,
  privacy: true,
  marketing: false,
  ...overrides
});

async function signup(overrides: Record<string, unknown> = {}) {
  const joined = await post("/signup", signupBody(overrides));
  expect(joined.status, JSON.stringify(joined.payload)).toBe(200);
  return joined;
}

const login = (username: string, password: string) => post("/login", { username, password });
const requestReset = (body: Record<string, unknown>, headers: Record<string, string> = {}) => post("/password-reset/request", body, headers);
const checkReset = (token: string) => post("/password-reset/check", { token });
const completeReset = (token: string, password: string, headers: Record<string, string> = {}) => post("/password-reset", { token, password }, headers);

async function me(cookie: string | null) {
  const response = await app.request("/api/seller-auth/me", { headers: { host: HOST, ...(cookie ? { cookie } : {}) } });
  return ((await response.json()) as { data: { member: { username?: string; tempPassword?: boolean } | null } }).data;
}

async function memberIdOf(username: string) {
  return String((await executeSql("SELECT id FROM seller_members WHERE providerId = ?", [username])).rows[0].id);
}

async function passwordRecord(memberId: string) {
  const row = (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = ?", [`seller_password:${memberId}`])).rows[0];
  return row ? (JSON.parse(String(row.value)) as { hash: string; failed: number; lockedUntil: string | null; temp: boolean }) : null;
}

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

// 가짜 SMTP가 받은 메일 원문 → 본문 글자(quoted-printable·base64 풀기)
function mailText(raw: string) {
  const parts: string[] = [];
  const pattern = /Content-Transfer-Encoding: *([\w-]+)\r\n(?:[^\r\n]+\r\n)*\r\n([\s\S]*?)(?=\r\n--|$)/gi;
  for (const [, encoding, body] of raw.matchAll(pattern)) {
    const kind = encoding.toLowerCase();
    if (kind === "base64") parts.push(Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8"));
    else if (kind === "quoted-printable") {
      parts.push(Buffer.from(body.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1").toString("utf8"));
    } else parts.push(body);
  }
  return parts.join("\n");
}

function resetLinkOf(raw: string) {
  const link = mailText(raw).match(/https:\/\/doogofood\.site\/account\/reset#t=[A-Za-z0-9_\-.]+/)?.[0];
  expect(link, "메일에 재설정 링크가 있어야 해요").toBeTruthy();
  return link!;
}

const tokenOf = (link: string) => new URL(link).hash.replace(/^#t=/, "");

async function lastResetToken() {
  expect(smtp.messages.length).toBeGreaterThan(0);
  return tokenOf(resetLinkOf(smtp.messages[smtp.messages.length - 1]));
}

describe("비밀번호 찾기 — 로그인 창 '아이디·비밀번호 찾기'", () => {
  it("맞는 회원이면 가입한 이메일로 링크 · 확인 → 새 비밀번호 → 잠금 풀림 · 다른 로그인 끝 · 이 기기 로그인 · 같은 링크는 다시 못 씀", async () => {
    const joined = await signup();
    const other = await login("haetsal01", "sun2026!!");
    expect(other.status).toBe(200);
    const memberId = await memberIdOf("haetsal01");
    for (let index = 1; index <= 5; index += 1) await login("haetsal01", `wrong-${index}`);
    expect((await login("haetsal01", "sun2026!!")).status).toBe(429);
    expect((await passwordRecord(memberId))?.lockedUntil).toBeTruthy();

    const asked = await requestReset({ username: "HaetSal01", email: "SUN@Example.com" });
    expect(asked.status, JSON.stringify(asked.payload)).toBe(200);
    expect(asked.payload.data?.message).toBe(reset.SELLER_RESET_SENT_MESSAGE);
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.rcpt).toEqual(["<sun@example.com>"]);
    const raw = smtp.messages[0];
    expect(decodeMailSubject(raw)).toBe("[두고푸드] 비밀번호 재설정 링크");
    const body = mailText(raw);
    expect(body).toContain("haetsal01");
    expect(body).toContain("김햇살님");
    expect(body).toContain("새 비밀번호 정하기");
    expect(body).toContain("30분");
    const link = resetLinkOf(raw);
    const token = tokenOf(link);
    expect(token.length).toBeGreaterThan(40);

    const checked = await checkReset(token);
    expect(checked.status, JSON.stringify(checked.payload)).toBe(200);
    expect(checked.payload.data?.username).toBe("haetsal01");
    const expiresAt = Date.parse(String(checked.payload.data?.expiresAt));
    expect(expiresAt - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(30 * 60_000);

    // 규칙에 맞지 않는 새 비밀번호 → 그 칸에 글
    expect((await completeReset(token, "short1")).payload.error).toMatchObject({ code: "INVALID_INPUT", field: "password" });
    expect((await completeReset(token, "haetsal01!x")).payload.error).toMatchObject({ field: "password", message: "비밀번호에 아이디를 넣지 말아 주세요." });

    const done = await completeReset(token, "fresh2026##");
    expect(done.status, JSON.stringify(done.payload)).toBe(200);
    expect(done.session).toMatch(/^doogo_seller=/);
    expect(done.payload.data?.member).toMatchObject({ username: "haetsal01", tempPassword: false });
    expect((await me(done.session)).member).toMatchObject({ username: "haetsal01" });
    expect((await me(joined.session)).member).toBeNull();
    expect((await me(other.session)).member).toBeNull();
    expect(await passwordRecord(memberId)).toMatchObject({ failed: 0, lockedUntil: null, temp: false });
    expect((await login("haetsal01", "sun2026!!")).status).toBe(401);
    expect((await login("haetsal01", "fresh2026##")).status).toBe(200);

    // 한 번만: 같은 링크는 확인도 바꾸기도 409
    expect((await checkReset(token)).payload.error).toMatchObject({ code: "RESET_USED" });
    const again = await completeReset(token, "other2026##");
    expect(again.status).toBe(409);
    expect(again.payload.error?.code).toBe("RESET_USED");
    expect((await login("haetsal01", "fresh2026##")).status).toBe(200);

    // 서버 기록에 토큰·새 비밀번호·이메일이 남지 않음
    const logged = logs.join("\n");
    expect(logged).toContain("[seller-members] password reset request");
    expect(logged).toContain("[seller-members] password reset {");
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(token.slice(0, 24));
    expect(logged).not.toContain("fresh2026##");
    expect(logged).not.toContain("sun@example.com");
  });

  it("답은 늘 같음 — 없는 이메일 · 아이디가 다름 · 카카오 회원 · 막힌 회원 · 탈퇴한 회원에게는 메일이 가지 않음", async () => {
    await signup();
    await signup({ username: "blocked01", email: "blocked@example.com", phone: "01033334444" });
    await signup({ username: "gone0001", email: "gone@example.com", phone: "01044445555" });
    await executeSql("UPDATE seller_members SET status = 'blocked' WHERE providerId = 'blocked01'");
    await executeSql("UPDATE seller_members SET status = 'withdrawn' WHERE providerId = 'gone0001'");
    const now = new Date().toISOString();
    await executeSql(
      "INSERT INTO seller_members (id, provider, providerId, nickname, email, status, createdAt, updatedAt) VALUES (?, 'kakao', '5001', '카카오회원', 'kakao@example.com', 'active', ?, ?)",
      ["kakao-member-1", now, now]
    );
    resetSellerMembersForTest();

    for (const body of [
      { email: "nobody@example.com" },
      { username: "haetsal02", email: "sun@example.com" },
      { email: "kakao@example.com" },
      { email: "blocked@example.com" },
      { email: "gone@example.com" }
    ]) {
      const answer = await requestReset(body);
      expect(answer.status, JSON.stringify(body)).toBe(200);
      expect(answer.payload.data?.message).toBe(reset.SELLER_RESET_SENT_MESSAGE);
    }
    expect(smtp.messages).toHaveLength(0);

    // 아이디를 비우면 이메일만으로 찾음
    expect((await requestReset({ email: "sun@example.com", username: "" })).status).toBe(200);
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.rcpt).toEqual(["<sun@example.com>"]);
  });

  it("칸 검사 · 다른 사이트 403 · 숨은 칸이면 보내지 않음 · 접속 주소마다 1시간 5번 · 회원마다 1시간 3통", async () => {
    await signup();
    expect((await requestReset({ email: "" })).payload.error).toMatchObject({ code: "INVALID_INPUT", field: "email", message: "가입한 이메일을 써 주세요." });
    expect((await requestReset({ email: "sun@" })).payload.error).toMatchObject({ field: "email" });
    expect((await requestReset({ username: "haetsal01" })).status).toBe(400);
    expect((await requestReset({ email: "sun@example.com" }, { origin: "https://evil.example" })).status).toBe(403);
    const bot = await requestReset({ email: "sun@example.com", website: "http://spam" });
    expect(bot.status).toBe(200);
    expect(bot.payload.data?.message).toBe(reset.SELLER_RESET_SENT_MESSAGE);
    expect(smtp.messages).toHaveLength(0);

    const ip = { "x-forwarded-for": "198.51.100.20" };
    for (let index = 0; index < 5; index += 1) expect((await requestReset({ email: "sun@example.com" }, ip)).status).toBe(200);
    const tooMany = await requestReset({ email: "sun@example.com" }, ip);
    expect(tooMany.status).toBe(429);
    expect(tooMany.payload.error?.code).toBe("TOO_MANY_REQUESTS");
    // 5번 물었지만 이 회원에게는 1시간에 3통까지
    expect(smtp.messages).toHaveLength(3);
    expect((await requestReset({ email: "sun@example.com" }, { "x-forwarded-for": "198.51.100.21" })).status).toBe(200);
    expect(smtp.messages).toHaveLength(3);
    expect(logs.join("\n")).toContain('"limited":1');
  });

  it("30분이 지난 링크 · 고친 링크 · 비밀번호가 그 뒤 바뀐 링크(임시 비밀번호·내 정보에서 바꾸기) · 막힌 회원", async () => {
    await signup();
    const memberId = await memberIdOf("haetsal01");
    await requestReset({ email: "sun@example.com" });
    const token = await lastResetToken();

    const later = new Date(Date.now() + 31 * 60_000);
    expect(await reset.checkSellerPasswordReset(token, later)).toMatchObject({ ok: false, code: "RESET_EXPIRED", status: 400 });
    expect(await reset.completeSellerPasswordReset(token, "fresh2026##", later)).toMatchObject({ ok: false, code: "RESET_EXPIRED" });
    expect((await login("haetsal01", "sun2026!!")).status).toBe(200);

    const [payload, signature] = token.split(".");
    const flipped = `${payload}.${signature.slice(0, -2)}${signature.endsWith("AA") ? "BB" : "AA"}`;
    expect((await checkReset(flipped)).payload.error).toMatchObject({ code: "RESET_INVALID" });
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    const forged = `${Buffer.from(JSON.stringify({ ...data, x: Number(data.x) + 86_400 })).toString("base64url")}.${signature}`;
    expect((await checkReset(forged)).payload.error).toMatchObject({ code: "RESET_INVALID" });
    expect((await checkReset("")).payload.error).toMatchObject({ code: "RESET_INVALID" });
    expect((await checkReset("abc.def")).status).toBe(400);
    expect((await completeReset(`${"a".repeat(700)}.b`, "fresh2026##")).payload.error).toMatchObject({ code: "RESET_INVALID" });

    // 막힌 회원: 링크 화면에서 막혔다고 · 풀면 다시 씀
    await executeSql("UPDATE seller_members SET status = 'blocked' WHERE id = ?", [memberId]);
    resetSellerMembersForTest();
    const blocked = await checkReset(token);
    expect(blocked.status).toBe(403);
    expect(blocked.payload.error?.code).toBe("BLOCKED");
    expect((await completeReset(token, "fresh2026##")).status).toBe(403);
    await executeSql("UPDATE seller_members SET status = 'active' WHERE id = ?", [memberId]);
    resetSellerMembersForTest();
    expect((await checkReset(token)).status).toBe(200);

    // 관리자가 임시 비밀번호를 만들면 예전 링크는 다시 못 씀
    const admin = await adminToken();
    const issued = await app.request(`/api/seller-auth/admin/members/${memberId}/temp-password`, { method: "POST", headers: { Authorization: `Bearer ${admin}`, host: HOST } });
    expect(issued.status).toBe(200);
    expect((await checkReset(token)).payload.error).toMatchObject({ code: "RESET_USED" });

    // 내 정보에서 바꾸기도 같음
    const temp = (await issued.json()) as Payload;
    await requestReset({ email: "sun@example.com" });
    const second = await lastResetToken();
    expect(second).not.toBe(token);
    const signedIn = await login("haetsal01", String(temp.data?.password));
    expect(signedIn.status).toBe(200);
    expect((await post("/password", { current: String(temp.data?.password), next: "mine2026##" }, { cookie: signedIn.session! }, "PUT")).status).toBe(200);
    expect((await completeReset(second, "fresh2026##")).payload.error).toMatchObject({ code: "RESET_USED" });
    expect((await login("haetsal01", "mine2026##")).status).toBe(200);
  });

  it("같은 링크를 두 창에서 동시에 눌러도 한 번만 바뀜", async () => {
    await signup();
    await requestReset({ email: "sun@example.com" });
    const token = await lastResetToken();
    const [first, second] = await Promise.all([completeReset(token, "first2026##"), completeReset(token, "second2026##")]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const winner = first.status === 200 ? "first2026##" : "second2026##";
    const loser = first.status === 200 ? "second2026##" : "first2026##";
    expect((await login("haetsal01", winner)).status).toBe(200);
    expect((await login("haetsal01", loser)).status).toBe(401);
  });

  it("서명 열쇠가 없는 운영 서버 · 메일 설정이 없으면 쓸 수 없다고 알림(메일 안 보냄)", async () => {
    await signup();
    const saved = { VERCEL_ENV: process.env.VERCEL_ENV, SELLER_AUTH_SECRET: process.env.SELLER_AUTH_SECRET, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET };
    try {
      process.env.VERCEL_ENV = "production";
      delete process.env.SELLER_AUTH_SECRET;
      delete process.env.BETTER_AUTH_SECRET;
      expect(reset.sellerResetReady()).toBe(false);
      expect(await reset.requestSellerPasswordReset({ email: "sun@example.com" }, null)).toMatchObject({ ok: false, status: 503, code: "RESET_UNAVAILABLE" });
      process.env.SELLER_AUTH_SECRET = "test-only-seller-secret";
      expect(reset.sellerResetReady()).toBe(true);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    // 메일 설정(SMTP 비밀번호)이 없으면 보내지 않고 알림
    const pass = process.env.SMTP_PASS;
    try {
      delete process.env.SMTP_PASS;
      const answer = await requestReset({ email: "sun@example.com" });
      expect(answer.status).toBe(503);
      expect(answer.payload.error?.code).toBe("MAIL_UNAVAILABLE");
    } finally {
      process.env.SMTP_PASS = pass;
    }
    expect(smtp.messages).toHaveLength(0);
  });
});

describe("관리자 '셀러 회원' → 비밀번호 초기화(임시 비밀번호 + 회원 이메일)", () => {
  type TempView = { username: string; password: string; mail: { status: string; email: string | null } };
  const resetBy = async (token: string, id: string) => {
    const response = await app.request(`/api/seller-auth/admin/members/${id}/temp-password`, { method: "POST", headers: { Authorization: `Bearer ${token}`, host: HOST } });
    const payload = (await response.json()) as { ok: boolean; data?: TempView; error?: { code?: string; message?: string } };
    return { status: response.status, payload };
  };

  it("관리자만 · 임시 비밀번호를 한 번 보여 주고 같은 값을 회원 이메일로 · 예전 비밀번호·로그인 끝 · 기록에 비밀번호·이메일 없음", async () => {
    const joined = await signup();
    const memberId = await memberIdOf("haetsal01");
    const path = `/api/seller-auth/admin/members/${memberId}/temp-password`;
    expect((await app.request(path, { method: "POST", headers: { host: HOST } })).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await app.request(path, { method: "POST", headers: { Authorization: `Bearer ${user.token}`, host: HOST } })).status).toBe(403);
    expect(smtp.messages).toHaveLength(0);
    expect((await passwordRecord(memberId))?.temp).toBe(false);

    const admin = await adminToken();
    const issued = await resetBy(admin, memberId);
    expect(issued.status, JSON.stringify(issued.payload)).toBe(200);
    const password = String(issued.payload.data?.password);
    expect(password).toMatch(/^(?=.*[a-z])(?=.*\d)[a-hjkmnp-z2-9]{10}$/);
    expect(issued.payload.data).toMatchObject({ username: "haetsal01", mail: { status: "sent", email: "sun@example.com" } });

    // 같은 임시 비밀번호가 회원 이메일로(아이디 · 로그인 버튼)
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.rcpt).toEqual(["<sun@example.com>"]);
    const raw = smtp.messages[0];
    expect(decodeMailSubject(raw)).toBe("[두고푸드] 임시 비밀번호 안내");
    const text = mailText(raw);
    expect(text).toContain("haetsal01");
    expect(text).toContain(password);
    expect(text).toContain("https://doogofood.site/#seller-open=login");
    expect(text).toContain("새 비밀번호");

    // 예전 비밀번호·로그인은 끝 · 서버에는 해시와 '임시' 표시만
    expect((await me(joined.session)).member).toBeNull();
    expect((await login("haetsal01", "sun2026!!")).status).toBe(401);
    const record = await passwordRecord(memberId);
    expect(record?.temp).toBe(true);
    expect(JSON.stringify(record)).not.toContain(password);

    // 기록: 누가 · 메일 결과만(비밀번호·이메일 없음)
    const log = logs.join("\n");
    expect(log).toContain("[seller-members] temp password");
    expect(log).toContain('"mail":"sent"');
    expect(log).not.toContain(password);
    expect(log).not.toContain("sun@example.com");

    // 임시 비밀번호로 로그인하면 '임시 비밀번호' 표시
    const signedIn = await login("haetsal01", password);
    expect(signedIn.status).toBe(200);
    expect((await me(signedIn.session)).member?.tempPassword).toBe(true);
  });

  it("막힌 회원은 바꾸되 메일 안 보냄 · 이메일 없음 · 메일 설정 없음 · 회원마다 1시간 3통(찾기 메일과 함께 셈) · 카카오·탈퇴 400 · 없는 회원 404", async () => {
    const admin = await adminToken();

    await signup({ username: "blocked01", email: "blocked@example.com", phone: "01033334444" });
    const blockedId = await memberIdOf("blocked01");
    await executeSql("UPDATE seller_members SET status = 'blocked' WHERE id = ?", [blockedId]);
    resetSellerMembersForTest();
    const blocked = await resetBy(admin, blockedId);
    expect(blocked.status, JSON.stringify(blocked.payload)).toBe(200);
    expect(blocked.payload.data?.mail.status).toBe("blocked");
    expect((await passwordRecord(blockedId))?.temp).toBe(true);
    expect(smtp.messages).toHaveLength(0);

    await signup({ username: "nomail01", email: "nomail@example.com", phone: "01055556666" });
    const noMailId = await memberIdOf("nomail01");
    await executeSql("UPDATE seller_members SET email = NULL WHERE id = ?", [noMailId]);
    resetSellerMembersForTest();
    const noMail = await resetBy(admin, noMailId);
    expect(noMail.status).toBe(200);
    expect(noMail.payload.data?.mail).toEqual({ status: "no-email", email: null });
    expect(smtp.messages).toHaveLength(0);

    await signup();
    const memberId = await memberIdOf("haetsal01");
    const pass = process.env.SMTP_PASS;
    try {
      delete process.env.SMTP_PASS;
      const unconfigured = await resetBy(admin, memberId);
      expect(unconfigured.status).toBe(200);
      expect(unconfigured.payload.data?.mail).toEqual({ status: "unconfigured", email: "sun@example.com" });
    } finally {
      process.env.SMTP_PASS = pass;
    }
    expect(smtp.messages).toHaveLength(0);

    // 회원이 직접 '비밀번호 찾기' 1통 + 관리자 초기화 2통 = 3통 → 네 번째 초기화는 비밀번호만 바꾸고 메일은 보내지 않음
    await requestReset({ email: "sun@example.com" });
    expect(smtp.messages).toHaveLength(1);
    expect((await resetBy(admin, memberId)).payload.data?.mail.status).toBe("sent");
    expect((await resetBy(admin, memberId)).payload.data?.mail.status).toBe("sent");
    expect(smtp.messages).toHaveLength(3);
    const limited = await resetBy(admin, memberId);
    expect(limited.status).toBe(200);
    expect(limited.payload.data?.mail.status).toBe("limited");
    expect(smtp.messages).toHaveLength(3);
    expect((await login("haetsal01", String(limited.payload.data?.password))).status).toBe(200);

    expect((await resetBy(admin, "no-such-member")).status).toBe(404);
    const now = new Date().toISOString();
    await executeSql(
      "INSERT INTO seller_members (id, provider, providerId, nickname, email, status, createdAt, updatedAt) VALUES (?, 'kakao', '5002', '카카오회원', 'kakao2@example.com', 'active', ?, ?)",
      ["kakao-member-2", now, now]
    );
    const kakao = await resetBy(admin, "kakao-member-2");
    expect(kakao.status).toBe(400);
    expect(kakao.payload.error?.message).toContain("카카오");
    await executeSql("UPDATE seller_members SET status = 'withdrawn' WHERE id = ?", [blockedId]);
    resetSellerMembersForTest();
    expect((await resetBy(admin, blockedId)).status).toBe(400);
    expect(smtp.messages).toHaveLength(3);
  });

  it("메일 내용: 아이디 · 임시 비밀번호 · 로그인 버튼 · 글자 모양 그대로(HTML 이스케이프)", () => {
    const mail = reset.buildSellerTempPasswordMail({ username: "haetsal01", name: "<김햇살>", password: "abcdef2345" });
    expect(mail.subject).toBe("[두고푸드] 임시 비밀번호 안내");
    expect(mail.html).toContain("abcdef2345");
    expect(mail.html).toContain(reset.SELLER_LOGIN_URL);
    expect(mail.html).not.toContain("<김햇살>");
    expect(mail.html).toContain("&lt;김햇살&gt;");
    expect(mail.text).toContain("아이디: haetsal01");
    expect(mail.text).toContain("임시 비밀번호: abcdef2345");
    expect(mail.text).toContain(reset.SELLER_LOGIN_URL);
  });
});
