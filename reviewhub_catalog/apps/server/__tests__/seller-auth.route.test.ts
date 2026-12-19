// 위탁셀러 카카오 1초 회원가입·로그인 · 가격 잠금 · 관리자 셀러 회원(2026-12-19, migration 046).
// 실제 카카오 대신 가짜 응답(kauth 토큰 · kapi 사용자 정보 · 채널 관계)을 씁니다. 키 값은 테스트용 가짜입니다.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../_core/create-app";
import { executeSql } from "../_core/db";
import { applyMigrations, resetDatabase, signUpAndGetToken } from "../_test/helpers";
import { koreanPhone, safeReturnPath } from "@repo/shared/keyword-analysis";
import { parseKakaoProfile } from "../services/kakao-login";
import { resetSellerMembersForTest } from "../services/seller-members";

const ENV_NAMES = ["KAKAO_REST_API_KEY", "KAKAO_CLIENT_SECRET", "KAKAO_REDIRECT_URI", "KAKAO_CHANNEL_ID", "KAKAO_ADMIN_KEY"] as const;
let savedEnv: Record<string, string | undefined> = {};
const HOST = "doogofood.test";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["seller_sessions", "seller_members", "keyword_search_logs", "keyword_analyses", "product_options", "products"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM content_settings WHERE key = 'seller_gate'");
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

function fakeKakao(user: KakaoUser, options: { tokenStatus?: number; relation?: string } = {}) {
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
      return json({ user_id: user.id, channels: [{ channel_public_id: "_doogo", relation: options.relation ?? "ADDED" }] });
    }
    if (url.startsWith("https://kapi.kakao.com/v1/user/unlink")) return json({ id: user.id });
    return json({ message: "not found" }, 404);
  }));
}

const cookieOf = (response: Response, name: string) => {
  const line = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
  return line ? line.split(";")[0] : null;
};

async function kakaoLogin(user: KakaoUser, returnPath = "/keyword?q=고구마", options: { relation?: string } = {}) {
  fakeKakao(user, options);
  const start = await app.request(`/api/seller-auth/kakao/start?return=${encodeURIComponent(returnPath)}`, { headers: { host: HOST, "x-forwarded-proto": "https" } });
  expect(start.status).toBe(302);
  const authorize = new URL(start.headers.get("location") ?? "");
  const oauthCookie = cookieOf(start, "doogo_seller_oauth");
  const state = authorize.searchParams.get("state") ?? "";
  const callback = await app.request(`/api/seller-auth/kakao/callback?code=code-${user.id}&state=${encodeURIComponent(state)}`, {
    headers: { host: HOST, "x-forwarded-proto": "https", cookie: oauthCookie ?? "" }
  });
  return { start, authorize, callback, session: cookieOf(callback, "doogo_seller") };
}

async function me(cookie: string | null, token?: string) {
  const response = await app.request("/api/seller-auth/me", { headers: { host: HOST, ...(cookie ? { cookie } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  return ((await response.json()) as { data: { member: { consented: boolean; marketingAgreed: boolean; nickname: string | null; channelRelation: string | null } | null; gate: Record<string, boolean>; canSeePrices: boolean; canUseKeyword: boolean; canReadEncyclopedia: boolean; canApplyPartner: boolean; kakaoReady: boolean; staff: string | null; channelUrl: string | null } }).data;
}

async function consent(cookie: string, marketing = true) {
  return app.request("/api/seller-auth/consent", { method: "POST", headers: { host: HOST, cookie, "Content-Type": "application/json" }, body: JSON.stringify({ terms: true, privacy: true, marketing }) });
}

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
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
    expect(sheet.getRow(2).getCell(1).value).toBe("마케팅동의");
    expect(sheet.getRow(2).getCell(3).value).toBe("010-5555-6666");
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
    expect(guest.gate).toEqual({ prices: true, keyword: true, encyclopedia: true, partner: true });
    expect(guest).toMatchObject({ kakaoReady: true, canSeePrices: false, canUseKeyword: false, canReadEncyclopedia: false, canApplyPartner: false });
    const login = await kakaoLogin({ id: 4001, nickname: "잠금확인" });
    expect(await me(login.session)).toMatchObject({ canSeePrices: false, canReadEncyclopedia: false, canApplyPartner: false });
    await consent(login.session!, false);
    expect(await me(login.session)).toMatchObject({ canSeePrices: true, canUseKeyword: true, canReadEncyclopedia: true, canApplyPartner: true });
  });

  it("카카오 키가 없으면 가격·백과사전·입점 신청은 열어 둠(키워드 분석만 잠김) · 단가표는 예전처럼 캐시", async () => {
    delete process.env.KAKAO_REST_API_KEY;
    resetSellerMembersForTest();
    const guest = await me(null);
    expect(guest).toMatchObject({ kakaoReady: false, canSeePrices: true, canUseKeyword: false, canReadEncyclopedia: true, canApplyPartner: true });
    const catalog = await app.request("/api/catalog", { headers: { host: HOST } });
    expect(catalog.headers.get("cache-control") ?? "").not.toContain("private");
    expect(((await catalog.json()) as { data: { pricesLocked?: boolean } }).data.pricesLocked).toBeUndefined();
    expect((await applyPartner()).status).toBe(201);
  });

  it("예전에 저장한 설정(v 없음)은 새 기본값으로 · 관리자가 바꾸면 v2로 저장 · 백과사전 잠금 끄기", async () => {
    await executeSql("INSERT INTO content_settings (key, value) VALUES ('seller_gate', ?)", [JSON.stringify({ prices: false, keyword: true })]);
    resetSellerMembersForTest();
    expect((await me(null)).gate).toEqual({ prices: true, keyword: true, encyclopedia: true, partner: true });
    const token = await adminToken();
    const saved = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ encyclopedia: false }) });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { data: { gate: Record<string, boolean> } }).data.gate).toEqual({ prices: true, keyword: true, encyclopedia: false, partner: true });
    const row = (await executeSql("SELECT value FROM content_settings WHERE key = 'seller_gate'")).rows[0];
    expect(JSON.parse(String(row.value))).toEqual({ prices: true, keyword: true, encyclopedia: false, partner: true, v: 2 });
    resetSellerMembersForTest();
    expect(await me(null)).toMatchObject({ canReadEncyclopedia: true, canSeePrices: false, canApplyPartner: false });
    const bad = await app.request("/api/seller-auth/admin/settings", { method: "PUT", headers: { Authorization: `Bearer ${token}`, host: HOST, "Content-Type": "application/json" }, body: JSON.stringify({ encyclopedia: "yes" }) });
    expect(bad.status).toBe(400);
  });

  it("입점 신청: 로그인 전·가입 마무리 전은 401 · 회원이면 접수(신청 내용에 카카오 회원 한 줄) · 잠금을 끄면 누구나", async () => {
    await executeSql("DELETE FROM sourcing_requests");
    const blocked = await applyPartner();
    expect(blocked.status).toBe(401);
    expect(blocked.payload.error).toMatchObject({ code: "SELLER_LOGIN_REQUIRED", message: "입점 신청은 카카오로 1초 회원가입·로그인한 뒤에 할 수 있어요." });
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
