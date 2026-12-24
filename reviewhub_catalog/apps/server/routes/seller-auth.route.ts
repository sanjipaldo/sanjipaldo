// 위탁셀러 회원가입·로그인 API(/api/seller-auth). 2026-12-19 카카오 1초 회원가입 → 2026-12-20 아이디·비밀번호 일반 회원가입이 기본.
//   GET  /check-id?u=아이디               아이디를 쓸 수 있는지(모양 · 이미 있는지)
//   POST /signup {username, password, name, email, phone, age14, terms, privacy, marketing}  일반 회원가입 → 바로 로그인(쿠키)
//   POST /login {username, password}     아이디 로그인(5번 잇달아 틀리면 10분 동안 그 아이디 막음)
//   PUT  /password {current, next}       내 정보 > 비밀번호 바꾸기(다른 기기 로그인은 끝냄)
//   POST /password-reset/request {email, username?}  비밀번호 찾기(2026-12-24) — 맞는 아이디 회원(이용 중)이 있으면 가입한 이메일로 재설정 링크
//                                        (답은 늘 같음 · 접속 주소마다 1시간 5번 · 회원마다 1시간 3통 · 숨은 칸 website)
//   POST /password-reset/check {token}   재설정 링크 화면(/account/reset#t=…)이 열릴 때 — 쓸 수 있는 링크인지 · 아이디
//   POST /password-reset {token, password}  새 비밀번호로 바꾸기(30분 · 한 번만) → 잠금 풀림 · 다른 로그인 끝 · 이 기기 로그인(쿠키)
//   GET  /kakao/start?return=/keyword    카카오 간편 가입·로그인 화면으로(키가 있을 때만, 로그인 뒤 돌아올 경로는 이 사이트 안만)
//   GET  /kakao/callback                 카카오가 돌려보내는 곳 → 회원 찾기·만들기(두고푸드 채널 친구 관계도) → 쿠키 → 돌아갈 경로#seller-login=결과
//   POST /kakao/channel-webhook          카카오톡 채널 웹훅(2026-12-20) — 회원이 두고푸드 채널을 추가·차단하면 카카오가 보냄(대표 어드민 키로 확인)
//   GET·POST /kakao/unlink-webhook       연결 해제 웹훅(2026-12-21) — 회원이 카카오에서 두고푸드 연결을 끊거나 카카오계정을 탈퇴하면 카카오가 보냄
//                                        (대표 어드민 키로 확인 · 카카오에 다시 물어 정말 끊긴 회원만 탈퇴 처리 · 늘 200)
//   GET  /me                             로그인 상태·잠금 설정·카카오 준비 여부(화면 위 줄·가격·키워드 분석이 씀)
//   POST /consent {terms, privacy, marketing}  처음 가입 마무리(필수 2개 + 선택 마케팅)
//   PUT  /marketing {agreed}             마케팅 수신 켜고 끄기(내 정보)
//   POST /logout · POST /withdraw        로그아웃 · 회원 탈퇴
//   관리자: GET /admin/members?filter&provider(all|kakao|local)&q&page&size · PUT /admin/members/:id {status, memo} · POST /admin/members/:id/temp-password(임시 비밀번호, 한 번만 보임)
//          · POST /admin/members/:id/reset-mail(비밀번호 초기화 → 가입한 이메일로 재설정 링크, 2026-12-24)
//          · GET /admin/export(마케팅 동의 회원 엑셀) · PUT /admin/settings {prices, keyword, encyclopedia, partner}
//          · POST /admin/channel-refresh(카카오 회원의 채널 친구 관계를 어드민 키로 다시 확인, 2026-12-20)
// 관리자 로그인(Better Auth, _core)은 그대로 두고 셀러는 이 경로의 쿠키(doogo_seller, HttpOnly · SameSite=Lax)로만 로그인합니다.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { SELLER_PROVIDER_FILTERS, safeReturnPath, type SellerProviderFilter, type SellerStatusView } from "@repo/shared/keyword-analysis";
import { cleanSellerUsername, sellerUsernameProblem } from "@repo/shared/seller-account";
import { adminRoute } from "../_core/route-helpers";
import { bumpCatalogRevision } from "../services/catalog-version";
import { env } from "../_core/env";
import {
  KakaoLoginError,
  exchangeKakaoCode,
  fetchKakaoChannelRelation,
  fetchKakaoProfile,
  kakaoAuthorizeUrl,
  kakaoChannelPublicId,
  kakaoChannelUrl,
  kakaoChannelWebhookUrl,
  kakaoConfig,
  kakaoRedirectUri,
  kakaoUnlinkWebhookUrl,
  kakaoUserLinkState,
  kakaoWebhookAuthorized,
  missingKakaoEnv,
  parseKakaoChannelWebhook,
  parseKakaoUnlinkWebhook,
  unlinkKakaoUser,
  webhookRequestKind
} from "../services/kakao-login";
import {
  SELLER_COOKIE,
  SELLER_LIST_FILTERS,
  SELLER_SESSION_DAYS,
  changeLocalPassword,
  createSellerSession,
  deleteSellerSession,
  issueTempPassword,
  listSellerMembers,
  localPasswordIsTemp,
  loginLocalMember,
  memberConsented,
  readSellerGate,
  saveSellerConsent,
  saveSellerGate,
  saveSellerMarketing,
  sellerAccess,
  sellerMarketingWorkbook,
  sellerMeView,
  sellerTablesReady,
  sellerTokenOf,
  sellerUsernameTaken,
  sessionIdOf,
  applyKakaoChannelEvent,
  handleKakaoUnlink,
  readChannelWebhookStatus,
  readUnlinkWebhookStatus,
  recordChannelWebhook,
  recordUnlinkWebhook,
  refreshKakaoChannelRelations,
  signupLocalMember,
  updateSellerMember,
  upsertKakaoMember,
  withdrawSellerMember,
  type SellerAuthFailure,
  type SellerListFilter
} from "../services/seller-members";
import { takeSignupSlot } from "../services/seller-passwords";
import { SELLER_RESET_SENT_MESSAGE, checkSellerPasswordReset, completeSellerPasswordReset, requestSellerPasswordReset, sendAdminResetMail } from "../services/seller-password-reset";
import { recordSellerGeo, requestGeo } from "../services/seller-geo";

export const sellerAuthRouter = new Hono();

const OAUTH_COOKIE = "doogo_seller_oauth";
const OAUTH_COOKIE_PATH = "/api/seller-auth";
const STATE_MAX_AGE_MS = 10 * 60 * 1000;

// 접속한 주소(https://doogofood.site) — Vercel이 넘겨 주는 x-forwarded-host·proto를 먼저 봅니다.
function requestOrigin(c: Context) {
  const url = new URL(c.req.url);
  const host = c.req.header("x-forwarded-host")?.split(",")[0].trim() || c.req.header("host") || url.host;
  const proto = c.req.header("x-forwarded-proto")?.split(",")[0].trim() || url.protocol.replace(":", "");
  return `${proto === "http" ? "http" : "https"}://${host}`;
}

const secureCookie = (c: Context) => requestOrigin(c).startsWith("https://");

function stateSecret() {
  return process.env.SELLER_AUTH_SECRET?.trim() || env.BETTER_AUTH_SECRET;
}

function signState(payload: { n: string; r: string; t: number }) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", stateSecret()).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function readState(state: string | undefined) {
  if (!state || state.length > 1000) return null;
  const [body, signature] = state.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", stateSecret()).update(body).digest("base64url");
  if (!safeEqual(signature, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { n?: unknown; r?: unknown; t?: unknown };
    if (typeof payload.n !== "string" || typeof payload.t !== "number") return null;
    if (Date.now() - payload.t > STATE_MAX_AGE_MS || payload.t > Date.now() + 60_000) return null;
    return { n: payload.n, r: safeReturnPath(payload.r) };
  } catch {
    return null;
  }
}

function safeEqual(first: string, second: string) {
  const a = Buffer.from(first);
  const b = Buffer.from(second);
  return a.length === b.length && timingSafeEqual(a, b);
}

// 돌아갈 경로 뒤에 결과(#seller-login=…)를 붙입니다(경로에 #가 있으면 지우고).
function backTo(c: Context, path: string, result: string) {
  return c.redirect(`${requestOrigin(c)}${path.split("#")[0]}#seller-login=${result}`, 302);
}

// 다른 사이트에서 보낸 쓰기 요청 막기(쿠키가 SameSite=Lax라 대부분 막히지만 한 번 더)
function sameOrigin(c: Context) {
  const origin = c.req.header("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    const own = [c.req.header("x-forwarded-host")?.split(",")[0].trim(), c.req.header("host"), new URL(c.req.url).host].filter(Boolean);
    return own.includes(host);
  } catch {
    return false;
  }
}

function setSessionCookie(c: Context, token: string) {
  setCookie(c, SELLER_COOKIE, token, { httpOnly: true, secure: secureCookie(c), sameSite: "Lax", path: "/", maxAge: SELLER_SESSION_DAYS * 24 * 60 * 60 });
}

function clearSessionCookie(c: Context) {
  deleteCookie(c, SELLER_COOKIE, { path: "/", secure: secureCookie(c) });
}

// 접속한 곳(가입이 너무 많이 들어오는 곳 막기에만 — 해시 앞자리만 저장)
function clientIp(c: Context) {
  return c.req.header("x-forwarded-for")?.split(",")[0].trim() || c.req.header("x-real-ip")?.trim() || null;
}

// 실패 응답(어느 칸인지 field를 함께 — 가입 창이 그 칸 아래에 글을 보여 줌)
function authFailure(c: Context, failure: SellerAuthFailure) {
  return c.json({ ok: false as const, error: { code: failure.code, message: failure.message, ...(failure.field ? { field: failure.field } : {}) } }, failure.status);
}

const UNREADY_MESSAGE = "회원가입 준비 중이에요. 잠시 뒤 다시 시도해 주세요.";

sellerAuthRouter.get("/check-id", async (c) => {
  c.header("Cache-Control", "no-store");
  const username = cleanSellerUsername(c.req.query("u"));
  const problem = sellerUsernameProblem(username);
  if (problem) return c.json(apiSuccess({ username, available: false, message: problem }));
  if (!(await sellerTablesReady())) return c.json(apiSuccess({ username, available: false, message: UNREADY_MESSAGE }));
  const taken = await sellerUsernameTaken(username);
  return c.json(apiSuccess({ username, available: !taken, message: taken ? "이미 쓰는 아이디예요. 다른 아이디로 해 주세요." : "쓸 수 있는 아이디예요." }));
});

const SignupSchema = z.object({
  username: z.string().max(60),
  password: z.string().max(200),
  name: z.string().max(80),
  email: z.string().max(200),
  phone: z.string().max(30),
  age14: z.boolean(),
  terms: z.boolean(),
  privacy: z.boolean(),
  marketing: z.boolean().optional().default(false),
  // 사람에게는 보이지 않는 칸(자동 가입 프로그램이 채우면 막음)
  website: z.string().max(200).optional()
});

sellerAuthRouter.post("/signup", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", UNREADY_MESSAGE), 503);
  const parsed = SignupSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "가입 칸을 다시 확인해 주세요."), 400);
  if (parsed.data.website?.trim()) {
    console.warn("[seller-auth] signup blocked (hidden field)");
    return c.json(apiFailure("INVALID_INPUT", "가입하지 못했어요. 잠시 뒤 다시 시도해 주세요."), 400);
  }
  if (!(await takeSignupSlot(clientIp(c)))) return c.json(apiFailure("TOO_MANY_REQUESTS", "같은 곳에서 가입이 너무 많아요. 1시간쯤 뒤에 다시 시도해 주세요."), 429);
  const result = await signupLocalMember(parsed.data);
  if (!result.ok) return authFailure(c, result);
  // 가입한 곳(접속 IP·추정 지역, 2026-12-21) — 관리자 '셀러 회원' 가입 지역 칸
  await recordSellerGeo(result.member.id, requestGeo((name) => c.req.header(name)), "signup");
  await deleteSellerSession(sellerTokenOf(c)).catch(() => undefined);
  const session = await createSellerSession(result.member.id);
  setSessionCookie(c, session.token);
  return c.json(apiSuccess({ member: sellerMeView(result.member) }));
});

sellerAuthRouter.post("/login", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", UNREADY_MESSAGE), 503);
  const parsed = z.object({ username: z.string().max(60), password: z.string().max(200) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !parsed.data.username.trim() || !parsed.data.password) return c.json(apiFailure("INVALID_INPUT", "아이디와 비밀번호를 써 주세요."), 400);
  const result = await loginLocalMember(parsed.data.username, parsed.data.password);
  if (!result.ok) return authFailure(c, result);
  await recordSellerGeo(result.member.id, requestGeo((name) => c.req.header(name)), "login");
  // 이미 다른 회원으로 로그인해 있던 쿠키는 끝내고 새로(로그인할 때마다 새 쿠키 값)
  await deleteSellerSession(sellerTokenOf(c)).catch(() => undefined);
  const session = await createSellerSession(result.member.id);
  setSessionCookie(c, session.token);
  return c.json(apiSuccess({ member: sellerMeView(result.member, { tempPassword: result.temp }), temp: result.temp }));
});

sellerAuthRouter.put("/password", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  const access = await sellerAccess(c);
  if (!access.member) return c.json(apiFailure("UNAUTHORIZED", "로그인이 필요해요."), 401);
  const parsed = z.object({ current: z.string().max(200), next: z.string().max(200) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "지금 비밀번호와 새 비밀번호를 써 주세요."), 400);
  const token = sellerTokenOf(c);
  const result = await changeLocalPassword(access.member, parsed.data.current, parsed.data.next, token ? sessionIdOf(token) : null);
  if (!result.ok) return authFailure(c, result);
  return c.json(apiSuccess({ ok: true }));
});

// 비밀번호 찾기(2026-12-24) — 재설정 링크 토큰은 주소의 # 뒤(서버 기록에 남지 않음)에서 화면이 읽어 POST 본문으로만 보냅니다.
sellerAuthRouter.post("/password-reset/request", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", UNREADY_MESSAGE), 503);
  const parsed = z.object({ email: z.string().max(300), username: z.string().max(60).optional(), website: z.string().max(200).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "가입한 이메일을 다시 확인해 주세요."), 400);
  if (parsed.data.website?.trim()) {
    console.warn("[seller-auth] password reset blocked (hidden field)");
    return c.json(apiSuccess({ message: SELLER_RESET_SENT_MESSAGE }));
  }
  const result = await requestSellerPasswordReset(parsed.data, clientIp(c));
  if (!result.ok) return authFailure(c, result);
  return c.json(apiSuccess({ message: result.message }));
});

sellerAuthRouter.post("/password-reset/check", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", UNREADY_MESSAGE), 503);
  const parsed = z.object({ token: z.string().max(1000) }).safeParse(await c.req.json().catch(() => null));
  const result = await checkSellerPasswordReset(parsed.success ? parsed.data.token : "");
  if (!result.ok) return authFailure(c, result);
  return c.json(apiSuccess({ username: result.username, expiresAt: result.expiresAt }));
});

sellerAuthRouter.post("/password-reset", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", UNREADY_MESSAGE), 503);
  const parsed = z.object({ token: z.string().max(1000), password: z.string().max(200) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "새 비밀번호를 써 주세요."), 400);
  const result = await completeSellerPasswordReset(parsed.data.token, parsed.data.password);
  if (!result.ok) return authFailure(c, result);
  await recordSellerGeo(result.member.id, requestGeo((name) => c.req.header(name)), "login");
  // 다른 회원으로 로그인해 있던 쿠키도 끝내고, 이 기기는 새 비밀번호로 바로 로그인
  await deleteSellerSession(sellerTokenOf(c)).catch(() => undefined);
  const session = await createSellerSession(result.member.id);
  setSessionCookie(c, session.token);
  return c.json(apiSuccess({ member: sellerMeView(result.member) }));
});

sellerAuthRouter.get("/kakao/start", async (c) => {
  const returnPath = safeReturnPath(c.req.query("return"));
  const config = kakaoConfig();
  if (!config.ready || !(await sellerTablesReady())) return backTo(c, returnPath, "unready");
  const nonce = randomBytes(16).toString("base64url");
  const state = signState({ n: nonce, r: returnPath, t: Date.now() });
  setCookie(c, OAUTH_COOKIE, nonce, { httpOnly: true, secure: secureCookie(c), sameSite: "Lax", path: OAUTH_COOKIE_PATH, maxAge: STATE_MAX_AGE_MS / 1000 });
  c.header("Cache-Control", "no-store");
  return c.redirect(kakaoAuthorizeUrl(config, kakaoRedirectUri(config, requestOrigin(c)), state, c.req.query("switch") === "1" ? { prompt: "login" } : {}), 302);
});

sellerAuthRouter.get("/kakao/callback", async (c) => {
  c.header("Cache-Control", "no-store");
  const nonce = getCookie(c, OAUTH_COOKIE);
  deleteCookie(c, OAUTH_COOKIE, { path: OAUTH_COOKIE_PATH, secure: secureCookie(c) });
  const state = readState(c.req.query("state"));
  const returnPath = state?.r ?? "/keyword";
  if (!state || !nonce || !safeEqual(nonce, state.n)) return backTo(c, returnPath, "expired");
  const error = c.req.query("error");
  if (error) return backTo(c, returnPath, error === "access_denied" ? "cancel" : "error");
  const code = c.req.query("code");
  if (!code || code.length > 1000) return backTo(c, returnPath, "error");
  const config = kakaoConfig();
  if (!config.ready || !(await sellerTablesReady())) return backTo(c, returnPath, "unready");
  try {
    const accessToken = await exchangeKakaoCode(config, code, kakaoRedirectUri(config, requestOrigin(c)));
    const profile = await fetchKakaoProfile(accessToken);
    const channel = await fetchKakaoChannelRelation(config, accessToken);
    const result = await upsertKakaoMember(profile, channel);
    if ("blocked" in result) return backTo(c, returnPath, "blocked");
    await recordSellerGeo(result.member.id, requestGeo((name) => c.req.header(name)), result.created ? "signup" : "login");
    const session = await createSellerSession(result.member.id);
    setSessionCookie(c, session.token);
    return backTo(c, returnPath, memberConsented(result.member) ? "ok" : "welcome");
  } catch (failure) {
    const code = failure instanceof KakaoLoginError ? failure.code : failure instanceof Error ? failure.name : "UNKNOWN";
    console.warn(`[seller-auth] kakao login failed ${JSON.stringify({ code })}`);
    return backTo(c, returnPath, "error");
  }
});

// 카카오톡 채널 웹훅(2026-12-20 관리자 요청 "1초 회원가입을 하는 순간 두고푸드 카카오 채널 친구가 자동으로" — 친구 수를 늘 맞게).
// 카카오 디벨로퍼스 [앱] > [웹훅] > [카카오톡 채널 웹훅]에 이 주소를 넣으면, 회원이 두고푸드 채널을 추가하거나 차단할 때 카카오가 보냅니다.
// - 카카오는 3초 안에 2xx를 받아야 하고, 오류가 잦으면 웹훅을 멈춥니다 → 모양이 맞으면 회원을 못 찾아도 200, 우리 쪽 저장 실패도 기록만 하고 200.
// - Authorization 'KakaoAK {대표 어드민 키}'가 KAKAO_ADMIN_KEY와 다르면 401(아무 것도 바꾸지 않음).
// - 회원 번호·키 값은 서버 기록에 남기지 않습니다.
const WEBHOOK_MAX_BYTES = 8_000;

sellerAuthRouter.post("/kakao/channel-webhook", async (c) => {
  c.header("Cache-Control", "no-store");
  const config = kakaoConfig();
  if (!kakaoWebhookAuthorized(config, c.req.header("authorization"))) {
    // 요청 모양(방법·본문 종류·인증 방식)만 남김 — 계정 상태 변경 웹훅(SET)이 잘못 들어오면 hint로 바로 보임
    console.warn(`[seller-auth] channel webhook rejected ${JSON.stringify({ reason: config.adminKey ? "auth" : "no-admin-key", ...webhookRequestKind(c.req.method, c.req.header("content-type"), c.req.header("authorization")) })}`);
    return c.json(apiFailure("UNAUTHORIZED", "카카오 웹훅 확인 키가 맞지 않아요."), 401);
  }
  const text = await c.req.text().catch(() => "");
  if (text.length > WEBHOOK_MAX_BYTES) return c.json(apiFailure("INVALID_INPUT", "웹훅 본문이 너무 커요."), 413);
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  const event = parseKakaoChannelWebhook(body);
  if (!event) return c.json(apiFailure("INVALID_INPUT", "카카오톡 채널 웹훅 모양이 아니에요."), 400);
  const channelId = kakaoChannelPublicId(config);
  const ours = !channelId || event.channelPublicId === channelId;
  let matched = false;
  try {
    if (ours && event.kakaoId && (await sellerTablesReady())) matched = await applyKakaoChannelEvent({ kakaoId: event.kakaoId, relation: event.relation, at: event.at });
    if (ours) await recordChannelWebhook({ event: event.event, matched });
  } catch (failure) {
    console.warn(`[seller-auth] channel webhook save failed ${JSON.stringify({ error: failure instanceof Error ? failure.name : "UNKNOWN" })}`);
  }
  console.info(`[seller-auth] channel webhook ${JSON.stringify({ event: event.event, idType: event.idType, ours, matched })}`);
  return c.json(apiSuccess({ received: true, matched }));
});

// 연결 해제 웹훅(2026-12-21 관리자 요청 "카카오 1초 회원가입은 최대한 여기서 마무리") — 카카오 디벨로퍼스 [앱] > [웹훅] > [연결 해제 웹훅]에
// 이 주소를 넣으면, 회원이 카카오계정 › 연결된 서비스 관리에서 두고푸드 연결을 끊거나 카카오계정을 탈퇴할 때 카카오가 알려 줍니다.
// - 카카오 문서: GET(쿼리) 또는 POST(폼) · Authorization 'KakaoAK {대표 어드민 키}' · app_id·user_id·referrer_type · 3초 안에 200,
//   회원이 없거나 오류가 나도 200(안 그러면 카카오가 웹훅을 '일시 중지'로 바꿈) → 키가 다를 때만 401.
// - [도구] > [웹훅 테스트]는 실제로 끊지 않으므로, 카카오에 정말 끊겼는지 다시 물어(2초까지) 끊긴 회원만 두고푸드에서도 탈퇴 처리합니다.
// - 회원 번호·키 값은 서버 기록에 남기지 않습니다.
async function unlinkWebhookParams(c: Context): Promise<Record<string, unknown>> {
  if (c.req.method === "GET") return c.req.query();
  const text = (await c.req.text().catch(() => "")).slice(0, WEBHOOK_MAX_BYTES);
  const params: Record<string, unknown> = { ...c.req.query() };
  if (!text) return params;
  if ((c.req.header("content-type") ?? "").includes("json")) {
    try {
      const body = JSON.parse(text) as unknown;
      return body && typeof body === "object" ? { ...params, ...(body as Record<string, unknown>) } : params;
    } catch {
      return params;
    }
  }
  for (const [name, value] of new URLSearchParams(text)) params[name] = value;
  return params;
}

sellerAuthRouter.on(["GET", "POST"], "/kakao/unlink-webhook", async (c) => {
  c.header("Cache-Control", "no-store");
  const config = kakaoConfig();
  if (!kakaoWebhookAuthorized(config, c.req.header("authorization"))) {
    console.warn(`[seller-auth] unlink webhook rejected ${JSON.stringify({ reason: config.adminKey ? "auth" : "no-admin-key", ...webhookRequestKind(c.req.method, c.req.header("content-type"), c.req.header("authorization")) })}`);
    return c.json(apiFailure("UNAUTHORIZED", "카카오 웹훅 확인 키가 맞지 않아요."), 401);
  }
  const event = parseKakaoUnlinkWebhook(await unlinkWebhookParams(c));
  if (!event) {
    console.warn(`[seller-auth] unlink webhook ignored ${JSON.stringify({ reason: "shape", method: c.req.method })}`);
    return c.json(apiSuccess({ received: true, result: "ignored" }));
  }
  let result: Awaited<ReturnType<typeof handleKakaoUnlink>> | "skipped" = "skipped";
  try {
    if (await sellerTablesReady()) {
      result = await handleKakaoUnlink({ kakaoId: event.kakaoId }, (kakaoId) => kakaoUserLinkState(config, kakaoId));
      await recordUnlinkWebhook(result);
    }
  } catch (failure) {
    console.warn(`[seller-auth] unlink webhook save failed ${JSON.stringify({ error: failure instanceof Error ? failure.name : "UNKNOWN" })}`);
  }
  console.info(`[seller-auth] unlink webhook ${JSON.stringify({ referrer: event.referrer, result })}`);
  return c.json(apiSuccess({ received: true, result }));
});

sellerAuthRouter.get("/me", async (c) => {
  c.header("Cache-Control", "no-store");
  const access = await sellerAccess(c);
  const config = kakaoConfig();
  const tempPassword = access.member ? await localPasswordIsTemp(access.member).catch(() => false) : false;
  const view: SellerStatusView = {
    signupReady: access.signupReady,
    kakaoReady: access.kakaoReady,
    gate: access.gate,
    member: access.member ? sellerMeView(access.member, { tempPassword }) : null,
    staff: access.staff,
    channelUrl: kakaoChannelUrl(config),
    canSeePrices: access.canSeePrices,
    canUseKeyword: access.canUseKeyword,
    canReadEncyclopedia: access.canReadEncyclopedia,
    canApplyPartner: access.canApplyPartner
  };
  return c.json(apiSuccess(view));
});

const ConsentSchema = z.object({ terms: z.literal(true), privacy: z.literal(true), marketing: z.boolean() });

sellerAuthRouter.post("/consent", async (c) => {
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  const access = await sellerAccess(c);
  if (!access.member) return c.json(apiFailure("UNAUTHORIZED", "카카오로 다시 로그인해 주세요."), 401);
  const parsed = ConsentSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "[필수] 이용약관과 개인정보 수집·이용에 동의해 주세요."), 400);
  const member = await saveSellerConsent(access.member.id, parsed.data);
  if (!member) return c.json(apiFailure("NOT_FOUND", "회원 정보를 찾지 못했어요. 다시 로그인해 주세요."), 404);
  return c.json(apiSuccess({ member: sellerMeView(member) }));
});

sellerAuthRouter.put("/marketing", async (c) => {
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  const access = await sellerAccess(c);
  if (!access.member) return c.json(apiFailure("UNAUTHORIZED", "로그인이 필요해요."), 401);
  const parsed = z.object({ agreed: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "켜기·끄기 값을 확인해 주세요."), 400);
  const member = await saveSellerMarketing(access.member.id, parsed.data.agreed);
  if (!member) return c.json(apiFailure("NOT_FOUND", "회원 정보를 찾지 못했어요."), 404);
  return c.json(apiSuccess({ member: sellerMeView(member) }));
});

sellerAuthRouter.post("/logout", async (c) => {
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  await deleteSellerSession(sellerTokenOf(c));
  clearSessionCookie(c);
  return c.json(apiSuccess({ ok: true }));
});

sellerAuthRouter.post("/withdraw", async (c) => {
  if (!sameOrigin(c)) return c.json(apiFailure("FORBIDDEN", "이 사이트에서만 할 수 있어요."), 403);
  const access = await sellerAccess(c);
  if (!access.member) return c.json(apiFailure("UNAUTHORIZED", "로그인이 필요해요."), 401);
  const result = await withdrawSellerMember(access.member.id);
  clearSessionCookie(c);
  if (result?.kakaoId) await unlinkKakaoUser(kakaoConfig(), result.kakaoId);
  return c.json(apiSuccess({ ok: true }));
});

// 관리자 > 셀러 회원

async function kakaoAdminStatus(c: Context) {
  const config = kakaoConfig();
  const channelId = kakaoChannelPublicId(config);
  const tablesReady = await sellerTablesReady();
  const webhook = tablesReady ? await readChannelWebhookStatus().catch(() => null) : null;
  const unlinkWebhook = tablesReady ? await readUnlinkWebhookStatus().catch(() => null) : null;
  return {
    ready: config.ready,
    missing: missingKakaoEnv(),
    redirectUri: kakaoRedirectUri(config, requestOrigin(c)),
    channel: Boolean(channelId),
    channelId: channelId || null,
    adminKey: Boolean(config.adminKey),
    webhookUrl: kakaoChannelWebhookUrl(requestOrigin(c)),
    webhook,
    unlinkWebhookUrl: kakaoUnlinkWebhookUrl(requestOrigin(c)),
    unlinkWebhook
  };
}

sellerAuthRouter.get("/admin/members", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  const filter = (SELLER_LIST_FILTERS as string[]).includes(c.req.query("filter") ?? "") ? (c.req.query("filter") as SellerListFilter) : "all";
  // 가입 방법(2026-12-24): all · kakao(카카오 1초 가입) · local(아이디·비밀번호)
  const provider = (SELLER_PROVIDER_FILTERS as string[]).includes(c.req.query("provider") ?? "") ? (c.req.query("provider") as SellerProviderFilter) : "all";
  const view = await listSellerMembers({
    filter,
    provider,
    query: c.req.query("q") ?? "",
    page: Number(c.req.query("page") ?? 1) || 1,
    size: Number(c.req.query("size") ?? 20) || 20
  }, { kakao: await kakaoAdminStatus(c) });
  return c.json(apiSuccess(view));
});

// 카카오 회원의 두고푸드 채널 친구 관계를 어드민 키로 다시 확인(웹훅을 넣기 전에 가입한 회원·웹훅이 멈춘 동안 바뀐 회원까지 맞춤)
sellerAuthRouter.post("/admin/channel-refresh", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", "운영 배포 뒤에 쓸 수 있어요(셀러 회원 표가 아직 없음)."), 503);
  const config = kakaoConfig();
  if (!config.adminKey) return c.json(apiFailure("INVALID_INPUT", "카카오 어드민 키(KAKAO_ADMIN_KEY)를 Vercel에 넣으면 다시 확인할 수 있어요."), 400);
  try {
    const view = await refreshKakaoChannelRelations();
    return c.json(apiSuccess(view));
  } catch (failure) {
    const message = failure instanceof KakaoLoginError ? failure.message : "카카오에 채널 친구 관계를 묻지 못했어요. 잠시 뒤 다시 눌러 주세요.";
    console.warn(`[seller-auth] channel refresh failed ${JSON.stringify({ code: failure instanceof KakaoLoginError ? failure.code : failure instanceof Error ? failure.name : "UNKNOWN" })}`);
    return c.json(apiFailure("BAD_GATEWAY", message), 502);
  }
});

const MemberUpdateSchema = z.object({
  status: z.enum(["active", "blocked"]).optional(),
  memo: z.string().max(500).nullable().optional()
});

sellerAuthRouter.put("/admin/members/:id", adminRoute, async (c) => {
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", "운영 배포 뒤에 쓸 수 있어요(셀러 회원 표가 아직 없음)."), 503);
  const parsed = MemberUpdateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "바꿀 값을 확인해 주세요."), 400);
  const result = await updateSellerMember(c.req.param("id") ?? "", parsed.data, c.var.currentUser?.username || c.var.currentUser?.email || "admin");
  if (!result) return c.json(apiFailure("NOT_FOUND", "회원을 찾지 못했어요."), 404);
  if (!result.ok) return c.json(apiFailure("INVALID_INPUT", result.error), 400);
  return c.json(apiSuccess({ member: result.member }));
});

sellerAuthRouter.post("/admin/members/:id/temp-password", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", "운영 배포 뒤에 쓸 수 있어요(셀러 회원 표가 아직 없음)."), 503);
  const result = await issueTempPassword(c.req.param("id") ?? "", c.var.currentUser?.username || c.var.currentUser?.email || "admin");
  if (!result.ok) return c.json(apiFailure(result.status === 404 ? "NOT_FOUND" : "INVALID_INPUT", result.message), result.status);
  return c.json(apiSuccess({ password: result.password, username: result.username }));
});

// 관리자 '비밀번호 초기화' → 재설정 메일 보내기(2026-12-24): 회원이 링크에서 새 비밀번호를 직접 정함(관리자는 비밀번호를 보지 않음)
sellerAuthRouter.post("/admin/members/:id/reset-mail", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", "운영 배포 뒤에 쓸 수 있어요(셀러 회원 표가 아직 없음)."), 503);
  const result = await sendAdminResetMail(c.req.param("id") ?? "", c.var.currentUser?.username || c.var.currentUser?.email || "admin");
  if (!result.ok) return authFailure(c, result);
  return c.json(apiSuccess({ sent: true, email: result.email, expiresAt: result.expiresAt }));
});

sellerAuthRouter.get("/admin/export", adminRoute, async (c) => {
  if (!(await sellerTablesReady())) return c.json(apiFailure("SERVICE_UNAVAILABLE", "운영 배포 뒤에 쓸 수 있어요(셀러 회원 표가 아직 없음)."), 503);
  const { bytes, filename, count } = await sellerMarketingWorkbook();
  console.info(`[seller-members] export ${JSON.stringify({ count, by: c.var.currentUser?.username || "admin" })}`);
  return c.body(bytes as unknown as ArrayBuffer, 200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "no-store"
  });
});

const GateSchema = z.object({ prices: z.boolean().optional(), keyword: z.boolean().optional(), encyclopedia: z.boolean().optional(), partner: z.boolean().optional() });

sellerAuthRouter.get("/admin/settings", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  return c.json(apiSuccess({ gate: await readSellerGate(), kakao: await kakaoAdminStatus(c), ready: await sellerTablesReady() }));
});

sellerAuthRouter.put("/admin/settings", adminRoute, async (c) => {
  const parsed = GateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "설정 값을 확인해 주세요."), 400);
  const gate = await saveSellerGate(parsed.data, c.var.currentUser?.username || c.var.currentUser?.email || "admin");
  // 가격 잠금을 바꾸면 열려 있는 공개 단가표가 1분 안에 다시 받게(버전 바꿈)
  await bumpCatalogRevision();
  return c.json(apiSuccess({ gate }));
});
