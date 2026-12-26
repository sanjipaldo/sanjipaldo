// 위탁셀러 회원가입·로그인 · 가격 잠금 · 관리자 셀러 회원(2026-12-19 카카오 1초 회원가입, migration 046 · 2026-12-20 아이디·비밀번호 일반 회원가입).
// 실제 카카오 대신 가짜 응답(kauth 토큰 · kapi 사용자 정보 · 채널 관계)을 씁니다. 키 값·비밀번호는 테스트용 가짜입니다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../_core/create-app";
import { executeSql } from "../_core/db";
import { applyMigrations, resetDatabase, signUpAndGetToken } from "../_test/helpers";
import { koreanPhone, safeReturnPath } from "@repo/shared/keyword-analysis";
import { parseKakaoProfile } from "../services/kakao-login";
import { resetSellerMembersForTest } from "../services/seller-members";

// 메일 설정도 비워 둠(관리자 비밀번호 초기화가 실제 메일을 보내지 않게 — 메일 결과는 seller-password-reset.route.test.ts에서 가짜 SMTP로)
const ENV_NAMES = ["KAKAO_REST_API_KEY", "KAKAO_CLIENT_SECRET", "KAKAO_REDIRECT_URI", "KAKAO_CHANNEL_ID", "KAKAO_ADMIN_KEY", "RESEND_API_KEY", "SMTP_USER", "SMTP_PASS"] as const;
let savedEnv: Record<string, string | undefined> = {};
const HOST = "doogofood.test";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["seller_sessions", "seller_members", "keyword_search_logs", "keyword_analyses", "product_options", "products"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM content_settings WHERE key = 'seller_gate'");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key LIKE 'seller_%'");
  savedEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
  for (const name of ENV_NAMES) delete process.env[name];
  process.env.KAKAO_REST_API_KEY = "test-rest-key";
  process.env.KAKAO_CLIENT_SECRET = "test-client-secret";
  process.env.KAKAO_CHANNEL_ID = "_doogo";
  resetSellerMembersForTest();
});

afterEach(() => {
  for (const name of ENV_NAMES) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type KakaoUser = { id: number; nickname?: string; email?: string; phone?: string; name?: string; gender?: string };
const kakaoCalls: Array<{ url: string; body?: string; auth?: string }> = [];

function fakeKakao(user: KakaoUser, options: { tokenStatus?: number; relation?: string; channelsStatus?: number; channels?: Array<{ channel_public_id: string; relation: string }> } = {}) {
  kakaoCalls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    kakaoCalls.push({ url, body: typeof init?.body === "string" ? init.body : undefined, auth: headers.Authorization });
    if (url.startsWith("https://kauth.kakao.com/oauth/token")) {
      if (options.tokenStatus) return json({ error: "invalid_grant", error_code: "KOE320" }, options.tokenStatus);
      return json({ token_type: "bearer", access_token: `kakao-access-${user.id}`, expires_in: 21599 });
    }
    if (url.startsWith("https://kapi.kakao.com/v2/user/me")) {
      return json({
        id: user.id,
        connected_at: "2026-12-19T00:00:00Z",
        properties: { nickname: user.nickname },
        kakao_account: {
          profile: { nickname: user.nickname, thumbnail_image_url: "http://k.kakaocdn.net/thumb.jpg", is_default_image: false },
          email: user.email,
          is_email_valid: true,
          phone_number: user.phone,
          name: user.name,
          gender: user.gender,
          age_range: "30~39"
        }
      });
    }
    if (url.startsWith("https://kapi.kakao.com/v2/api/talk/channels")) {
      // 채널 상태 동의를 하지 않았거나 앱에 채널이 연결되지 않으면 카카오가 오류를 줌
      if (options.channelsStatus) return json({ msg: "insufficient scopes.", code: -402 }, options.channelsStatus);
      return json({ user_id: user.id, channels: options.channels ?? [{ channel_public_id: "_doogo", relation: options.relation ?? "ADDED" }] });
    }
    if (url.startsWith("https://kapi.kakao.com/v1/user/unlink")) return json({ id: user.id });
    return json({ message: "not found" }, 404);
  }));
}

const cookieOf = (response: Response, name: string) => {
  const line = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
  return line ? line.split(";")[0] : null;
};

async function kakaoLogin(user: KakaoUser, returnPath = "/keyword?q=고구마", options: { relation?: string; channelsStatus?: number; channels?: Array<{ channel_public_id: string; relation: string }>; headers?: Record<string, string> } = {}) {
  fakeKakao(user, options);
  const start = await app.request(`/api/seller-auth/kakao/start?return=${encodeURIComponent(returnPath)}`, { headers: { host: HOST, "x-forwarded-proto": "https" } });
  expect(start.status).toBe(302);
  const authorize = new URL(start.headers.get("location") ?? "");
  const oauthCookie = cookieOf(start, "doogo_seller_oauth");
  const state = authorize.searchParams.get("state") ?? "";
  const callback = await app.request(`/api/seller-auth/kakao/callback?code=code-${user.id}&state=${encodeURIComponent(state)}`, {
    headers: { host: HOST, "x-forwarded-proto": "https", cookie: oauthCookie ?? "", ...(options.headers ?? {}) }
  });
  return { start, authorize, callback, session: cookieOf(callback, "doogo_seller") };
}

async function me(cookie: string | null, token?: string) {
  const response = await app.request("/api/seller-auth/me", { headers: { host: HOST, ...(cookie ? { cookie } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  return ((await response.json()) as { data: { member: { consented: boolean; marketingAgreed: boolean; nickname: string | null; channelRelation: string | null } | null; gate: Record<string, boolean>; canSeePrices: boolean; canUseKeyword: boolean; canReadEncyclopedia: boolean; canApplyPartner: boolean; canSeePicks?: boolean; kakaoReady: boolean; staff: string | null; channelUrl: string | null } }).data;
}

async function consent(cookie: string, marketing = true) {
  return app.request("/api/seller-auth/consent", { method: "POST", headers: { host: HOST, cookie, "Content-Type": "application/json" }, body: JSON.stringify({ terms: true, privacy: true, marketing }) });
}

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

// 아이디·비밀번호 일반 회원가입(2026-12-20)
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

type AuthPayload = { ok: boolean; data?: { member?: Record<string, unknown>; temp?: boolean; password?: string; username?: string; mail?: { status: string; email: string | null } }; error?: { code?: string; message?: string; field?: string } };

async function postAuth(path: string, body: unknown, headers: Record<string, string> = {}, method = "POST") {
  const response = await app.request(`/api/seller-auth${path}`, {
    method,
    headers: { host: HOST, origin: `https://${HOST}`, "x-forwarded-proto": "https", "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
  return { status: response.status, payload: (await response.json()) as AuthPayload, session: cookieOf(response, "doogo_seller") };
}

const signupLocal = (overrides: Record<string, unknown> = {}, headers: Record<string, string> = {}) => postAuth("/signup", signupBody(overrides), headers);
const loginLocal = (username: string, password: string, headers: Record<string, string> = {}) => postAuth("/login", { username, password }, headers);

async function checkId(username: string) {
  const response = await app.request(`/api/seller-auth/check-id?u=${encodeURIComponent(username)}`, { headers: { host: HOST } });
  return ((await response.json()) as { data: { available: boolean; message: string } }).data;
}

async function passwordRecord(memberId: string) {
  const row = (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = ?", [`seller_password:${memberId}`])).rows[0];
  return row ? (JSON.parse(String(row.value)) as { hash: string; failed: number; lockedUntil: string | null; temp: boolean }) : null;
}

describe("공용 규칙", () => {
  it("돌아갈 경로는 이 사이트 안만 · 전화번호 모양 · 카카오 정보 읽기", () => {
    expect(safeReturnPath("/keyword?q=사과")).toBe("/keyword?q=사과");
    expect(safeReturnPath("//evil.example")).toBe("/keyword");
    expect(safeReturnPath("https://evil.example")).toBe("/keyword");
    expect(safeReturnPath("/admin/home")).toBe("/keyword");
    expect(safeReturnPath("/api/seller-auth/me")).toBe("/keyword");
    expect(koreanPhone("+82 10-1234-5678")).toBe("010-1234-5678");
    expect(koreanPhone("+82 1012345678")).toBe("010-1234-5678");
    expect(koreanPhone(null)).toBeNull();
    expect(parseKakaoProfile({ id: "abc" })).toBeNull();
    const profile = parseKakaoProfile({ id: 77, kakao_account: { email: "a@b.c", is_email_valid: false, profile: { nickname: "농부", is_default_image: true, thumbnail_image_url: "http://x/y.jpg" } } });
    expect(profile).toMatchObject({ id: "77", nickname: "농부", email: null, profileImage: null });
  });
});

describe("카카오 1초 회원가입 · 로그인", () => {
  it("처음 가입: 카카오 화면 → 돌아오면 쿠키 + 가입 마무리(동의) → 키워드 분석 쓸 수 있음", async () => {
    const login = await kakaoLogin({ id: 1001, nickname: "두고셀러", email: "seller@example.com", phone: "+82 10-2222-3333", name: "김셀러", gender: "female" });
    expect(login.authorize.origin).toBe("https://kauth.kakao.com");
    expect(login.authorize.searchParams.get("client_id")).toBe("test-rest-key");
    expect(login.authorize.searchParams.get("redirect_uri")).toBe(`https://${HOST}/api/seller-auth/kakao/callback`);
    expect(login.authorize.searchParams.get("scope")).toBeNull();
    expect(login.callback.status).toBe(302);
    expect(decodeURIComponent(login.callback.headers.get("location") ?? "")).toBe(`https://${HOST}/keyword?q=고구마#seller-login=welcome`);
    expect(login.session).toMatch(/^doogo_seller=/);
    const setCookie = login.callback.headers.getSetCookie().join("\n");
    expect(setCookie).toMatch(/doogo_seller=[^;]+;.*HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Secure/i);
    // 토큰 교환: 비밀 키 · 같은 돌아올 주소
    const tokenCall = kakaoCalls.find((call) => call.url.includes("/oauth/token"));
    expect(tokenCall?.body).toContain("client_secret=test-client-secret");
    expect(tokenCall?.body).toContain(encodeURIComponent(`https://${HOST}/api/seller-auth/kakao/callback`));
    // 쿠키 값 자체는 DB에 없음(SHA-256만)
    const token = login.session!.split("=")[1];
    const stored = await executeSql("SELECT id FROM seller_sessions");
    expect(stored.rows).toHaveLength(1);
    expect(String(stored.rows[0].id)).not.toBe(token);
    const row = (await executeSql("SELECT * FROM seller_members")).rows[0] as Record<string, unknown>;
    expect(row).toMatchObject({ provider: "kakao", providerId: "1001", nickname: "두고셀러", email: "seller@example.com", phone: "010-2222-3333", name: "김셀러", gender: "female", channelRelation: "ADDED", loginCount: 1 });
    expect(row.profileImage).toBe("https://k.kakaocdn.net/thumb.jpg");

    let status = await me(login.session);
    expect(status.member).toMatchObject({ nickname: "두고셀러", consented: false, channelRelation: "ADDED" });
    expect(status.canUseKeyword).toBe(false);
    expect(status.channelUrl).toBe("https://pf.kakao.com/_doogo/friend");

    const bad = await app.request("/api/seller-auth/consent", { method: "POST", headers: { host: HOST, cookie: login.session!, "Content-Type": "application/json" }, body: JSON.stringify({ terms: true, privacy: false, marketing: true }) });
    expect(bad.status).toBe(400);
    expect((await consent(login.session!, true)).status).toBe(200);
    status = await me(login.session);
    expect(status.member).toMatchObject({ consented: true, marketingAgreed: true });
    expect(status.canUseKeyword).toBe(true);
    expect(status.canSeePrices).toBe(true);
  });

  it("같은 카카오 계정으로 다시 로그인하면 같은 회원 · 바로 'ok' · 카카오에서 끈 값은 지우지 않음", async () => {
    const first = await kakaoLogin({ id: 1002, nickname: "첫이름", email: "first@example.com" });
    await consent(first.session!, false);
    const second = await kakaoLogin({ id: 1002, nickname: "새이름" }, "/");
    expect(second.callback.headers.get("location")).toBe(`https://${HOST}/#seller-login=ok`);
    const rows = (await executeSql("SELECT nickname, email, loginCount, marketingAgreed FROM seller_members")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ nickname: "새이름", email: "first@example.com", loginCount: 2, marketingAgreed: 0 });
  });

  it("상태 확인 실패·취소·키 없음·카카오 오류는 로그인하지 않고 까닭만 돌려줌", async () => {
    fakeKakao({ id: 1003 });
    const noCookie = await app.request("/api/seller-auth/kakao/callback?code=x&state=bad", { headers: { host: HOST, "x-forwarded-proto": "https" } });
    expect(noCookie.headers.get("location")).toBe(`https://${HOST}/keyword#seller-login=expired`);

    const start = await app.request("/api/seller-auth/kakao/start?return=/new-products", { headers: { host: HOST, "x-forwarded-proto": "https" } });
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const cancel = await app.request(`/api/seller-auth/kakao/callback?error=access_denied&state=${encodeURIComponent(state)}`, { headers: { host: HOST, "x-forwarded-proto": "https", cookie: cookieOf(start, "doogo_seller_oauth") ?? "" } });
    expect(cancel.headers.get("location")).toBe(`https://${HOST}/new-products#seller-login=cancel`);
    // 다른 브라우저의 상태(쿠키 값이 다름)
    const stolen = await app.request(`/api/seller-auth/kakao/callback?code=x&state=${encodeURIComponent(state)}`, { headers: { host: HOST, "x-forwarded-proto": "https", cookie: "doogo_seller_oauth=other" } });
    expect(stolen.headers.get("location")).toContain("#seller-login=expired");

    fakeKakao({ id: 1003 }, { tokenStatus: 400 });
    const start2 = await app.request("/api/seller-auth/kakao/start", { headers: { host: HOST, "x-forwarded-proto": "https" } });
    const state2 = new URL(start2.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const failed = await app.request(`/api/seller-auth/kakao/callback?code=x&state=${encodeURIComponent(state2)}`, { headers: { host: HOST, "x-forwarded-proto": "https", cookie: cookieOf(start2, "doogo_seller_oauth") ?? "" } });
    expect(failed.headers.get("location")).toBe(`https://${HOST}/keyword#seller-login=error`);
    expect(cookieOf(failed, "doogo_seller")).toBeNull();
    expect((await executeSql("SELECT count(*) AS count FROM seller_members")).rows[0].count).toBe(0);

    delete process.env.KAKAO_REST_API_KEY;
    const unready = await app.request("/api/seller-auth/kakao/start?return=/keyword", { headers: { host: HOST } });
    expect(unready.headers.get("location")).toContain("#seller-login=unready");
    expect((await me(null)).kakaoReady).toBe(false);
  });

  it("로그아웃 · 다른 사이트에서 보낸 요청 막기 · 탈퇴하면 개인 정보 지우고 다시 가입은 새 회원", async () => {
    const login = await kakaoLogin({ id: 1004, nickname: "탈퇴할셀러", email: "bye@example.com", phone: "+82 10-1111-2222" });
    await consent(login.session!, true);
    const cross = await app.request("/api/seller-auth/logout", { method: "POST", headers: { host: HOST, cookie: login.session!, origin: "https://evil.example" } });
    expect(cross.status).toBe(403);
    process.env.KAKAO_ADMIN_KEY = "test-admin-key";
    const withdraw = await app.request("/api/seller-auth/withdraw", { method: "POST", headers: { host: HOST, cookie: login.session!, origin: `https://${HOST}` } });
    expect(withdraw.status).toBe(200);
    expect(kakaoCalls.some((call) => call.url.includes("/v1/user/unlink") && call.auth === "KakaoAK test-admin-key")).toBe(true);
    const row = (await executeSql("SELECT * FROM seller_members")).rows[0] as Record<string, unknown>;
    expect(row).toMatchObject({ status: "withdrawn", nickname: null, email: null, phone: null, marketingAgreed: 0 });
    expect(String(row.providerId)).toMatch(/^withdrawn:/);
    expect((await executeSql("SELECT count(*) AS count FROM seller_sessions")).rows[0].count).toBe(0);
    expect((await me(login.session)).member).toBeNull();
    const again = await kakaoLogin({ id: 1004, nickname: "다시가입" });
    expect(again.callback.headers.get("location")).toContain("#seller-login=welcome");
    expect((await executeSql("SELECT count(*) AS count FROM seller_members")).rows[0].count).toBe(2);
    const logout = await app.request("/api/seller-auth/logout", { method: "POST", headers: { host: HOST, cookie: again.session! } });
    expect(logout.status).toBe(200);
    expect(cookieOf(logout, "doogo_seller")).toBe("doogo_seller=");
    expect((await me(again.session)).member).toBeNull();
  });
});

describe("관리자 > 셀러 회원", () => {
  it("목록·검색·거르기 · 이용 막기(로그인도 끝) · 메모 · 마케팅 동의 회원만 엑셀 · 로그인 없으면 401", async () => {
    const a = await kakaoLogin({ id: 2001, nickname: "마케팅동의", email: "yes@example.com", phone: "+82 10-5555-6666" });
    await consent(a.session!, true);
    const b = await kakaoLogin({ id: 2002, nickname: "마케팅거절" });
    await consent(b.session!, false);
    await kakaoLogin({ id: 2003, nickname: "가입중" });
    expect((await app.request("/api/seller-auth/admin/members")).status).toBe(401);
    const token = await adminToken();
    const auth = { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" };
    const list = (await (await app.request("/api/seller-auth/admin/members", { headers: auth })).json()) as { data: { ready: boolean; total: number; counts: Record<string, number>; members: Array<{ id: string; nickname: string; consented: boolean }>; kakao: { ready: boolean; redirectUri: string; channel: boolean } } };
    expect(list.data.ready).toBe(true);
    expect(list.data.total).toBe(3);
    expect(list.data.counts).toMatchObject({ all: 3, active: 3, marketing: 1, pending: 1, today: 3 });
    expect(list.data.kakao).toMatchObject({ ready: true, channel: true, redirectUri: `https://${HOST}/api/seller-auth/kakao/callback` });
    const search = (await (await app.request(`/api/seller-auth/admin/members?q=${encodeURIComponent("5555")}`, { headers: auth })).json()) as { data: { members: Array<{ nickname: string }> } };
    expect(search.data.members.map((member) => member.nickname)).toEqual(["마케팅동의"]);
    const marketing = (await (await app.request("/api/seller-auth/admin/members?filter=marketing", { headers: auth })).json()) as { data: { members: Array<{ nickname: string }> } };
    expect(marketing.data.members.map((member) => member.nickname)).toEqual(["마케팅동의"]);

    const target = list.data.members.find((member) => member.nickname === "마케팅거절")!;
    const blocked = await app.request(`/api/seller-auth/admin/members/${target.id}`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ status: "blocked", memo: "광고 글 도배" }) });
    expect(blocked.status).toBe(200);
    expect((await me(b.session)).member).toBeNull();
    const relogin = await kakaoLogin({ id: 2002, nickname: "마케팅거절" });
    expect(relogin.callback.headers.get("location")).toContain("#seller-login=blocked");
    expect(relogin.session).toBeNull();

    const exported = await app.request("/api/seller-auth/admin/export", { headers: auth });
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toContain("spreadsheetml");
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await exported.arrayBuffer());
    const sheet = workbook.worksheets[0];
    expect(sheet.rowCount).toBe(2);
    // 가입 방법 · 아이디 · 이름 · 닉네임(카카오) · 전화번호 …
    expect(sheet.getRow(1).getCell(1).value).toBe("가입 방법");
    expect(sheet.getRow(2).getCell(1).value).toBe("카카오");
    expect(sheet.getRow(2).getCell(4).value).toBe("마케팅동의");
    expect(sheet.getRow(2).getCell(5).value).toBe("010-5555-6666");
  });

  it("가입 방법 거르기(2026-12-24 \"카카오 로그인과 일반 회원을 분류\"): provider=kakao|local · 상태 탭·찾기와 함께 · 숫자 카드(counts)는 늘 전체 · providerCounts는 지금 탭 안 · tabCounts는 지금 가입 방법 안", async () => {
    const a = await kakaoLogin({ id: 2101, nickname: "카카오동의" });
    await consent(a.session!, true);
    await kakaoLogin({ id: 2102, nickname: "카카오가입중" });
    expect((await signupLocal({ marketing: true })).status).toBe(200);
    expect((await signupLocal({ username: "dalbit02", name: "이달빛", email: "moon@example.com", phone: "01033334444" })).status).toBe(200);
    const token = await adminToken();
    const auth = { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" };
    type View = { data: { total: number; provider: string; counts: Record<string, number>; providerCounts: Record<string, number>; tabCounts: Record<string, number>; members: Array<{ provider: string; nickname: string | null; username: string | null }> } };
    const list = async (query: string) => (await (await app.request(`/api/seller-auth/admin/members?${query}`, { headers: auth })).json()) as View;

    const all = await list("");
    expect(all.data.provider).toBe("all");
    expect(all.data.total).toBe(4);
    expect(all.data.providerCounts).toEqual({ all: 4, kakao: 2, local: 2 });
    expect(all.data.tabCounts).toEqual(all.data.counts);

    const kakao = await list("provider=kakao");
    expect(kakao.data.provider).toBe("kakao");
    expect(kakao.data.total).toBe(2);
    expect(kakao.data.members.map((member) => member.provider)).toEqual(["kakao", "kakao"]);
    // 숫자 카드는 가입 방법과 상관없이 전체 · 상태 탭 숫자는 카카오 회원 안에서
    expect(kakao.data.counts).toMatchObject({ all: 4, active: 4, marketing: 2, pending: 1, kakao: 2 });
    expect(kakao.data.tabCounts).toMatchObject({ all: 2, active: 2, marketing: 1, pending: 1 });

    const local = await list("provider=local&filter=marketing");
    expect(local.data.members.map((member) => member.username)).toEqual(["haetsal01"]);
    // 마케팅 동의 탭 안: 카카오 1명 · 아이디 1명
    expect(local.data.providerCounts).toEqual({ all: 2, kakao: 1, local: 1 });
    expect(local.data.tabCounts).toMatchObject({ all: 2, active: 2, marketing: 1, pending: 0, kakao: 0 });

    const searched = await list(`provider=kakao&q=${encodeURIComponent("가입중")}`);
    expect(searched.data.members.map((member) => member.nickname)).toEqual(["카카오가입중"]);
    expect((await list(`provider=local&q=${encodeURIComponent("가입중")}`)).data.total).toBe(0);
    // 모르는 값은 전체
    const unknown = await list("provider=naver");
    expect(unknown.data.provider).toBe("all");
    expect(unknown.data.total).toBe(4);
  });
});

describe("가입 순간 두고푸드 카카오톡 채널 친구(2026-12-20 관리자 요청 \"1초 회원가입을 하는 순간 두고푸드 카카오 채널 친구가 자동으로\")", () => {
  const WEBHOOK = "/api/seller-auth/kakao/channel-webhook";
  const kakaoHeaders = (key = "test-admin-key") => ({ host: HOST, "x-forwarded-proto": "https", Authorization: `KakaoAK ${key}`, "User-Agent": "KakaoOpenAPI/1.0", "X-Kakao-Resource-ID": "res-1", "Content-Type": "application/json" });
  const webhook = (body: unknown, headers: Record<string, string> = kakaoHeaders()) => app.request(WEBHOOK, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  const relationOf = async (kakaoId: string) => (await executeSql("SELECT channelRelation, channelCheckedAt FROM seller_members WHERE provider = 'kakao' AND providerId = ?", [kakaoId])).rows[0] as { channelRelation: string | null; channelCheckedAt: string | null } | undefined;

  it("키: 카카오가 클라이언트 시크릿을 기본으로 켜 두어 REST API 키 + 클라이언트 시크릿이 모두 있어야 버튼이 켜짐", async () => {
    delete process.env.KAKAO_CLIENT_SECRET;
    expect((await me(null)).kakaoReady).toBe(false);
    const unready = await app.request("/api/seller-auth/kakao/start?return=/keyword", { headers: { host: HOST } });
    expect(unready.headers.get("location")).toContain("#seller-login=unready");
    const token = await adminToken();
    const list = (await (await app.request("/api/seller-auth/admin/members", { headers: { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" } })).json()) as { data: { kakao: { ready: boolean; missing: string[] } } };
    expect(list.data.kakao).toMatchObject({ ready: false, missing: ["KAKAO_CLIENT_SECRET"] });
    process.env.KAKAO_CLIENT_SECRET = "test-client-secret";
    expect((await me(null)).kakaoReady).toBe(true);
  });

  it("가입할 때 친구 관계를 읽어 저장: 채널 ID가 있으면 그 채널만 묻고(channel_ids) · 없으면 앱에 연결된 첫 채널 · 채널 상태 동의가 없어 카카오가 오류면 비워 둠", async () => {
    await kakaoLogin({ id: 3001, nickname: "채널친구" });
    const asked = kakaoCalls.find((call) => call.url.includes("/v2/api/talk/channels"))!;
    expect(new URL(asked.url).searchParams.get("channel_ids")).toBe("_doogo");
    expect(new URL(asked.url).searchParams.get("channel_id_type")).toBe("channel_public_id");
    expect(asked.auth).toBe("Bearer kakao-access-3001");
    expect((await relationOf("3001"))?.channelRelation).toBe("ADDED");

    delete process.env.KAKAO_CHANNEL_ID;
    await kakaoLogin({ id: 3002, nickname: "채널아이디없음" }, "/", { channels: [{ channel_public_id: "_firstChannel", relation: "NONE" }] });
    const plain = kakaoCalls.find((call) => call.url.includes("/v2/api/talk/channels"))!;
    expect(new URL(plain.url).searchParams.get("channel_ids")).toBeNull();
    expect((await relationOf("3002"))?.channelRelation).toBe("NONE");
    // 채널 ID가 없으면 친구 추가 링크는 없음(관계는 기록)
    expect((await me(null)).channelUrl).toBeNull();

    process.env.KAKAO_CHANNEL_ID = "_doogo";
    const refused = await kakaoLogin({ id: 3003, nickname: "동의안함" }, "/", { channelsStatus: 403 });
    expect(refused.callback.headers.get("location")).toContain("#seller-login=welcome");
    expect(await relationOf("3003")).toMatchObject({ channelRelation: null, channelCheckedAt: null });
  });

  it("카카오톡 채널 웹훅: 대표 어드민 키로만 받음 · 추가·차단이 회원 관계에 바로 · 늦게 온 예전 알림 무시 · 동의 안 한 회원·다른 채널은 회원을 바꾸지 않음", async () => {
    await kakaoLogin({ id: 3101, nickname: "나중에추가" }, "/", { relation: "NONE" });
    expect((await relationOf("3101"))?.channelRelation).toBe("NONE");
    const added = { event: "added", id: "3101", id_type: "app_user_id", channel_public_id: "_doogo", channel_uuid: "@두고푸드", updated_at: new Date().toISOString() };

    // 어드민 키가 없거나 다르면 401, 아무것도 바꾸지 않음
    expect((await webhook(added)).status).toBe(401);
    process.env.KAKAO_ADMIN_KEY = "test-admin-key";
    expect((await webhook(added, kakaoHeaders("wrong-key"))).status).toBe(401);
    expect((await webhook(added, { ...kakaoHeaders(), Authorization: "" })).status).toBe(401);
    expect((await relationOf("3101"))?.channelRelation).toBe("NONE");

    const ok = await webhook(added);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { data: { matched: boolean } }).data.matched).toBe(true);
    expect(await relationOf("3101")).toMatchObject({ channelRelation: "ADDED", channelCheckedAt: added.updated_at });

    // 더 앞선 시각의 차단 알림이 늦게 오면 무시
    const stale = await webhook({ ...added, event: "blocked", updated_at: "2026-01-01T00:00:00Z" });
    expect(((await stale.json()) as { data: { matched: boolean } }).data.matched).toBe(false);
    expect((await relationOf("3101"))?.channelRelation).toBe("ADDED");
    // 그 뒤의 차단은 반영(예전 칸 이름 plus_friend_public_id · timestamp도 받음)
    const blocked = await webhook({ event: "blocked", id: 3101, id_type: "app_user_id", plus_friend_public_id: "_doogo", timestamp: Date.now() + 2000 });
    expect(blocked.status).toBe(200);
    expect((await relationOf("3101"))?.channelRelation).toBe("BLOCKED");

    // 채널 상태에 동의하지 않은 사용자(open_id) · 다른 채널 · 모르는 회원: 200(카카오가 웹훅을 멈추지 않게) · 회원은 그대로
    for (const body of [
      { ...added, id: "open-abc", id_type: "open_id", updated_at: new Date(Date.now() + 3000).toISOString() },
      { ...added, channel_public_id: "_other", updated_at: new Date(Date.now() + 3000).toISOString() },
      { ...added, id: "999999", updated_at: new Date(Date.now() + 3000).toISOString() }
    ]) {
      const response = await webhook(body);
      expect(response.status).toBe(200);
      expect(((await response.json()) as { data: { matched: boolean } }).data.matched).toBe(false);
    }
    expect((await relationOf("3101"))?.channelRelation).toBe("BLOCKED");

    // 모양이 다르면 400 · 너무 크면 413
    expect((await webhook({ event: "deleted", id: "3101", id_type: "app_user_id", channel_public_id: "_doogo" })).status).toBe(400);
    expect((await webhook("not json")).status).toBe(400);
    expect((await webhook({ ...added, padding: "x".repeat(9000) })).status).toBe(413);

    // 관리자 화면: 웹훅 주소 · 채널 ID · 받은 기록(두고푸드 채널 알림만 셈)
    const token = await adminToken();
    const list = (await (await app.request("/api/seller-auth/admin/members", { headers: { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" } })).json()) as { data: { kakao: { webhookUrl: string; channelId: string; adminKey: boolean; webhook: { count: number; added: number; blocked: number; matched: number; lastEvent: string; lastAt: string } } } };
    expect(list.data.kakao).toMatchObject({ webhookUrl: `https://${HOST}/api/seller-auth/kakao/channel-webhook`, channelId: "_doogo", adminKey: true });
    expect(list.data.kakao.webhook).toMatchObject({ count: 5, added: 3, blocked: 2, matched: 2, lastEvent: "added" });
    expect(typeof list.data.kakao.webhook.lastAt).toBe("string");
  });

  it("관리자: 채널 친구 수·'채널 친구' 탭 · '채널 친구 다시 확인'(어드민 키로 여러 회원 한 번에 · 카카오 오류는 까닭과 함께)", async () => {
    await kakaoLogin({ id: 3201, nickname: "가입때추가" }, "/", { relation: "ADDED" });
    await kakaoLogin({ id: 3202, nickname: "추가안함" }, "/", { relation: "NONE" });
    await kakaoLogin({ id: 3203, nickname: "동의없음" }, "/", { channelsStatus: 403 });
    const local = await signupLocal({ username: "localseller", email: "local@example.com", phone: "01077778888" });
    expect(local.status).toBe(200);
    const token = await adminToken();
    const auth = { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" };
    type ListBody = { data: { counts: Record<string, number>; members: Array<{ nickname: string | null; channelRelation: string | null }> } };
    const listOf = async (query = "") => ((await (await app.request(`/api/seller-auth/admin/members${query}`, { headers: auth })).json()) as ListBody).data;
    let list = await listOf();
    expect(list.counts).toMatchObject({ all: 4, active: 4, kakao: 3, channel: 1 });
    expect((await listOf("?filter=channel")).members.map((member) => member.nickname)).toEqual(["가입때추가"]);

    // 어드민 키가 없으면 400 · 관리자가 아니면 401
    expect((await app.request("/api/seller-auth/admin/channel-refresh", { method: "POST", headers: auth })).status).toBe(400);
    expect((await app.request("/api/seller-auth/admin/channel-refresh", { method: "POST", headers: { host: HOST } })).status).toBe(401);

    process.env.KAKAO_ADMIN_KEY = "test-admin-key";
    const multiCalls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      multiCalls.push(`${(init?.headers as Record<string, string>)?.Authorization} ${url}`);
      if (url.startsWith("https://kapi.kakao.com/v2/api/talk/channels/multi")) {
        return json([
          { user_id: 3201, channels: [{ channel_public_id: "_doogo", channel_uuid: "@두고푸드", relation: "ADDED" }] },
          { user_id: 3202, channels: [{ channel_public_id: "_doogo", channel_uuid: "@두고푸드", relation: "ADDED" }] }
        ]);
      }
      return json({ message: "not found" }, 404);
    }));
    const refreshed = await app.request("/api/seller-auth/admin/channel-refresh", { method: "POST", headers: auth });
    expect(refreshed.status).toBe(200);
    expect(((await refreshed.json()) as { data: Record<string, unknown> }).data).toMatchObject({ members: 3, checked: 2, added: 2, blocked: 0, none: 0, changed: 1, unknown: 1 });
    expect(multiCalls).toHaveLength(1);
    const asked = new URL(multiCalls[0].split(" ")[2]);
    expect(multiCalls[0].startsWith("KakaoAK test-admin-key ")).toBe(true);
    expect(asked.searchParams.get("target_id_type")).toBe("user_id");
    expect(asked.searchParams.get("target_ids")?.split(",").sort()).toEqual(["3201", "3202", "3203"]);
    expect(asked.searchParams.get("channel_ids")).toBe("_doogo");
    list = await listOf();
    expect(list.counts.channel).toBe(2);
    expect((await relationOf("3203"))?.channelRelation).toBeNull();

    // 어드민 키에 채널 관계 조회가 허용되지 않음(-3) → 502 + 고칠 곳
    vi.stubGlobal("fetch", vi.fn(async () => json({ msg: "This api is not allowed by using app_key", code: -3 }, 403)));
    const denied = await app.request("/api/seller-auth/admin/channel-refresh", { method: "POST", headers: auth });
    expect(denied.status).toBe(502);
    expect(((await denied.json()) as { error: { message: string } }).error.message).toContain("사용 가능 API");
  });
});

describe("연결 해제 웹훅(2026-12-21 관리자 요청 \"카카오 1초 회원가입은 최대한 여기서 마무리\")", () => {
  const UNLINK = "/api/seller-auth/kakao/unlink-webhook";
  const kakaoAuth = (key = "test-admin-key") => ({ host: HOST, "x-forwarded-proto": "https", Authorization: `KakaoAK ${key}`, "User-Agent": "KakaoOpenAPI/1.0" });
  const memberRow = async (memberId: string) => (await executeSql("SELECT provider, providerId, status, nickname, email, withdrawnAt FROM seller_members WHERE id = ?", [memberId])).rows[0] as { provider: string; providerId: string; status: string; nickname: string | null; email: string | null; withdrawnAt: string | null } | undefined;
  const memberIdOf = async (kakaoId: string) => String((await executeSql("SELECT id FROM seller_members WHERE provider = 'kakao' AND providerId = ?", [kakaoId])).rows[0]?.id ?? "");
  const lookups: Array<{ url: string; auth?: string }> = [];

  // 카카오에 "이 회원 아직 이어져 있나?"를 물을 때의 가짜 응답: linked → 200 · unlinked → -101 · gone → -103 · error → 500 · slow → 응답 없음(시간 초과)
  function fakeLinkState(states: Record<string, "linked" | "unlinked" | "gone" | "error" | "slow">) {
    lookups.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      lookups.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization });
      if (url.startsWith("https://kapi.kakao.com/v2/user/me")) {
        const id = new URL(url).searchParams.get("target_id") ?? "";
        const state = states[id] ?? "unlinked";
        if (state === "linked") return json({ id: Number(id), connected_at: "2026-12-21T00:00:00Z" });
        if (state === "unlinked") return json({ msg: "NotRegisteredUserException", code: -101 }, 400);
        if (state === "gone") return json({ msg: "not exist kakao account", code: -103 }, 400);
        if (state === "slow") {
          return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
        }
        return json({ msg: "internal error", code: -1 }, 500);
      }
      return json({ message: "not found" }, 404);
    }));
  }

  it("대표 어드민 키로만 받음(GET·POST 모두) · 계정 상태 변경 웹훅(SET)이 잘못 오면 서버 기록에 그 종류가 보임", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // 어드민 키가 없거나 다르면 401
    expect((await app.request(`${UNLINK}?user_id=1&referrer_type=UNLINK_FROM_APPS`, { headers: kakaoAuth() })).status).toBe(401);
    process.env.KAKAO_ADMIN_KEY = "test-admin-key";
    expect((await app.request(`${UNLINK}?user_id=1&referrer_type=UNLINK_FROM_APPS`, { headers: kakaoAuth("wrong-key") })).status).toBe(401);
    expect((await app.request(UNLINK, { method: "POST", headers: { host: HOST, "Content-Type": "application/x-www-form-urlencoded" }, body: "user_id=1" })).status).toBe(401);
    // 채널 웹훅 주소에 계정 상태 변경 웹훅(SET)이 오면: 401 + 기록에 type·hint(값·키는 없음)
    const set = await app.request("/api/seller-auth/kakao/channel-webhook", { method: "POST", headers: { host: HOST, "Content-Type": "application/secevent+jwt", Accept: "application/json" }, body: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln" });
    expect(set.status).toBe(401);
    const lines = warn.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("channel webhook rejected") && line.includes("\"type\":\"secevent+jwt\"") && line.includes("\"hint\":\"account-status-webhook\"") && line.includes("\"scheme\":\"none\""))).toBe(true);
    expect(lines.some((line) => line.includes("unlink webhook rejected") && line.includes("\"scheme\":\"KakaoAK\""))).toBe(true);
    expect(lines.join("\n")).not.toContain("wrong-key");
    expect(lines.join("\n")).not.toContain("test-admin-key");
    warn.mockRestore();
  });

  it("카카오에서 정말 끊긴 회원만 탈퇴 처리(개인 정보 비움 · 로그인 끝 · 카카오 연결 끊기 API는 다시 부르지 않음) · 웹훅 테스트처럼 아직 이어져 있으면 그대로", async () => {
    process.env.KAKAO_ADMIN_KEY = "test-admin-key";
    const gone = await kakaoLogin({ id: 4101, nickname: "연결끊은셀러", email: "gone@example.com" }, "/");
    const stay = await kakaoLogin({ id: 4102, nickname: "테스트대상", email: "stay@example.com" }, "/");
    expect((await me(gone.session)).member).not.toBeNull();
    fakeLinkState({ "4101": "unlinked", "4102": "linked" });

    // GET(쿼리) — 카카오계정 페이지에서 연결 끊기
    const first = await app.request(`${UNLINK}?app_id=1704140&user_id=4101&referrer_type=UNLINK_FROM_APPS`, { headers: kakaoAuth() });
    expect(first.status).toBe(200);
    expect(((await first.json()) as { data: { result: string } }).data.result).toBe("withdrawn");
    const goneId = (await executeSql("SELECT id FROM seller_members WHERE nickname IS NULL AND status = 'withdrawn'")).rows.map((row) => String(row.id));
    expect(goneId).toHaveLength(1);
    expect(await memberRow(goneId[0])).toMatchObject({ provider: "kakao", status: "withdrawn", nickname: null, email: null });
    expect((await memberRow(goneId[0]))?.providerId.startsWith("withdrawn:")).toBe(true);
    expect((await me(gone.session)).member).toBeNull();
    // 카카오에 다시 물은 것: 어드민 키 · target_id_type=user_id · 그 회원 번호 / 연결 끊기 API는 부르지 않음
    expect(lookups).toHaveLength(1);
    expect(lookups[0].auth).toBe("KakaoAK test-admin-key");
    expect(new URL(lookups[0].url).searchParams.get("target_id_type")).toBe("user_id");
    expect(new URL(lookups[0].url).searchParams.get("target_id")).toBe("4101");
    expect(lookups.some((call) => call.url.includes("/v1/user/unlink"))).toBe(false);

    // POST(폼) — 카카오가 '아직 이어져 있다'고 하면(웹훅 테스트) 회원·로그인 그대로
    const test = await app.request(UNLINK, { method: "POST", headers: { ...kakaoAuth(), "Content-Type": "application/x-www-form-urlencoded" }, body: "app_id=1704140&user_id=4102&referrer_type=UNLINK_FROM_APPS" });
    expect(((await test.json()) as { data: { result: string } }).data.result).toBe("linked");
    expect(await memberRow(await memberIdOf("4102"))).toMatchObject({ status: "active", nickname: "테스트대상", email: "stay@example.com" });
    expect((await me(stay.session)).member).not.toBeNull();

    // 다시 같은 회원 알림이 와도(이미 탈퇴) 두고푸드 회원이 아님 → 카카오에 묻지 않음
    lookups.length = 0;
    const again = await app.request(`${UNLINK}?user_id=4101&referrer_type=ACCOUNT_DELETE`, { headers: kakaoAuth() });
    expect(((await again.json()) as { data: { result: string } }).data.result).toBe("no-member");
    expect(lookups).toHaveLength(0);
  });

  it("카카오계정 탈퇴(-103)도 탈퇴 처리 · 카카오에 묻지 못하면(오류·시간 초과) 로그인만 끝내고 회원 정보는 그대로 · 모양이 다르면 200으로 무시 · 관리자 화면 기록", async () => {
    process.env.KAKAO_ADMIN_KEY = "test-admin-key";
    await kakaoLogin({ id: 4201, nickname: "계정탈퇴" }, "/");
    const errored = await kakaoLogin({ id: 4202, nickname: "확인못함" }, "/");
    const slow = await kakaoLogin({ id: 4203, nickname: "느린응답" }, "/");
    fakeLinkState({ "4201": "gone", "4202": "error", "4203": "slow" });

    const deleted = await app.request(UNLINK, { method: "POST", headers: { ...kakaoAuth(), "Content-Type": "application/x-www-form-urlencoded" }, body: "user_id=4201&referrer_type=ACCOUNT_DELETE" });
    expect(((await deleted.json()) as { data: { result: string } }).data.result).toBe("withdrawn");

    const unverified = await app.request(`${UNLINK}?user_id=4202&referrer_type=UNLINK_FROM_APPS`, { headers: kakaoAuth() });
    expect(((await unverified.json()) as { data: { result: string } }).data.result).toBe("unverified");
    expect(await memberRow(await memberIdOf("4202"))).toMatchObject({ status: "active", nickname: "확인못함" });
    expect((await me(errored.session)).member).toBeNull();

    // 카카오가 2초 안에 답하지 않으면 확인 못 함(웹훅은 3초 안에 답해야 함)
    const startedAt = Date.now();
    const timedOut = await app.request(`${UNLINK}?user_id=4203&referrer_type=UNLINK_FROM_APPS`, { headers: kakaoAuth() });
    expect(Date.now() - startedAt).toBeLessThan(2_900);
    expect(((await timedOut.json()) as { data: { result: string } }).data.result).toBe("unverified");
    expect((await me(slow.session)).member).toBeNull();

    // 회원 번호가 없거나 숫자가 아니면 200 + ignored(카카오가 웹훅을 멈추지 않게)
    for (const query of ["referrer_type=UNLINK_FROM_APPS", "user_id=abc", "user_id="]) {
      const response = await app.request(`${UNLINK}?${query}`, { headers: kakaoAuth() });
      expect(response.status).toBe(200);
      expect(((await response.json()) as { data: { result: string } }).data.result).toBe("ignored");
    }
    // 모르는 회원 → no-member
    const unknown = await app.request(`${UNLINK}?user_id=99999999`, { headers: kakaoAuth() });
    expect(((await unknown.json()) as { data: { result: string } }).data.result).toBe("no-member");

    const token = await adminToken();
    const list = (await (await app.request("/api/seller-auth/admin/members", { headers: { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" } })).json()) as { data: { counts: Record<string, number>; kakao: { unlinkWebhookUrl: string; unlinkWebhook: Record<string, unknown> } } };
    expect(list.data.kakao.unlinkWebhookUrl).toBe(`https://${HOST}/api/seller-auth/kakao/unlink-webhook`);
    expect(list.data.kakao.unlinkWebhook).toMatchObject({ count: 4, withdrawn: 1, linked: 0, noMember: 1, unverified: 2, lastResult: "no-member" });
    expect(list.data.counts).toMatchObject({ kakao: 2, withdrawn: 1 });
  });

  it("관리자 숫자: 카카오 회원 중 채널 관계를 읽은 회원(channelKnown) — 0이면 앱에 채널이 아직 연결되지 않은 것", async () => {
    await kakaoLogin({ id: 4301, nickname: "관계모름" }, "/", { channelsStatus: 403 });
    const token = await adminToken();
    const auth = { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" };
    const countsOf = async () => ((await (await app.request("/api/seller-auth/admin/members", { headers: auth })).json()) as { data: { counts: Record<string, number> } }).data.counts;
    expect(await countsOf()).toMatchObject({ kakao: 1, channel: 0, channelKnown: 0 });
    await kakaoLogin({ id: 4302, nickname: "친구아님" }, "/", { relation: "NONE" });
    expect(await countsOf()).toMatchObject({ kakao: 2, channel: 0, channelKnown: 1 });
  });
});

describe("가입·접속 지역(IP) — 2026-12-21 관리자 요청 \"IP 추적 기능을 넣어서 어느 지역에 가입했는지 볼 수 있게\"", () => {
  type GeoView = { ip: string | null; label: string; domestic: boolean; country: string | null; region: string | null; city: string | null; at: string };
  type ListMember = { id: string; username: string | null; geo?: { signup: GeoView | null; last: GeoView | null; sameIp: number } };
  const where = (ip: string, country: string, region: string, city: string) => ({ "x-forwarded-for": ip, "x-vercel-ip-country": country, "x-vercel-ip-country-region": region, "x-vercel-ip-city": city });

  async function adminList(token: string, query = "") {
    const response = await app.request(`/api/seller-auth/admin/members${query ? `?q=${encodeURIComponent(query)}` : ""}`, { headers: { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https" } });
    return ((await response.json()) as { data: { members: ListMember[]; geo: { items: Array<{ key: string; label: string; count: number }>; unknown: number } } }).data;
  }

  it("가입할 때 IP·지역(경기 성남시)을 적고, 같은 IP 가입 수 · 로그인하면 최근 접속만 바뀌고 · 기록 없는 회원은 '지역 모름' 수에", async () => {
    const logs: string[] = [];
    const keep = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
    vi.spyOn(console, "info").mockImplementation(keep);
    vi.spyOn(console, "warn").mockImplementation(keep);
    vi.spyOn(console, "log").mockImplementation(keep);
    const first = await signupLocal({}, where("211.234.10.20", "KR", "41", "Seongnam-si"));
    expect(first.status).toBe(200);
    const second = await signupLocal({ username: "dalbit02", email: "moon@example.com", phone: "01044445555" }, where("211.234.10.20", "KR", "11", "Gangnam-gu"));
    expect(second.status).toBe(200);
    // 머리글이 없는 곳(로컬·시험 환경)에서 가입 → 기록 없음
    const third = await signupLocal({ username: "byeol03", email: "star@example.com", phone: "01066667777" });
    expect(third.status).toBe(200);
    const token = await adminToken();
    let list = await adminList(token);
    const byName = (username: string) => list.members.find((member) => member.username === username)!;
    expect(byName("haetsal01").geo?.signup).toMatchObject({ ip: "211.234.10.20", country: "KR", region: "41", city: "Seongnam-si", label: "경기 성남시", domestic: true });
    expect(byName("haetsal01").geo?.last?.label).toBe("경기 성남시");
    expect(byName("dalbit02").geo?.signup?.label).toBe("서울 강남구");
    // 가입 IP가 같은 다른 회원 1명씩
    expect(byName("haetsal01").geo?.sameIp).toBe(1);
    expect(byName("dalbit02").geo?.sameIp).toBe(1);
    expect(byName("byeol03").geo).toEqual({ signup: null, last: null, sameIp: 0 });
    expect(list.geo).toEqual({ items: [{ key: "KR-경기", label: "경기", count: 1 }, { key: "KR-서울", label: "서울", count: 1 }], unknown: 1 });
    // 회원 찾기에 IP를 넣으면 그 IP로 가입·접속한 회원(같은 IP 가입 칩을 누를 때)
    expect((await adminList(token, "211.234.10.20")).members.map((member) => member.username).sort()).toEqual(["dalbit02", "haetsal01"]);
    expect((await adminList(token, "211.234.10.21")).members).toHaveLength(0);
    // 시·도 이름으로 찾으면 그 지역에서 가입한 회원(가입 지역 줄의 칩을 누를 때) · '서울특별시'·'경기도'도 같게
    expect((await adminList(token, "경기")).members.map((member) => member.username)).toEqual(["haetsal01"]);
    expect((await adminList(token, "경기도")).members.map((member) => member.username)).toEqual(["haetsal01"]);
    expect((await adminList(token, "서울특별시")).members.map((member) => member.username)).toEqual(["dalbit02"]);
    expect((await adminList(token, "부산")).members).toHaveLength(0);

    // 해외에서 로그인 → 최근 접속만 '미국', 가입 지역은 그대로
    const login = await loginLocal("haetsal01", "sun2026!!", where("8.8.4.4", "US", "CA", "Mountain%20View"));
    expect(login.status).toBe(200);
    // 기록 없던 회원이 로그인하면 최근 접속만 생김(가입 지역은 계속 없음)
    expect((await loginLocal("byeol03", "sun2026!!", where("175.223.1.2", "KR", "26", "Haeundae-gu"))).status).toBe(200);
    list = await adminList(token);
    expect(byName("haetsal01").geo?.signup?.label).toBe("경기 성남시");
    expect(byName("haetsal01").geo?.last).toMatchObject({ ip: "8.8.4.4", label: "미국", domestic: false, city: "Mountain View" });
    expect(byName("byeol03").geo?.signup).toBeNull();
    expect(byName("byeol03").geo?.last?.label).toBe("부산 해운대구");
    expect(list.geo?.unknown).toBe(1);
    // 마지막 접속 IP로도 찾음
    expect((await adminList(token, "8.8.4.4")).members.map((member) => member.username)).toEqual(["haetsal01"]);

    // 메모를 고쳐도 응답에 지역이 그대로(화면이 줄을 바꿔 끼움)
    const memo = await app.request(`/api/seller-auth/admin/members/${byName("dalbit02").id}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, host: HOST, "x-forwarded-proto": "https", "Content-Type": "application/json" },
      body: JSON.stringify({ memo: "같은 IP 확인" })
    });
    const updated = ((await memo.json()) as { data: { member: ListMember } }).data.member;
    expect(updated.geo?.signup?.label).toBe("서울 강남구");
    expect(updated.geo?.sameIp).toBe(1);

    // 탈퇴하면 IP·지역 기록을 지우고, 같은 IP 수에서도 빠짐
    const withdraw = await app.request("/api/seller-auth/withdraw", { method: "POST", headers: { host: HOST, origin: `https://${HOST}`, cookie: second.session! } });
    expect(withdraw.status).toBe(200);
    expect((await executeSql("SELECT key FROM baljuora_sync_store WHERE key = ?", [`seller_geo:${byName("dalbit02").id}`])).rows).toHaveLength(0);
    list = await adminList(token);
    expect(byName("haetsal01").geo?.sameIp).toBe(0);
    expect(list.geo).toEqual({ items: [{ key: "KR-경기", label: "경기", count: 1 }], unknown: 1 });

    // 서버 기록(로그)에는 IP·지역을 남기지 않음
    expect(logs.join("\n")).not.toMatch(/211\.234|8\.8\.4\.4|175\.223|Seongnam|Haeundae|Mountain/);
  });

  it("카카오로 처음 가입하면 가입 지역, 다시 로그인하면 최근 접속만 · 이상한 머리글 값은 버림", async () => {
    const joined = await kakaoLogin({ id: 4101, nickname: "해운대 셀러" }, "/keyword", { headers: where("175.223.10.11", "KR", "26", "Haeundae-gu") });
    expect(joined.callback.status).toBe(302);
    const token = await adminToken();
    // IP·나라가 모두 이상하면 아무것도 적지 않음(최근 접속은 가입 때 그대로)
    await kakaoLogin({ id: 4101, nickname: "해운대 셀러" }, "/keyword", { headers: { "x-forwarded-for": "<script>", "x-vercel-ip-country": "XX", "x-vercel-ip-country-region": "$$", "x-vercel-ip-city": "Seoul" } });
    let member = (await adminList(token)).members[0];
    expect(member.geo?.signup).toMatchObject({ ip: "175.223.10.11", label: "부산 해운대구" });
    expect(member.geo?.last).toMatchObject({ ip: "175.223.10.11", label: "부산 해운대구" });
    // IP는 맞고 지역만 이상하면 지역은 버리고, 도시 이름은 꺾쇠를 빼고 적음 → '국내(지역 모름)'
    await kakaoLogin({ id: 4101, nickname: "해운대 셀러" }, "/keyword", { headers: { "x-forwarded-for": "175.223.10.12, 10.0.0.1", "x-vercel-ip-country": "kr", "x-vercel-ip-country-region": "$$", "x-vercel-ip-city": "%3Cb%3E%EC%A0%9C%EC%A3%BC" } });
    member = (await adminList(token)).members[0];
    expect(member.geo?.signup).toMatchObject({ ip: "175.223.10.11", label: "부산 해운대구" });
    expect(member.geo?.last).toMatchObject({ ip: "175.223.10.12", country: "KR", region: null, city: "b제주", label: "국내(지역 모름)", domestic: true });
  });
});

describe("가격 잠금", () => {
  async function seedProduct() {
    await executeSql("INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES ('cat-farm', '🥕 농산', 'domestic', 20, 1) ON CONFLICT(id) DO NOTHING");
    await executeSql("INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES ('p-sweet', 'PD-SWEET', '밤고구마 5kg', NULL, '해남농원', 9000, 15000, 16500, 25000, 'fixed', 'domestic', 'cat-farm', 1, 0, 1, 1)");
    await executeSql("INSERT INTO price_histories (id, productId, productName, field, oldPrice, newPrice, changedBy, changedAt) VALUES ('h-1', 'p-sweet', '밤고구마 5kg', 'generalPrice', 17000, 16500, 'admin', ?)", [new Date().toISOString()]);
  }

  type CatalogBody = { data: { products: Array<{ id: string; generalPrice: number; aPrice: number; salePrice: number | null; costPrice?: number }>; priceHistory: Array<{ oldPrice: number; newPrice: number }>; pricesLocked?: boolean } };
  const catalogOf = async (headers: Record<string, string> = {}) => (await (await app.request("/api/catalog", { headers: { host: HOST, ...headers } })).json()) as CatalogBody;

  it("기본은 켜짐(카카오 키가 있을 때) · 끄면 예전과 같고, 켜면 로그인한 셀러·관리자만 가격 · 나머지는 0 · 엑셀·옵션 가격 흐름 막힘", async () => {
    await seedProduct();
    // 2026-12-19 네 번째 요청부터 저장한 설정이 없으면 가격 잠금 켜짐
    let catalog = await catalogOf();
    expect(catalog.data.pricesLocked).toBe(true);
    expect(catalog.data.products[0].generalPrice).toBe(0);

    const token = await adminToken();
    const gateOff = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ prices: false }) });
    expect(gateOff.status).toBe(200);
    resetSellerMembersForTest();
    catalog = await catalogOf();
    expect(catalog.data.pricesLocked).toBeUndefined();
    expect(catalog.data.products[0]).toMatchObject({ generalPrice: 16500, aPrice: 15000, salePrice: 25000 });

    const gateOn = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ prices: true }) });
    expect(gateOn.status).toBe(200);
    resetSellerMembersForTest();

    const anonymous = await app.request("/api/catalog", { headers: { host: HOST } });
    expect(anonymous.headers.get("cache-control")).toBe("private, no-store");
    catalog = (await anonymous.json()) as CatalogBody;
    expect(catalog.data.pricesLocked).toBe(true);
    expect(catalog.data.products[0]).toMatchObject({ generalPrice: 0, aPrice: 0, salePrice: null });
    expect(catalog.data.products[0].costPrice).toBeUndefined();
    expect(catalog.data.priceHistory[0]).toMatchObject({ oldPrice: 0, newPrice: 0 });
    const initial = (await (await app.request("/api/catalog/initial", { headers: { host: HOST } })).json()) as CatalogBody;
    expect(initial.data.pricesLocked).toBe(true);
    expect(initial.data.products.every((product) => product.generalPrice === 0)).toBe(true);
    const history = (await (await app.request("/api/catalog/price-history", { headers: { host: HOST } })).json()) as { data: { priceHistory: Array<{ newPrice: number }>; pricesLocked?: boolean } };
    expect(history.data.pricesLocked).toBe(true);
    expect(history.data.priceHistory[0].newPrice).toBe(0);
    const options = (await (await app.request("/api/catalog/options/p-sweet", { headers: { host: HOST } })).json()) as { data: { trends: Record<string, unknown>; pricesLocked?: boolean } };
    expect(options.data).toMatchObject({ trends: {}, pricesLocked: true });
    expect((await app.request("/api/catalog/options/p-sweet/export", { headers: { host: HOST } })).status).toBe(401);
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    expect((await app.request(`/api/catalog/price-changes/export?days=${today}`, { headers: { host: HOST } })).status).toBe(401);

    // 가입 마무리 전 회원은 아직 잠김 → 동의하면 보임
    const login = await kakaoLogin({ id: 3001, nickname: "가격보기" });
    expect((await catalogOf({ cookie: login.session! })).data.products[0].generalPrice).toBe(0);
    await consent(login.session!, false);
    catalog = await catalogOf({ cookie: login.session! });
    expect(catalog.data.pricesLocked).toBeUndefined();
    expect(catalog.data.products[0]).toMatchObject({ generalPrice: 16500, aPrice: 15000 });
    expect((await app.request("/api/catalog/options/p-sweet/export", { headers: { host: HOST, cookie: login.session! } })).status).toBe(200);

    // 관리자 계정(Bearer)도 보임
    catalog = await catalogOf({ Authorization: `Bearer ${token}` });
    expect(catalog.data.products[0].generalPrice).toBe(16500);
    expect((await me(null, token))).toMatchObject({ staff: "admin", canSeePrices: true, canUseKeyword: true });
  });
});

describe("회원 잠금 기본값 · 카카오 키 · 백과사전 · 입점 신청(2026-12-19 네 번째 요청)", () => {
  const partnerBody = (email: string) => ({
    companyName: "[테스트] 햇살농원",
    businessType: "농가",
    productName: "곶감 반건시",
    requesterName: "김담당",
    contact: "010-1234-5678",
    email,
    agreePrivacy: true,
    hp_extra: ""
  });
  async function applyPartner(cookie?: string) {
    const response = await app.request("/api/catalog/partner", {
      method: "POST",
      headers: { host: HOST, origin: `https://${HOST}`, "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(partnerBody(`apply-${Date.now()}@example.com`))
    });
    const payload = (await response.json()) as { ok?: boolean; data?: { request?: { id: string } }; error?: { code?: string; message?: string } };
    return { status: response.status, payload };
  }

  it("저장한 설정이 없으면 네 잠금 모두 켜짐 · 카카오 키가 있으면 로그인 전엔 모두 잠김 · 가입 마무리한 회원은 모두 열림", async () => {
    const guest = await me(null);
    expect(guest.gate).toEqual({ prices: true, keyword: true, encyclopedia: true, partner: true, picks: true });
    expect(guest).toMatchObject({ kakaoReady: true, canSeePrices: false, canUseKeyword: false, canReadEncyclopedia: false, canApplyPartner: false, canSeePicks: false });
    const login = await kakaoLogin({ id: 4001, nickname: "잠금확인" });
    expect(await me(login.session)).toMatchObject({ canSeePrices: false, canReadEncyclopedia: false, canApplyPartner: false, canSeePicks: false });
    await consent(login.session!, false);
    expect(await me(login.session)).toMatchObject({ canSeePrices: true, canUseKeyword: true, canReadEncyclopedia: true, canApplyPartner: true, canSeePicks: true });
  });

  it("카카오 키가 없어도 아이디 가입이 되므로 네 가지 모두 잠김(2026-12-20) · 회원 표(046)가 없는 DB만 열어 두고 단가표는 예전처럼 캐시", async () => {
    delete process.env.KAKAO_REST_API_KEY;
    resetSellerMembersForTest();
    const guest = await me(null);
    expect(guest).toMatchObject({ signupReady: true, kakaoReady: false, canSeePrices: false, canUseKeyword: false, canReadEncyclopedia: false, canApplyPartner: false });
    const locked = await app.request("/api/catalog", { headers: { host: HOST } });
    expect(locked.headers.get("cache-control") ?? "").toContain("private");
    expect((await applyPartner()).status).toBe(401);

    await executeSql("DROP TABLE seller_sessions");
    await executeSql("DROP TABLE seller_members");
    resetSellerMembersForTest();
    try {
      expect(await me(null)).toMatchObject({ signupReady: false, kakaoReady: false, canSeePrices: true, canUseKeyword: false, canReadEncyclopedia: true, canApplyPartner: true });
      const catalog = await app.request("/api/catalog", { headers: { host: HOST } });
      expect(catalog.headers.get("cache-control") ?? "").not.toContain("private");
      expect(((await catalog.json()) as { data: { pricesLocked?: boolean } }).data.pricesLocked).toBeUndefined();
      expect((await applyPartner()).status).toBe(201);
      const signup = await app.request("/api/seller-auth/signup", { method: "POST", headers: { host: HOST, "Content-Type": "application/json" }, body: JSON.stringify(signupBody()) });
      expect(signup.status).toBe(503);
      const check = (await (await app.request("/api/seller-auth/check-id?u=haetsal01", { headers: { host: HOST } })).json()) as { data: { available: boolean; message: string } };
      expect(check.data).toMatchObject({ available: false, message: expect.stringContaining("준비 중") });
    } finally {
      const migration = readFileSync(join(import.meta.dirname, "../migrations/046_seller_members.sql"), "utf8");
      for (const statement of migration.replace(/--.*$/gm, "").split(";").map((part) => part.trim()).filter(Boolean)) await executeSql(statement);
      resetSellerMembersForTest();
    }
  });

  it("예전에 저장한 설정(v 없음)은 새 기본값으로 · 관리자가 바꾸면 v2로 저장 · 백과사전 잠금 끄기", async () => {
    await executeSql("INSERT INTO content_settings (key, value) VALUES ('seller_gate', ?)", [JSON.stringify({ prices: false, keyword: true })]);
    resetSellerMembersForTest();
    expect((await me(null)).gate).toEqual({ prices: true, keyword: true, encyclopedia: true, partner: true, picks: true });
    const token = await adminToken();
    const saved = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ encyclopedia: false }) });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { data: { gate: Record<string, boolean> } }).data.gate).toEqual({ prices: true, keyword: true, encyclopedia: false, partner: true, picks: true });
    const row = (await executeSql("SELECT value FROM content_settings WHERE key = 'seller_gate'")).rows[0];
    expect(JSON.parse(String(row.value))).toEqual({ prices: true, keyword: true, encyclopedia: false, partner: true, picks: true, v: 2 });
    resetSellerMembersForTest();
    expect(await me(null)).toMatchObject({ canReadEncyclopedia: true, canSeePrices: false, canApplyPartner: false });
    const bad = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ encyclopedia: "yes" }) });
    expect(bad.status).toBe(400);

    // 추천 상품 잠금(2026-12-26 세 번째 요청): '추천 상품' 칸이 없던 v2 설정은 켜짐(회원 전용) · 관리자가 끄고 켬
    await executeSql("UPDATE content_settings SET value = ? WHERE key = 'seller_gate'", [JSON.stringify({ prices: false, keyword: true, encyclopedia: true, partner: true, v: 2 })]);
    resetSellerMembersForTest();
    expect(await me(null)).toMatchObject({ gate: { prices: false, picks: true }, canSeePrices: true, canSeePicks: false });
    const picksOff = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ picks: false }) });
    expect(picksOff.status).toBe(200);
    expect(((await picksOff.json()) as { data: { gate: Record<string, boolean> } }).data.gate).toEqual({ prices: false, keyword: true, encyclopedia: true, partner: true, picks: false });
    expect(await me(null)).toMatchObject({ canSeePicks: true });
    const badPicks = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ picks: "on" }) });
    expect(badPicks.status).toBe(400);
  });

  it("입점 신청: 로그인 전·가입 마무리 전은 401 · 회원이면 접수(신청 내용에 카카오 회원 한 줄) · 잠금을 끄면 누구나", async () => {
    await executeSql("DELETE FROM sourcing_requests");
    const blocked = await applyPartner();
    expect(blocked.status).toBe(401);
    expect(blocked.payload.error).toMatchObject({ code: "SELLER_LOGIN_REQUIRED", message: "입점 신청은 회원가입·로그인한 뒤에 할 수 있어요." });
    expect((await executeSql("SELECT count(*) AS count FROM sourcing_requests")).rows[0].count).toBe(0);
    const login = await kakaoLogin({ id: 4002, nickname: "햇살농원" });
    expect((await applyPartner(login.session!)).status).toBe(401);
    await consent(login.session!, false);
    const accepted = await applyPartner(login.session!);
    expect(accepted.status).toBe(201);
    const details = String((await executeSql("SELECT details FROM sourcing_requests WHERE id = ?", [accepted.payload.data!.request!.id])).rows[0].details);
    expect(details).toMatch(/카카오 회원으로 신청: 햇살농원 \(셀러 회원 [0-9a-f-]{8}\)/);
    expect(details).not.toContain("4002");

    const token = await adminToken();
    await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ partner: false }) });
    resetSellerMembersForTest();
    expect((await applyPartner()).status).toBe(201);
  });
});

describe("아이디·비밀번호 일반 회원가입(2026-12-20 관리자 요청 \"카카오 대신 일반 회원가입\")", () => {
  it("아이디 확인 · 가입하면 바로 로그인(쿠키) · 내 정보 · 네 가지 잠금이 모두 열림 · 비밀번호는 해시만 저장", async () => {
    delete process.env.KAKAO_REST_API_KEY;
    resetSellerMembersForTest();
    expect(await checkId("ab")).toMatchObject({ available: false, message: "아이디는 4~20자로 써 주세요." });
    expect(await checkId("doogofood")).toMatchObject({ available: false });
    expect(await checkId("HaetSal01")).toMatchObject({ available: true, message: "쓸 수 있는 아이디예요." });

    const joined = await signupLocal({ username: "HaetSal01", name: "  김햇살 ", email: "Sun@Example.com", marketing: true });
    expect(joined.status, JSON.stringify(joined.payload)).toBe(200);
    expect(joined.session).toMatch(/^doogo_seller=/);
    const status = await me(joined.session);
    expect(status.member).toMatchObject({ provider: "local", username: "haetsal01", name: "김햇살", email: "sun@example.com", phone: "010-2222-3333", consented: true, marketingAgreed: true, tempPassword: false });
    expect(status).toMatchObject({ signupReady: true, kakaoReady: false, canSeePrices: true, canUseKeyword: true, canReadEncyclopedia: true, canApplyPartner: true });
    expect(await checkId("haetsal01")).toMatchObject({ available: false, message: "이미 쓰는 아이디예요. 다른 아이디로 해 주세요." });

    const row = (await executeSql("SELECT id, provider, providerId, termsAgreedAt, privacyAgreedAt, loginCount FROM seller_members")).rows[0];
    expect(row).toMatchObject({ provider: "local", providerId: "haetsal01", loginCount: 1 });
    expect(row.termsAgreedAt).toBeTruthy();
    expect(row.privacyAgreedAt).toBeTruthy();
    const record = await passwordRecord(String(row.id));
    expect(record?.hash).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(JSON.stringify(record)).not.toContain("sun2026");
    const store = (await executeSql("SELECT group_concat(value) AS text FROM baljuora_sync_store")).rows[0];
    expect(String(store.text ?? "")).not.toContain("sun2026!!");
  });

  it("가입 칸 검사 · 같은 아이디(대소문자 무시)·이메일은 409 · 숨은 칸 · 다른 사이트 요청 403 · 한 곳에서 1시간에 10번까지", async () => {
    expect((await signupLocal({ username: "a!b" })).payload.error).toMatchObject({ code: "INVALID_INPUT", field: "username" });
    expect((await signupLocal({ password: "abcdefgh" })).payload.error).toMatchObject({ field: "password", message: "영문·숫자·특수문자 중 두 가지 이상을 섞어 주세요." });
    expect((await signupLocal({ password: "haetsal01!" })).payload.error).toMatchObject({ field: "password", message: "비밀번호에 아이디를 넣지 말아 주세요." });
    expect((await signupLocal({ name: "" })).payload.error).toMatchObject({ field: "name" });
    expect((await signupLocal({ phone: "02-123-4567" })).payload.error).toMatchObject({ field: "phone" });
    expect((await signupLocal({ email: "sun@" })).payload.error).toMatchObject({ field: "email" });
    expect((await signupLocal({ age14: false })).payload.error).toMatchObject({ field: "consent" });
    expect((await signupLocal({ privacy: false })).status).toBe(400);
    expect((await executeSql("SELECT count(*) AS count FROM seller_members")).rows[0].count).toBe(0);

    expect((await signupLocal()).status).toBe(200);
    expect((await signupLocal({ username: "HAETSAL01", email: "other@example.com" })).payload.error).toMatchObject({ code: "USERNAME_TAKEN", field: "username" });
    expect((await signupLocal({ username: "haetsal02", email: "SUN@example.com" })).payload.error).toMatchObject({ code: "EMAIL_TAKEN", field: "email" });
    const bot = await signupLocal({ username: "botbot01", email: "bot@example.com", website: "http://spam" });
    expect(bot.status).toBe(400);
    const foreign = await postAuth("/signup", signupBody({ username: "outside01", email: "out@example.com" }), { origin: "https://evil.example" });
    expect(foreign.status).toBe(403);
    expect((await executeSql("SELECT count(*) AS count FROM seller_members")).rows[0].count).toBe(1);

    const ip = { "x-forwarded-for": "198.51.100.9" };
    for (let index = 0; index < 10; index += 1) {
      expect((await signupLocal({ username: `burst${index}x`, email: `burst${index}@example.com` }, ip)).status).toBe(200);
    }
    const tooMany = await signupLocal({ username: "burst10x", email: "burst10@example.com" }, ip);
    expect(tooMany.status).toBe(429);
    expect((await signupLocal({ username: "other01", email: "other01@example.com" }, { "x-forwarded-for": "198.51.100.10" })).status).toBe(200);
  });

  it("로그인 · 틀리면 남은 횟수 · 5번 틀리면 10분 막힘(맞는 비밀번호도) · 시간이 지나면 다시 · 이용 막힌 회원 403 · 없는 아이디도 같은 문구", async () => {
    const joined = await signupLocal();
    const memberId = String((await executeSql("SELECT id FROM seller_members")).rows[0].id);
    expect((await loginLocal("nobody99", "sun2026!!")).payload.error).toMatchObject({ code: "INVALID_LOGIN", message: "아이디 또는 비밀번호가 맞지 않아요." });
    expect((await loginLocal("haetsal01", "wrong-1")).payload.error?.message).toBe("아이디 또는 비밀번호가 맞지 않아요.");
    expect((await loginLocal("haetsal01", "wrong-2")).status).toBe(401);
    expect((await loginLocal("haetsal01", "wrong-3")).payload.error?.message).toContain("2번 더 틀리면 10분 동안");
    expect((await loginLocal("haetsal01", "wrong-4")).payload.error?.message).toContain("1번 더 틀리면");
    const locked = await loginLocal("haetsal01", "wrong-5");
    expect(locked.status).toBe(429);
    expect(locked.payload.error).toMatchObject({ code: "LOGIN_LOCKED" });
    expect(locked.payload.error?.message).toContain("5번 틀려 10분 동안 로그인을 막았어요");
    expect((await loginLocal("haetsal01", "sun2026!!")).status).toBe(429);
    expect((await passwordRecord(memberId))?.lockedUntil).toBeTruthy();

    const record = (await passwordRecord(memberId))!;
    await executeSql("UPDATE baljuora_sync_store SET value = ? WHERE key = ?", [JSON.stringify({ ...record, lockedUntil: new Date(Date.now() - 1000).toISOString() }), `seller_password:${memberId}`]);
    const ok = await loginLocal("HaetSal01", "sun2026!!");
    expect(ok.status).toBe(200);
    expect(ok.session).toMatch(/^doogo_seller=/);
    expect(ok.session).not.toBe(joined.session);
    expect((await me(ok.session)).member).toMatchObject({ username: "haetsal01", tempPassword: false });
    expect(await passwordRecord(memberId)).toMatchObject({ failed: 0, lockedUntil: null });
    expect(Number((await executeSql("SELECT loginCount FROM seller_members")).rows[0].loginCount)).toBe(2);

    const token = await adminToken();
    await app.request(`/api/seller-auth/admin/members/${memberId}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ status: "blocked" }) });
    expect((await me(ok.session)).member).toBeNull();
    expect((await loginLocal("haetsal01", "sun2026!!")).payload.error).toMatchObject({ code: "BLOCKED" });
  });

  it("비밀번호 바꾸기(다른 기기 로그인 끝) · 관리자 임시 비밀번호 → 바꾸라는 표시 → 지금 비밀번호 없이 새 비밀번호 → 사라짐 · 탈퇴하면 비밀번호 지우고 아이디 다시 쓸 수 있음", async () => {
    const first = await signupLocal();
    const second = await loginLocal("haetsal01", "sun2026!!");
    const memberId = String((await executeSql("SELECT id FROM seller_members")).rows[0].id);
    const change = (cookie: string, current: string, next: string) => postAuth("/password", { current, next }, { cookie }, "PUT");
    expect((await change(first.session!, "wrong-pass1", "new2026??")).payload.error).toMatchObject({ code: "WRONG_PASSWORD" });
    expect((await change(first.session!, "sun2026!!", "sun2026!!")).payload.error?.message).toBe("지금 비밀번호와 다르게 해 주세요.");
    expect((await change(first.session!, "sun2026!!", "short1")).status).toBe(400);
    expect((await postAuth("/password", { current: "sun2026!!", next: "new2026??" }, {}, "PUT")).status).toBe(401);
    expect((await change(first.session!, "sun2026!!", "new2026??")).status).toBe(200);
    expect((await me(first.session)).member).not.toBeNull();
    expect((await me(second.session)).member).toBeNull();
    expect((await loginLocal("haetsal01", "sun2026!!")).status).toBe(401);
    expect((await loginLocal("haetsal01", "new2026??")).status).toBe(200);

    expect((await app.request(`/api/seller-auth/admin/members/${memberId}/temp-password`, { method: "POST", headers: { host: HOST } })).status).toBe(401);
    const token = await adminToken();
    const auth = { Authorization: `Bearer ${token}`, host: HOST };
    type ListView = { data: { members: Array<{ id: string; username: string | null; provider: string; name: string | null; tempPassword?: boolean }> } };
    const listOf = async () => ((await (await app.request(`/api/seller-auth/admin/members?q=${encodeURIComponent("HAETSAL")}`, { headers: auth })).json()) as ListView).data.members;
    expect((await listOf())[0]?.tempPassword).toBe(false);
    const issued = (await (await app.request(`/api/seller-auth/admin/members/${memberId}/temp-password`, { method: "POST", headers: auth })).json()) as AuthPayload;
    expect(issued.data).toMatchObject({ username: "haetsal01" });
    expect(issued.data?.password).toMatch(/^(?=.*[a-z])(?=.*\d)[a-hjkmnp-z2-9]{10}$/);
    // 메일 설정이 없는 서버: 비밀번호는 바뀌고 메일 결과만 '설정 없음'
    expect(issued.data?.mail).toEqual({ status: "unconfigured", email: "sun@example.com" });
    expect((await me(first.session)).member).toBeNull();
    // 관리자 목록: '임시 비밀번호 · 변경 전'
    expect((await listOf())[0]?.tempPassword).toBe(true);
    const tempPassword = issued.data!.password!;
    const temp = await loginLocal("haetsal01", tempPassword);
    expect(temp.status).toBe(200);
    expect(temp.payload.data).toMatchObject({ temp: true });
    expect((await me(temp.session)).member).toMatchObject({ tempPassword: true });
    // 임시 비밀번호로 들어온 동안: 지금 비밀번호 없이 바꿀 수 있음 · 임시 비밀번호와 같은 새 비밀번호는 막음 · 틀린 지금 비밀번호를 쓰면 막음
    const changeTemp = (cookie: string, next: string) => postAuth("/password", { next }, { cookie }, "PUT");
    const same = await changeTemp(temp.session!, tempPassword);
    expect(same.status).toBe(400);
    expect(same.payload.error?.message).toBe("임시 비밀번호와 다르게 해 주세요.");
    expect((await change(temp.session!, "wrong-pass1", "fresh2026##")).payload.error).toMatchObject({ code: "WRONG_PASSWORD" });
    expect((await changeTemp(temp.session!, "short1")).status).toBe(400);
    const other = await loginLocal("haetsal01", tempPassword);
    expect((await changeTemp(temp.session!, "fresh2026##")).status).toBe(200);
    expect((await me(temp.session)).member).toMatchObject({ tempPassword: false });
    // 바꾼 기기는 그대로 · 다른 곳의 로그인은 끝 · 목록에서도 표시 사라짐
    expect((await me(other.session)).member).toBeNull();
    expect((await loginLocal("haetsal01", tempPassword)).status).toBe(401);
    expect((await listOf())[0]?.tempPassword).toBe(false);
    // 임시 비밀번호가 아니면 지금 비밀번호가 꼭 있어야 함
    expect((await changeTemp(temp.session!, "again2026##")).payload.error).toMatchObject({ code: "WRONG_PASSWORD" });

    const list = await listOf();
    expect(list).toEqual([expect.objectContaining({ username: "haetsal01", provider: "local", name: "김햇살" })]);
    const kakao = await kakaoLogin({ id: 5001, nickname: "카카오회원" });
    await consent(kakao.session!, false);
    const kakaoId = String((await executeSql("SELECT id FROM seller_members WHERE provider = 'kakao'")).rows[0].id);
    expect((await app.request(`/api/seller-auth/admin/members/${kakaoId}/temp-password`, { method: "POST", headers: auth })).status).toBe(400);
    expect((await change(kakao.session!, "x", "fresh2026##")).payload.error).toMatchObject({ code: "NOT_LOCAL" });

    const withdrawn = await app.request("/api/seller-auth/withdraw", { method: "POST", headers: { host: HOST, origin: `https://${HOST}`, cookie: temp.session! } });
    expect(withdrawn.status).toBe(200);
    expect(await passwordRecord(memberId)).toBeNull();
    expect(await checkId("haetsal01")).toMatchObject({ available: true });
    expect((await loginLocal("haetsal01", "fresh2026##")).status).toBe(401);
    const again = await signupLocal();
    expect(again.status).toBe(200);
    expect((await me(again.session)).member?.id).not.toBe(memberId);
  });
});
