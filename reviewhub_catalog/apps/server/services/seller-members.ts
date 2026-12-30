// 위탁셀러 회원(2026-12-19 카카오 1초 회원가입 → 2026-12-20 아이디·비밀번호 일반 회원가입이 기본, migration 046 seller_members·seller_sessions).
// - 아이디 가입(provider "local", providerId = 아이디): 아이디·비밀번호·성함·휴대폰 번호·이메일 + [필수] 만 14세 이상·이용약관·개인정보 수집·이용
//   + [선택] 마케팅 수신을 한 화면에서 받아 바로 '로그인한 회원'이 됩니다. 비밀번호는 seller-passwords.ts(scrypt, baljuora_sync_store)에만.
//   비밀번호를 5번 잇달아 틀리면 10분 동안 그 아이디 로그인을 막습니다. 관리자는 '셀러 회원'에서 임시 비밀번호를 만들어 줄 수 있습니다.
//   2026-12-24부터 회원이 로그인 창 '아이디·비밀번호 찾기'로 가입한 이메일의 재설정 링크를 받아 직접 새 비밀번호를 정합니다(seller-password-reset.ts).
// - 카카오 간편 가입(provider "kakao"): 카카오가 넘겨 준 회원 번호로 회원을 찾거나 만들고, 처음 가입한 회원은 가입 마무리(동의) 뒤에 '로그인한 회원'.
// - 로그인하면 브라우저에 무작위 쿠키(doogo_seller, HttpOnly)를 줍니다. DB에는 쿠키 값의 SHA-256만 저장합니다(쿠키 값 자체는 저장하지 않음).
// - 잠금(seller_gate, content_settings): 가격 · 키워드 분석 · 백과사전 · 입점 신청을 로그인한 회원(+ 관리자·공급사 계정)에게만
//   (2026-12-19 네 번째 요청부터 기본 모두 켬). 2026-12-20부터 아이디 가입이 늘 되므로 회원 표가 있으면 바로 잠급니다(sellerAccess).
// - 046 전 DB에서는 표가 없어 회원 기능을 쓰지 않고(가입 안 됨 안내), 공개 화면은 예전처럼 둡니다.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { and, desc, eq, gte, like, ne, or, sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import {
  DEFAULT_SELLER_GATE,
  SELLER_GATE_VERSION,
  SELLER_PROVIDER_FILTERS,
  cleanSellerGate,
  seoulDayStart,
  storedSellerGate,
  type KakaoChannelWebhookStatus,
  type KakaoUnlinkResult,
  type KakaoUnlinkWebhookStatus,
  type SellerAdminListView,
  type SellerAdminMember,
  type SellerChannelRefreshView,
  type SellerGateSettings,
  type SellerMeView,
  type SellerMemberCounts,
  type SellerMemberStatus,
  type SellerProviderFilter
} from "@repo/shared/keyword-analysis";
import {
  SELLER_KAKAO_PROVIDER,
  SELLER_LOCAL_PROVIDER,
  SELLER_LOGIN_LOCK_MINUTES,
  SELLER_LOGIN_MAX_FAILS,
  cleanSellerEmail,
  cleanSellerName,
  cleanSellerUsername,
  sellerPasswordProblem,
  sellerPhoneText,
  sellerSignupProblem,
  type SellerSignupField,
  type SellerSignupInput
} from "@repo/shared/seller-account";
import { getDb } from "../_core/db";
import type { AuthUser } from "../_core/auth";
import { baljuoraSyncStore, contentSettings, keywordSearchLogs, sellerMembers, sellerSessions, type SellerMemberRow } from "../db/schema";
import { deleteSellerGeo, geoSearchCondition, sellerGeoSummary, sellerGeosFor } from "./seller-geo";
import { geoIpQuery, type SellerMemberGeo } from "@repo/shared/seller-geo";
import { getSupplierContext } from "./supplier-portal";
import { fetchKakaoChannelRelations, kakaoConfig, type KakaoChannelRelation, type KakaoLinkState, type KakaoProfile } from "./kakao-login";
import {
  deletePasswordRecord,
  dummySellerPasswordHash,
  hashSellerPassword,
  insertPasswordRecord,
  makeTempPassword,
  readPasswordRecord,
  readTempPasswordFlags,
  verifySellerPassword,
  writePasswordRecord,
  type PasswordRecord
} from "./seller-passwords";

export const SELLER_COOKIE = "doogo_seller";
export const SELLER_SESSION_DAYS = 60;
export const SELLER_GATE_KEY = "seller_gate";
const DAY_MS = 24 * 60 * 60 * 1000;

function errorTexts(error: unknown) {
  const cause = (error as { cause?: { message?: string } })?.cause;
  return [error instanceof Error ? error.message : String(error), cause?.message ?? ""];
}

export function isMissingSellerTable(error: unknown) {
  return errorTexts(error).some((text) => /no such table/i.test(text) && /seller_members|seller_sessions|keyword_analyses|keyword_search_logs/.test(text));
}

let readyCache: boolean | null = null;

// migration 046 표가 있는지(한 번 확인하고 기억 — 없으면 운영 배포 뒤 새 서버에서 다시 확인)
export async function sellerTablesReady(): Promise<boolean> {
  if (readyCache !== null) return readyCache;
  try {
    await getDb().select({ id: sellerMembers.id }).from(sellerMembers).limit(1);
    readyCache = true;
  } catch (error) {
    if (!isMissingSellerTable(error)) throw error;
    readyCache = false;
    console.warn("[seller-members] migration 046 표가 아직 없어 셀러 회원·키워드 분석 저장을 쓰지 않아요(운영 배포 뒤 자동으로 쓸 수 있음)");
  }
  return readyCache;
}

/** 테스트용 */
export function resetSellerMembersForTest() {
  readyCache = null;
  gateCache = null;
  sessionCache.clear();
  staffCache.clear();
}

// 잠금 설정

let gateCache: { value: SellerGateSettings; at: number } | null = null;
const GATE_CACHE_MS = 15_000;

export async function readSellerGate(): Promise<SellerGateSettings> {
  if (gateCache && Date.now() - gateCache.at < GATE_CACHE_MS) return gateCache.value;
  let value = DEFAULT_SELLER_GATE;
  try {
    const rows = await getDb().select({ value: contentSettings.value }).from(contentSettings).where(eq(contentSettings.key, SELLER_GATE_KEY)).limit(1);
    value = rows[0]?.value ? storedSellerGate(JSON.parse(rows[0].value)) : DEFAULT_SELLER_GATE;
  } catch {
    value = DEFAULT_SELLER_GATE;
  }
  gateCache = { value, at: Date.now() };
  return value;
}

export async function saveSellerGate(input: Partial<SellerGateSettings>, by: string) {
  const next = cleanSellerGate({ ...(await readSellerGate()), ...input });
  const value = JSON.stringify({ ...next, v: SELLER_GATE_VERSION });
  const now = new Date().toISOString();
  await getDb().insert(contentSettings).values({ key: SELLER_GATE_KEY, value, updatedAt: now })
    .onConflictDoUpdate({ target: contentSettings.key, set: { value, updatedAt: now } });
  gateCache = { value: next, at: Date.now() };
  console.info(`[seller-members] gate ${JSON.stringify({ ...next, by })}`);
  return next;
}

// 세션

export const sessionIdOf = (token: string) => createHash("sha256").update(token).digest("hex");

const sessionCache = new Map<string, { member: SellerMemberRow | null; at: number }>();
const SESSION_CACHE_MS = 30_000;

export async function createSellerSession(memberId: string, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const id = sessionIdOf(token);
  const expiresAt = new Date(now.getTime() + SELLER_SESSION_DAYS * DAY_MS).toISOString();
  await getDb().insert(sellerSessions).values({ id, memberId, createdAt: now.toISOString(), expiresAt, lastSeenAt: now.toISOString() });
  return { token, expiresAt };
}

export function sellerTokenOf(c: Context) {
  const token = getCookie(c, SELLER_COOKIE);
  return token && /^[A-Za-z0-9_-]{20,100}$/.test(token) ? token : null;
}

// 쿠키 → 이용 중인 회원(없거나 끝났거나 막힌 회원이면 null)
export async function readSellerSession(c: Context): Promise<SellerMemberRow | null> {
  const token = sellerTokenOf(c);
  if (!token) return null;
  if (!(await sellerTablesReady())) return null;
  const id = sessionIdOf(token);
  const cached = sessionCache.get(id);
  if (cached && Date.now() - cached.at < SESSION_CACHE_MS) return cached.member;
  const rows = await getDb()
    .select({ session: sellerSessions, member: sellerMembers })
    .from(sellerSessions)
    .innerJoin(sellerMembers, eq(sellerMembers.id, sellerSessions.memberId))
    .where(eq(sellerSessions.id, id))
    .limit(1);
  const row = rows[0];
  const now = Date.now();
  const member = row && Date.parse(row.session.expiresAt) > now && row.member.status === "active" ? row.member : null;
  if (row && member && (!row.session.lastSeenAt || now - Date.parse(row.session.lastSeenAt) > 60 * 60 * 1000)) {
    await getDb().update(sellerSessions).set({ lastSeenAt: new Date(now).toISOString() }).where(eq(sellerSessions.id, id)).catch(() => undefined);
  }
  if (sessionCache.size > 500) sessionCache.clear();
  sessionCache.set(id, { member, at: now });
  return member;
}

export async function deleteSellerSession(token: string | null) {
  if (!token) return;
  const id = sessionIdOf(token);
  sessionCache.delete(id);
  if (!(await sellerTablesReady())) return;
  await getDb().delete(sellerSessions).where(eq(sellerSessions.id, id));
}

/** 그 회원의 로그인(세션)을 모두 끝냄(keepSessionId만 남김) — 비밀번호를 바꿀 때(비밀번호 찾기 seller-password-reset.ts도) */
export async function revokeMemberSessions(memberId: string, keepSessionId?: string) {
  await getDb().delete(sellerSessions).where(keepSessionId
    ? and(eq(sellerSessions.memberId, memberId), ne(sellerSessions.id, keepSessionId))
    : eq(sellerSessions.memberId, memberId));
  sessionCache.clear();
}

// 관리자·공급사 계정(가격·키워드 분석을 그대로 씀)

const staffCache = new Map<string, { staff: "admin" | "supplier" | null; at: number }>();

export async function staffOf(user: AuthUser | null | undefined): Promise<"admin" | "supplier" | null> {
  if (!user) return null;
  if (user.role === "admin") return "admin";
  const cached = staffCache.get(user.id);
  if (cached && Date.now() - cached.at < 60_000) return cached.staff;
  let staff: "supplier" | null = null;
  try {
    const context = await getSupplierContext(user.id);
    staff = context && context.account.isActive && context.supplier.isActive ? "supplier" : null;
  } catch {
    staff = null;
  }
  if (staffCache.size > 500) staffCache.clear();
  staffCache.set(user.id, { staff, at: Date.now() });
  return staff;
}

export const memberConsented = (member: Pick<SellerMemberRow, "termsAgreedAt" | "privacyAgreedAt"> | null | undefined) =>
  Boolean(member?.termsAgreedAt && member?.privacyAgreedAt);

export type SellerAccess = {
  gate: SellerGateSettings;
  staff: "admin" | "supplier" | null;
  member: SellerMemberRow | null;
  loggedIn: boolean;
  // 회원 표(046)가 있어 아이디 가입·로그인을 할 수 있는지 — 없으면 가격·백과사전·입점 신청은 잠그지 않음
  signupReady: boolean;
  // 카카오 로그인 키도 서버에 있는지(가입 창의 '카카오로 간편 가입' 버튼)
  kakaoReady: boolean;
  // 가격 잠금이 실제로 걸렸는지(공개 단가표 응답을 사람마다 다르게 → 앞단 재사용 끔)
  pricesGated: boolean;
  canSeePrices: boolean;
  canUseKeyword: boolean;
  canReadEncyclopedia: boolean;
  canApplyPartner: boolean;
  // 주간 추천 TOP 10(/pick) 잠금이 실제로 걸렸는지(응답을 사람마다 다르게 → 앞단 재사용 끔) · 볼 수 있는지(2026-12-26)
  picksGated: boolean;
  canSeePicks: boolean;
};

const ACCESS_KEY = "doogoSellerAccess";

// 이 요청이 가격·키워드 분석을 쓸 수 있는지(요청마다 한 번만 계산)
export async function sellerAccess(c: Context): Promise<SellerAccess> {
  const saved = (c as unknown as { get: (key: string) => unknown }).get(ACCESS_KEY) as SellerAccess | undefined;
  if (saved) return saved;
  const gate = await readSellerGate();
  const staff = await staffOf(c.var.user);
  let member: SellerMemberRow | null = null;
  try {
    member = await readSellerSession(c);
  } catch (error) {
    console.warn("[seller-members] session read failed", error instanceof Error ? error.message : String(error));
    member = null;
  }
  const loggedIn = memberConsented(member);
  const signupReady = await sellerTablesReady().catch(() => false);
  const kakaoReady = kakaoConfig().ready && signupReady;
  const open = loggedIn || Boolean(staff);
  // 가격·백과사전·입점 신청: 가입·로그인을 할 수 있을 때만 잠금(회원 표가 없을 때 잠그면 아무도 볼 수 없음)
  const enforced = (on: boolean) => on && signupReady;
  const access: SellerAccess = {
    gate,
    staff,
    member,
    loggedIn,
    signupReady,
    kakaoReady,
    pricesGated: enforced(gate.prices),
    canSeePrices: !enforced(gate.prices) || open,
    // 키워드 분석은 설정만 보고 잠금(회원 표가 없으면 관리자·공급사 계정만 — 네이버 API 하루 한도를 지키려고)
    canUseKeyword: !gate.keyword || open,
    canReadEncyclopedia: !enforced(gate.encyclopedia) || open,
    canApplyPartner: !enforced(gate.partner) || open,
    picksGated: enforced(gate.picks),
    canSeePicks: !enforced(gate.picks) || open
  };
  (c as unknown as { set: (key: string, value: unknown) => void }).set(ACCESS_KEY, access);
  return access;
}

export function sellerMeView(member: SellerMemberRow, extras: { tempPassword?: boolean } = {}): SellerMeView {
  const local = member.provider === SELLER_LOCAL_PROVIDER;
  return {
    id: member.id,
    provider: member.provider,
    username: local ? member.providerId : null,
    name: member.name,
    nickname: member.nickname,
    email: member.email,
    phone: member.phone,
    profileImage: member.profileImage,
    tempPassword: local && extras.tempPassword === true,
    consented: memberConsented(member),
    marketingAgreed: member.marketingAgreed === 1,
    channelRelation: member.channelRelation,
    createdAt: member.createdAt
  };
}

// 카카오 로그인 → 회원 찾기·만들기

export type MemberLoginResult = { member: SellerMemberRow; created: boolean } | { blocked: true };

export async function upsertKakaoMember(profile: KakaoProfile, channelRelation: string | null, now = new Date()): Promise<MemberLoginResult> {
  const db = getDb();
  const at = now.toISOString();
  const found = (await db.select().from(sellerMembers).where(and(eq(sellerMembers.provider, "kakao"), eq(sellerMembers.providerId, profile.id))).limit(1))[0];
  if (found?.status === "blocked") return { blocked: true };
  const profileValues = {
    nickname: profile.nickname,
    name: profile.name,
    email: profile.email,
    phone: profile.phone,
    gender: profile.gender,
    ageRange: profile.ageRange,
    birthyear: profile.birthyear,
    profileImage: profile.profileImage
  };
  if (found) {
    // 이번에 받은 값만 바꿈(카카오에서 동의를 끈 값은 예전 값을 지우지 않고 그대로)
    const changes = Object.fromEntries(Object.entries(profileValues).filter(([, value]) => value !== null));
    await db.update(sellerMembers).set({
      ...changes,
      ...(channelRelation ? { channelRelation, channelCheckedAt: at } : {}),
      loginCount: sql`${sellerMembers.loginCount} + 1`,
      lastLoginAt: at,
      updatedAt: at
    }).where(eq(sellerMembers.id, found.id));
    const member = (await db.select().from(sellerMembers).where(eq(sellerMembers.id, found.id)).limit(1))[0];
    return { member, created: false };
  }
  const id = randomUUID();
  await db.insert(sellerMembers).values({
    id,
    provider: "kakao",
    providerId: profile.id,
    ...profileValues,
    status: "active",
    channelRelation,
    channelCheckedAt: channelRelation ? at : null,
    loginCount: 1,
    lastLoginAt: at,
    createdAt: at,
    updatedAt: at
  });
  const member = (await db.select().from(sellerMembers).where(eq(sellerMembers.id, id)).limit(1))[0];
  console.info(`[seller-members] joined ${JSON.stringify({ member: id.slice(0, 8), email: Boolean(profile.email), phone: Boolean(profile.phone), channel: channelRelation })}`);
  return { member, created: true };
}

// 두고푸드 카카오톡 채널 친구 관계(2026-12-20 관리자 요청 "1초 회원가입을 하는 순간 두고푸드 카카오 채널 친구가 자동으로").
// 친구가 되는 일 자체는 카카오 동의 화면에서 일어나고(대표 채널), 여기서는 그 결과를 회원 줄에 적습니다.

// 카카오톡 채널 웹훅 한 건(added·blocked) → 그 카카오 회원의 관계를 바꿈. 늦게 도착한 예전 알림(이미 더 나중 시각으로 확인한 회원)은 건너뜀.
export async function applyKakaoChannelEvent(input: { kakaoId: string; relation: KakaoChannelRelation; at: string }, now = new Date()) {
  const result = await getDb().update(sellerMembers).set({ channelRelation: input.relation, channelCheckedAt: input.at, updatedAt: now.toISOString() }).where(and(
    eq(sellerMembers.provider, "kakao"),
    eq(sellerMembers.providerId, input.kakaoId),
    ne(sellerMembers.status, "withdrawn"),
    or(sql`${sellerMembers.channelCheckedAt} IS NULL`, sql`${sellerMembers.channelCheckedAt} <= ${input.at}`)
  ));
  return Number((result as { rowsAffected?: number }).rowsAffected ?? 0) > 0;
}

// 관리자 '채널 친구 다시 확인': 카카오로 가입한 회원(탈퇴 제외) 모두를 어드민 키로 다시 읽어 바뀐 관계만 고칩니다.
export const CHANNEL_REFRESH_MAX = 5000;
export async function refreshKakaoChannelRelations(fetchRelations: (kakaoIds: string[]) => Promise<Map<string, KakaoChannelRelation>> = (ids) => fetchKakaoChannelRelations(kakaoConfig(), ids), now = new Date()): Promise<SellerChannelRefreshView> {
  const db = getDb();
  const rows = await db.select({ id: sellerMembers.id, providerId: sellerMembers.providerId, channelRelation: sellerMembers.channelRelation })
    .from(sellerMembers)
    .where(and(eq(sellerMembers.provider, "kakao"), ne(sellerMembers.status, "withdrawn")))
    .orderBy(desc(sellerMembers.createdAt))
    .limit(CHANNEL_REFRESH_MAX);
  const relations = await fetchRelations(rows.map((row) => row.providerId));
  const at = now.toISOString();
  const view: SellerChannelRefreshView = { members: rows.length, checked: 0, added: 0, blocked: 0, none: 0, changed: 0, unknown: 0, checkedAt: at };
  const updates = [];
  for (const row of rows) {
    const relation = relations.get(row.providerId);
    if (!relation) {
      view.unknown += 1;
      continue;
    }
    view.checked += 1;
    if (relation === "ADDED") view.added += 1;
    else if (relation === "BLOCKED") view.blocked += 1;
    else view.none += 1;
    if (relation !== row.channelRelation) view.changed += 1;
    updates.push(db.update(sellerMembers).set({ channelRelation: relation, channelCheckedAt: at, ...(relation !== row.channelRelation ? { updatedAt: at } : {}) }).where(eq(sellerMembers.id, row.id)));
  }
  for (let start = 0; start < updates.length; start += 100) {
    const chunk = updates.slice(start, start + 100);
    if (chunk.length > 0) await db.batch(chunk as unknown as Parameters<typeof db.batch>[0]);
  }
  console.info(`[seller-members] channel refresh ${JSON.stringify(view)}`);
  return view;
}

// 카카오톡 채널 웹훅을 받은 기록(관리자 화면 '채널 웹훅 · 마지막 알림'): 건수·마지막 시각·마지막 종류만(회원 번호는 남기지 않음)
export const CHANNEL_WEBHOOK_KEY = "seller_channel_webhook";
const EMPTY_WEBHOOK_STATUS: KakaoChannelWebhookStatus = { count: 0, added: 0, blocked: 0, matched: 0, lastAt: null, lastEvent: null };

export async function readChannelWebhookStatus(): Promise<KakaoChannelWebhookStatus> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, CHANNEL_WEBHOOK_KEY)).limit(1))[0];
  if (!row?.value) return { ...EMPTY_WEBHOOK_STATUS };
  try {
    const parsed = JSON.parse(row.value) as Partial<KakaoChannelWebhookStatus>;
    const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);
    return {
      count: count(parsed.count),
      added: count(parsed.added),
      blocked: count(parsed.blocked),
      matched: count(parsed.matched),
      lastAt: typeof parsed.lastAt === "string" ? parsed.lastAt : null,
      lastEvent: parsed.lastEvent === "added" || parsed.lastEvent === "blocked" ? parsed.lastEvent : null
    };
  } catch {
    return { ...EMPTY_WEBHOOK_STATUS };
  }
}

export async function recordChannelWebhook(input: { event: "added" | "blocked"; matched: boolean }, now = new Date()) {
  const current = await readChannelWebhookStatus();
  const next: KakaoChannelWebhookStatus = {
    count: current.count + 1,
    added: current.added + (input.event === "added" ? 1 : 0),
    blocked: current.blocked + (input.event === "blocked" ? 1 : 0),
    matched: current.matched + (input.matched ? 1 : 0),
    lastAt: now.toISOString(),
    lastEvent: input.event
  };
  const value = JSON.stringify(next);
  const updatedAt = now.toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: CHANNEL_WEBHOOK_KEY, value, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
  return next;
}

// 연결 해제 웹훅(2026-12-21) — 회원이 카카오에서 두고푸드 연결을 끊었거나 카카오계정을 탈퇴했다는 알림.
// 카카오 공식 문서의 권장 조치("카카오 로그인으로만 이용 가능한 경우에는 회원 탈퇴 처리")대로, 카카오로 가입한 회원은 두고푸드에서도 탈퇴 처리합니다
// (아이디·비밀번호로 가입한 회원은 카카오와 이어져 있지 않아 이 알림과 상관없음).
// 다만 [도구] > [웹훅 테스트]는 실제로 끊지 않고 알림만 보내므로, 바꾸기 전에 카카오에 정말 끊겼는지 다시 묻습니다(verify):
//   unlinked → 탈퇴 처리(개인 정보 칸 비움 · 로그인 끝) · linked → 그대로(웹훅 테스트 등) · unknown → 로그인만 끝냄(다시 카카오로 로그인하면 그대로 이어짐)
export async function handleKakaoUnlink(input: { kakaoId: string }, verify: (kakaoId: string) => Promise<KakaoLinkState>): Promise<KakaoUnlinkResult> {
  const member = (await getDb().select().from(sellerMembers).where(and(
    eq(sellerMembers.provider, "kakao"),
    eq(sellerMembers.providerId, input.kakaoId),
    ne(sellerMembers.status, "withdrawn")
  )).limit(1))[0];
  if (!member) return "no-member";
  const state = await verify(input.kakaoId);
  if (state === "linked") return "linked";
  if (state === "unlinked") {
    await withdrawSellerMember(member.id);
    return "withdrawn";
  }
  await revokeMemberSessions(member.id);
  return "unverified";
}

// 연결 해제 웹훅을 받은 기록(관리자 화면 '연결 해제 웹훅 · 마지막 알림'): 건수·결과·마지막 시각만(회원 번호는 남기지 않음)
export const UNLINK_WEBHOOK_KEY = "seller_unlink_webhook";
const EMPTY_UNLINK_STATUS: KakaoUnlinkWebhookStatus = { count: 0, withdrawn: 0, linked: 0, noMember: 0, unverified: 0, lastAt: null, lastResult: null };
const UNLINK_RESULTS: KakaoUnlinkResult[] = ["withdrawn", "linked", "no-member", "unverified"];

export async function readUnlinkWebhookStatus(): Promise<KakaoUnlinkWebhookStatus> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, UNLINK_WEBHOOK_KEY)).limit(1))[0];
  if (!row?.value) return { ...EMPTY_UNLINK_STATUS };
  try {
    const parsed = JSON.parse(row.value) as Partial<KakaoUnlinkWebhookStatus>;
    const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);
    return {
      count: count(parsed.count),
      withdrawn: count(parsed.withdrawn),
      linked: count(parsed.linked),
      noMember: count(parsed.noMember),
      unverified: count(parsed.unverified),
      lastAt: typeof parsed.lastAt === "string" ? parsed.lastAt : null,
      lastResult: UNLINK_RESULTS.includes(parsed.lastResult as KakaoUnlinkResult) ? (parsed.lastResult as KakaoUnlinkResult) : null
    };
  } catch {
    return { ...EMPTY_UNLINK_STATUS };
  }
}

export async function recordUnlinkWebhook(result: KakaoUnlinkResult, now = new Date()) {
  const current = await readUnlinkWebhookStatus();
  const next: KakaoUnlinkWebhookStatus = {
    count: current.count + 1,
    withdrawn: current.withdrawn + (result === "withdrawn" ? 1 : 0),
    linked: current.linked + (result === "linked" ? 1 : 0),
    noMember: current.noMember + (result === "no-member" ? 1 : 0),
    unverified: current.unverified + (result === "unverified" ? 1 : 0),
    lastAt: now.toISOString(),
    lastResult: result
  };
  const value = JSON.stringify(next);
  const updatedAt = now.toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: UNLINK_WEBHOOK_KEY, value, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
  return next;
}

// 가입 마무리(필수 동의 두 가지 + 선택 마케팅)
export async function saveSellerConsent(memberId: string, input: { terms: boolean; privacy: boolean; marketing: boolean }, now = new Date()) {
  const at = now.toISOString();
  const current = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, memberId)).limit(1))[0];
  if (!current) return null;
  await getDb().update(sellerMembers).set({
    termsAgreedAt: current.termsAgreedAt ?? at,
    privacyAgreedAt: current.privacyAgreedAt ?? at,
    marketingAgreed: input.marketing ? 1 : 0,
    marketingAgreedAt: input.marketing ? (current.marketingAgreed === 1 && current.marketingAgreedAt ? current.marketingAgreedAt : at) : current.marketingAgreedAt,
    marketingWithdrawnAt: input.marketing ? null : current.marketingAgreed === 1 ? at : current.marketingWithdrawnAt,
    updatedAt: at
  }).where(eq(sellerMembers.id, memberId));
  sessionCache.clear();
  return (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, memberId)).limit(1))[0] ?? null;
}

export async function saveSellerMarketing(memberId: string, agreed: boolean, now = new Date()) {
  const current = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, memberId)).limit(1))[0];
  if (!current) return null;
  if ((current.marketingAgreed === 1) === agreed) return current;
  const at = now.toISOString();
  await getDb().update(sellerMembers).set(agreed
    ? { marketingAgreed: 1, marketingAgreedAt: at, marketingWithdrawnAt: null, updatedAt: at }
    : { marketingAgreed: 0, marketingWithdrawnAt: at, updatedAt: at }).where(eq(sellerMembers.id, memberId));
  sessionCache.clear();
  console.info(`[seller-members] marketing ${JSON.stringify({ member: memberId.slice(0, 8), agreed })}`);
  return (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, memberId)).limit(1))[0] ?? null;
}

// 아이디·비밀번호 일반 회원가입(2026-12-20) ─────────────────────────────

async function findLocalMember(username: string) {
  if (!username) return null;
  return (await getDb().select().from(sellerMembers)
    .where(and(eq(sellerMembers.provider, SELLER_LOCAL_PROVIDER), eq(sellerMembers.providerId, username))).limit(1))[0] ?? null;
}

export async function sellerUsernameTaken(username: string) {
  return Boolean(await findLocalMember(cleanSellerUsername(username)));
}

// 같은 이메일로 이용 중인(탈퇴하지 않은) 회원이 있는지 — 한 사람이 여러 아이디를 만들지 않게(탈퇴하면 이메일을 지우므로 다시 가입 가능)
async function sellerEmailTaken(email: string) {
  const rows = await getDb().select({ id: sellerMembers.id }).from(sellerMembers)
    .where(and(sql`lower(${sellerMembers.email}) = ${email}`, ne(sellerMembers.status, "withdrawn"))).limit(1);
  return rows.length > 0;
}

export type SellerAuthFailure = { ok: false; status: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503; code: string; message: string; field?: SellerSignupField };

const isUniqueFailure = (error: unknown) => errorTexts(error).some((text) => /UNIQUE|constraint/i.test(text));

export async function signupLocalMember(raw: SellerSignupInput, now = new Date()): Promise<{ ok: true; member: SellerMemberRow } | SellerAuthFailure> {
  const input: SellerSignupInput = {
    username: cleanSellerUsername(raw.username),
    password: String(raw.password ?? ""),
    name: cleanSellerName(raw.name),
    email: cleanSellerEmail(raw.email),
    phone: String(raw.phone ?? ""),
    age14: raw.age14 === true,
    terms: raw.terms === true,
    privacy: raw.privacy === true,
    marketing: raw.marketing === true
  };
  const problem = sellerSignupProblem(input);
  if (problem) return { ok: false, status: 400, code: "INVALID_INPUT", message: problem.message, field: problem.field };
  const taken = { ok: false as const, status: 409 as const, code: "USERNAME_TAKEN", message: "이미 쓰는 아이디예요. 다른 아이디로 해 주세요.", field: "username" as const };
  if (await findLocalMember(input.username)) return taken;
  if (await sellerEmailTaken(input.email)) {
    return { ok: false, status: 409, code: "EMAIL_TAKEN", message: "이 이메일로 가입한 아이디가 이미 있어요. 로그인하거나 1:1 톡상담으로 문의해 주세요.", field: "email" };
  }
  const id = randomUUID();
  const at = now.toISOString();
  const record: PasswordRecord = { hash: await hashSellerPassword(input.password), updatedAt: at, failed: 0, lockedUntil: null, temp: false };
  const db = getDb();
  const insertMember = db.insert(sellerMembers).values({
    id,
    provider: SELLER_LOCAL_PROVIDER,
    providerId: input.username,
    name: input.name,
    email: input.email,
    phone: sellerPhoneText(input.phone),
    status: "active",
    termsAgreedAt: at,
    privacyAgreedAt: at,
    marketingAgreed: input.marketing ? 1 : 0,
    marketingAgreedAt: input.marketing ? at : null,
    loginCount: 1,
    lastLoginAt: at,
    createdAt: at,
    updatedAt: at
  });
  try {
    // 회원 줄과 비밀번호를 한 번에(둘 중 하나만 남지 않게)
    await db.batch([insertMember, insertPasswordRecord(id, record)] as unknown as Parameters<typeof db.batch>[0]);
  } catch (error) {
    // 같은 아이디가 동시에 들어오면 표의 고유 색인이 막음
    if (isUniqueFailure(error)) return taken;
    throw error;
  }
  const member = (await db.select().from(sellerMembers).where(eq(sellerMembers.id, id)).limit(1))[0];
  console.info(`[seller-members] joined ${JSON.stringify({ member: id.slice(0, 8), provider: SELLER_LOCAL_PROVIDER, marketing: input.marketing })}`);
  return { ok: true, member };
}

const seoulTime = (iso: string) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const lockedMessage = (until: string) =>
  `비밀번호를 ${SELLER_LOGIN_MAX_FAILS}번 틀려 ${SELLER_LOGIN_LOCK_MINUTES}분 동안 로그인을 막았어요. ${seoulTime(until)}부터 다시 할 수 있어요. 비밀번호가 생각나지 않으면 아래 '아이디·비밀번호 찾기'로 새로 정해 주세요.`;

export async function loginLocalMember(rawUsername: unknown, rawPassword: unknown, now = new Date()): Promise<{ ok: true; member: SellerMemberRow; temp: boolean } | SellerAuthFailure> {
  const username = cleanSellerUsername(rawUsername);
  const password = String(rawPassword ?? "").slice(0, 200);
  const wrong: SellerAuthFailure = { ok: false, status: 401, code: "INVALID_LOGIN", message: "아이디 또는 비밀번호가 맞지 않아요." };
  if (!username || !password) return wrong;
  const member = await findLocalMember(username);
  const record = member ? await readPasswordRecord(member.id) : null;
  if (!member || !record) {
    // 없는 아이디도 걸리는 시간이 같게
    await verifySellerPassword(password, await dummySellerPasswordHash());
    return wrong;
  }
  if (record.lockedUntil && Date.parse(record.lockedUntil) > now.getTime()) {
    return { ok: false, status: 429, code: "LOGIN_LOCKED", message: lockedMessage(record.lockedUntil) };
  }
  if (!(await verifySellerPassword(password, record.hash))) {
    const failed = record.failed + 1;
    if (failed >= SELLER_LOGIN_MAX_FAILS) {
      const lockedUntil = new Date(now.getTime() + SELLER_LOGIN_LOCK_MINUTES * 60_000).toISOString();
      await writePasswordRecord(member.id, { ...record, failed: 0, lockedUntil });
      console.info(`[seller-members] login locked ${JSON.stringify({ member: member.id.slice(0, 8) })}`);
      return { ok: false, status: 429, code: "LOGIN_LOCKED", message: lockedMessage(lockedUntil) };
    }
    await writePasswordRecord(member.id, { ...record, failed, lockedUntil: null });
    const left = SELLER_LOGIN_MAX_FAILS - failed;
    return { ...wrong, message: failed >= 3 ? `아이디 또는 비밀번호가 맞지 않아요. ${left}번 더 틀리면 ${SELLER_LOGIN_LOCK_MINUTES}분 동안 로그인할 수 없어요.` : wrong.message };
  }
  if (member.status === "blocked") return { ok: false, status: 403, code: "BLOCKED", message: "이용이 막힌 계정이에요. 두고푸드에 문의해 주세요." };
  if (member.status !== "active") return wrong;
  if (record.failed || record.lockedUntil) await writePasswordRecord(member.id, { ...record, failed: 0, lockedUntil: null });
  const at = now.toISOString();
  await getDb().update(sellerMembers).set({ loginCount: sql`${sellerMembers.loginCount} + 1`, lastLoginAt: at, updatedAt: at }).where(eq(sellerMembers.id, member.id));
  const fresh = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, member.id)).limit(1))[0] ?? member;
  return { ok: true, member: fresh, temp: record.temp };
}

/** 내 정보: 관리자가 만든 임시 비밀번호로 들어왔는지 */
export async function localPasswordIsTemp(member: SellerMemberRow) {
  if (member.provider !== SELLER_LOCAL_PROVIDER) return false;
  return (await readPasswordRecord(member.id))?.temp === true;
}

// 내 정보 > 비밀번호 바꾸기: 지금 비밀번호를 맞혀야 하고, 바꾸면 이 기기 말고 다른 곳의 로그인은 끝냅니다.
// 관리자가 초기화한 임시 비밀번호(temp)로 로그인한 동안은 지금 비밀번호 없이 바꿀 수 있습니다(2026-12-24 '새 비밀번호 정하기' 창) —
// 초기화할 때 그 회원의 로그인을 모두 끝내므로 지금 로그인은 임시 비밀번호로 들어온 것뿐입니다. 임시 비밀번호와 같은 새 비밀번호는 막습니다.
export async function changeLocalPassword(member: SellerMemberRow, current: string, next: string, keepSessionId: string | null, now = new Date()): Promise<{ ok: true } | SellerAuthFailure> {
  if (member.provider !== SELLER_LOCAL_PROVIDER) return { ok: false, status: 400, code: "NOT_LOCAL", message: "카카오로 가입한 회원은 비밀번호가 없어요." };
  const record = await readPasswordRecord(member.id);
  const typed = String(current ?? "").slice(0, 200);
  const skipCurrent = record?.temp === true && !typed;
  if (!record || (!skipCurrent && !(await verifySellerPassword(typed, record.hash)))) {
    return { ok: false, status: 400, code: "WRONG_PASSWORD", message: "지금 비밀번호가 맞지 않아요." };
  }
  const problem = sellerPasswordProblem(next, member.providerId);
  if (problem) return { ok: false, status: 400, code: "INVALID_INPUT", message: problem, field: "password" };
  if (record.temp === true && (await verifySellerPassword(next, record.hash))) {
    return { ok: false, status: 400, code: "INVALID_INPUT", message: "임시 비밀번호와 다르게 해 주세요.", field: "password" };
  }
  if (typed && next === typed) return { ok: false, status: 400, code: "INVALID_INPUT", message: "지금 비밀번호와 다르게 해 주세요.", field: "password" };
  await writePasswordRecord(member.id, { hash: await hashSellerPassword(next), updatedAt: now.toISOString(), failed: 0, lockedUntil: null, temp: false });
  await revokeMemberSessions(member.id, keepSessionId ?? undefined);
  console.info(`[seller-members] password changed ${JSON.stringify({ member: member.id.slice(0, 8) })}`);
  return { ok: true };
}

// 관리자 > 셀러 회원 > 비밀번호 초기화: 임시 비밀번호를 새로 만들어 한 번만 보여 주고(저장은 해시만), 그 회원의 로그인은 모두 끝냅니다.
// 회원 이메일로 보내기·서버 기록은 seller-password-reset.ts resetSellerPasswordByAdmin이 이어서 합니다.
export async function issueTempPassword(memberId: string, now = new Date()): Promise<{ ok: true; password: string; username: string; member: SellerMemberRow } | { ok: false; status: 400 | 404; message: string }> {
  const member = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, memberId)).limit(1))[0];
  if (!member) return { ok: false, status: 404, message: "회원을 찾지 못했어요." };
  if (member.provider !== SELLER_LOCAL_PROVIDER) return { ok: false, status: 400, message: "카카오로 가입한 회원은 비밀번호가 없어요." };
  if (member.status === "withdrawn") return { ok: false, status: 400, message: "탈퇴한 회원이에요." };
  const password = makeTempPassword();
  await writePasswordRecord(member.id, { hash: await hashSellerPassword(password), updatedAt: now.toISOString(), failed: 0, lockedUntil: null, temp: true });
  await revokeMemberSessions(member.id);
  return { ok: true, password, username: member.providerId, member };
}

// 회원 탈퇴: 개인 정보 칸을 지우고(카카오 회원 번호·아이디도 끊어 다시 가입하면 새 회원 — 아이디는 다시 쓸 수 있음), 비밀번호를 지우고, 로그인을 모두 끝냅니다.
export async function withdrawSellerMember(memberId: string, now = new Date()) {
  const current = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, memberId)).limit(1))[0];
  if (!current) return null;
  const at = now.toISOString();
  await getDb().update(sellerMembers).set({
    providerId: `withdrawn:${randomUUID()}`,
    nickname: null,
    name: null,
    email: null,
    phone: null,
    gender: null,
    ageRange: null,
    birthyear: null,
    profileImage: null,
    status: "withdrawn",
    marketingAgreed: 0,
    marketingWithdrawnAt: current.marketingAgreed === 1 ? at : current.marketingWithdrawnAt,
    channelRelation: null,
    withdrawnAt: at,
    updatedAt: at
  }).where(eq(sellerMembers.id, memberId));
  await revokeMemberSessions(memberId);
  if (current.provider === SELLER_LOCAL_PROVIDER) await deletePasswordRecord(memberId);
  // 접속 IP·지역 기록도 함께 지움(2026-12-21)
  await deleteSellerGeo(memberId);
  console.info(`[seller-members] withdrawn ${JSON.stringify({ member: memberId.slice(0, 8), provider: current.provider })}`);
  return { kakaoId: current.provider === "kakao" ? current.providerId : null };
}

// 관리자: 회원 목록·바꾸기·내려받기

function adminMemberOf(member: SellerMemberRow): SellerAdminMember {
  return {
    id: member.id,
    provider: member.provider,
    username: member.provider === SELLER_LOCAL_PROVIDER ? member.providerId : null,
    nickname: member.nickname,
    name: member.name,
    email: member.email,
    phone: member.phone,
    gender: member.gender,
    ageRange: member.ageRange,
    status: (["active", "blocked", "withdrawn"].includes(member.status) ? member.status : "active") as SellerMemberStatus,
    consented: memberConsented(member),
    marketingAgreed: member.marketingAgreed === 1,
    marketingAgreedAt: member.marketingAgreed === 1 ? member.marketingAgreedAt : null,
    channelRelation: member.channelRelation,
    memo: member.memo,
    loginCount: member.loginCount,
    lastLoginAt: member.lastLoginAt,
    keywordCount: member.keywordCount,
    lastKeywordAt: member.lastKeywordAt,
    createdAt: member.createdAt
  };
}

export type SellerListFilter = "all" | "active" | "blocked" | "withdrawn" | "marketing" | "pending" | "channel";
export const SELLER_LIST_FILTERS: SellerListFilter[] = ["all", "active", "blocked", "withdrawn", "marketing", "pending", "channel"];

function filterWhere(filter: SellerListFilter, query: string, provider: SellerProviderFilter = "all") {
  const parts = [];
  // 가입 방법(2026-12-24 "카카오 로그인과 일반 회원을 분류") — 상태 탭·찾기와 함께 걸림
  if (provider === "kakao") parts.push(eq(sellerMembers.provider, SELLER_KAKAO_PROVIDER));
  if (provider === "local") parts.push(eq(sellerMembers.provider, SELLER_LOCAL_PROVIDER));
  if (filter === "active") parts.push(eq(sellerMembers.status, "active"));
  if (filter === "blocked") parts.push(eq(sellerMembers.status, "blocked"));
  if (filter === "withdrawn") parts.push(eq(sellerMembers.status, "withdrawn"));
  if (filter === "marketing") parts.push(and(eq(sellerMembers.status, "active"), eq(sellerMembers.marketingAgreed, 1)));
  if (filter === "pending") parts.push(and(eq(sellerMembers.status, "active"), sql`${sellerMembers.termsAgreedAt} IS NULL`));
  // 두고푸드 카카오톡 채널 친구(2026-12-20) — 이용 중이고 마지막으로 확인한 관계가 '추가'
  if (filter === "channel") parts.push(and(eq(sellerMembers.status, "active"), eq(sellerMembers.channelRelation, "ADDED")));
  const text = query.trim().slice(0, 60);
  if (text) {
    const pattern = `%${text.replace(/[%_]/g, "")}%`;
    // IP로 찾을 때는 전화번호 숫자 비교를 하지 않음(211.234… 숫자가 전화번호에 걸리지 않게)
    const digits = geoIpQuery(text) ? "" : text.replace(/\D/g, "");
    parts.push(or(
      and(eq(sellerMembers.provider, SELLER_LOCAL_PROVIDER), like(sellerMembers.providerId, pattern.toLowerCase())),
      like(sellerMembers.nickname, pattern),
      like(sellerMembers.name, pattern),
      like(sellerMembers.email, pattern),
      like(sellerMembers.memo, pattern),
      ...(digits.length >= 3 ? [like(sql`replace(${sellerMembers.phone}, '-', '')`, `%${digits}%`)] : []),
      // IP(가입·마지막 접속) · 시·도 이름(가입 지역)으로도 찾음(2026-12-21)
      ...[geoSearchCondition(text)].filter((condition): condition is NonNullable<typeof condition> => condition !== null)
    ));
  }
  return parts.length ? and(...parts) : undefined;
}

const ZERO_COUNTS: SellerMemberCounts = { all: 0, active: 0, blocked: 0, withdrawn: 0, marketing: 0, today: 0, pending: 0, kakao: 0, channel: 0, channelKnown: 0 };
const COUNT_KEYS = Object.keys(ZERO_COUNTS) as Array<keyof SellerMemberCounts>;

export async function listSellerMembers(input: { filter?: SellerListFilter; provider?: SellerProviderFilter; query?: string; page?: number; size?: number }, extras: { kakao: SellerAdminListView["kakao"] }): Promise<SellerAdminListView> {
  const gate = await readSellerGate();
  const size = Math.min(100, Math.max(5, Math.round(input.size ?? 20)));
  const page = Math.max(1, Math.round(input.page ?? 1));
  const empty: SellerAdminListView = {
    ready: false,
    members: [],
    total: 0,
    page,
    size,
    counts: { ...ZERO_COUNTS },
    provider: "all",
    providerCounts: { all: 0, kakao: 0, local: 0 },
    tabCounts: { ...ZERO_COUNTS },
    gate,
    kakao: extras.kakao,
    popular: [],
    geo: { items: [], unknown: 0 }
  };
  if (!(await sellerTablesReady())) return empty;
  const filter = SELLER_LIST_FILTERS.includes(input.filter ?? "all") ? (input.filter ?? "all") : "all";
  const provider = SELLER_PROVIDER_FILTERS.includes(input.provider ?? "all") ? (input.provider ?? "all") : "all";
  const where = filterWhere(filter, input.query ?? "", provider);
  const db = getDb();
  const { startIso } = seoulDayStart(new Date());
  const [rows, totalRows, countRows, popular] = await Promise.all([
    db.select().from(sellerMembers).where(where).orderBy(desc(sellerMembers.createdAt)).limit(size).offset((page - 1) * size),
    db.select({ count: sql<number>`count(*)` }).from(sellerMembers).where(where),
    db.select({
      provider: sellerMembers.provider,
      all: sql<number>`count(*)`,
      active: sql<number>`sum(case when ${sellerMembers.status} = 'active' then 1 else 0 end)`,
      blocked: sql<number>`sum(case when ${sellerMembers.status} = 'blocked' then 1 else 0 end)`,
      withdrawn: sql<number>`sum(case when ${sellerMembers.status} = 'withdrawn' then 1 else 0 end)`,
      marketing: sql<number>`sum(case when ${sellerMembers.status} = 'active' and ${sellerMembers.marketingAgreed} = 1 then 1 else 0 end)`,
      today: sql<number>`sum(case when ${sellerMembers.createdAt} >= ${startIso} then 1 else 0 end)`,
      pending: sql<number>`sum(case when ${sellerMembers.status} = 'active' and ${sellerMembers.termsAgreedAt} IS NULL then 1 else 0 end)`,
      kakao: sql<number>`sum(case when ${sellerMembers.status} = 'active' and ${sellerMembers.provider} = 'kakao' then 1 else 0 end)`,
      channel: sql<number>`sum(case when ${sellerMembers.status} = 'active' and ${sellerMembers.channelRelation} = 'ADDED' then 1 else 0 end)`,
      channelKnown: sql<number>`sum(case when ${sellerMembers.status} = 'active' and ${sellerMembers.provider} = 'kakao' and ${sellerMembers.channelRelation} IS NOT NULL then 1 else 0 end)`
    }).from(sellerMembers).groupBy(sellerMembers.provider),
    popularKeywords(7, 12)
  ]);
  const number = (value: unknown) => Number(value ?? 0) || 0;
  // 가입 방법마다 센 줄 → 전체(위 숫자 카드) · 고른 가입 방법 안의 상태 탭 숫자 · 고른 상태 탭 안의 가입 방법 숫자(2026-12-24)
  const byProvider = new Map<string, SellerMemberCounts>();
  for (const row of countRows) {
    const one = { ...ZERO_COUNTS };
    for (const key of COUNT_KEYS) one[key] = number((row as Record<string, unknown>)[key]);
    byProvider.set(row.provider, one);
  }
  const counts = { ...ZERO_COUNTS };
  for (const one of byProvider.values()) for (const key of COUNT_KEYS) counts[key] += one[key];
  const kakaoCounts = byProvider.get(SELLER_KAKAO_PROVIDER) ?? ZERO_COUNTS;
  const localCounts = byProvider.get(SELLER_LOCAL_PROVIDER) ?? ZERO_COUNTS;
  const tabCounts = provider === "kakao" ? kakaoCounts : provider === "local" ? localCounts : counts;
  // 가입·최근 접속 지역(2026-12-21) · 임시 비밀번호를 아직 바꾸지 않은 아이디 회원(2026-12-24) — 읽지 못해도 목록은 그대로
  const localIds = rows.filter((row) => row.provider === SELLER_LOCAL_PROVIDER).map((row) => row.id);
  const [geos, geoSummary, tempIds] = await Promise.all([
    sellerGeosFor(rows.map((row) => row.id)).catch(() => new Map<string, SellerMemberGeo>()),
    sellerGeoSummary(number(counts.all) - number(counts.withdrawn)).catch(() => ({ items: [], unknown: number(counts.all) - number(counts.withdrawn) })),
    readTempPasswordFlags(localIds).catch(() => new Set<string>())
  ]);
  return {
    ready: true,
    members: rows.map((row) => ({ ...adminMemberOf(row), geo: geos.get(row.id), ...(row.provider === SELLER_LOCAL_PROVIDER ? { tempPassword: tempIds.has(row.id) } : {}) })),
    geo: geoSummary,
    total: number(totalRows[0]?.count),
    page,
    size,
    counts,
    provider,
    providerCounts: { all: counts[filter], kakao: kakaoCounts[filter], local: localCounts[filter] },
    tabCounts: { ...tabCounts },
    gate,
    kakao: extras.kakao,
    popular
  };
}

export async function updateSellerMember(id: string, input: { status?: "active" | "blocked"; memo?: string | null }, by: string) {
  const current = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, id)).limit(1))[0];
  if (!current) return null;
  if (current.status === "withdrawn" && input.status) return { ok: false as const, error: "탈퇴한 회원은 상태를 바꿀 수 없어요." };
  const at = new Date().toISOString();
  const set: Partial<SellerMemberRow> = { updatedAt: at };
  if (input.status) set.status = input.status;
  if (input.memo !== undefined) set.memo = input.memo ? input.memo.slice(0, 500) : null;
  await getDb().update(sellerMembers).set(set).where(eq(sellerMembers.id, id));
  if (input.status === "blocked") await revokeMemberSessions(id);
  sessionCache.clear();
  if (input.status) console.info(`[seller-members] status ${JSON.stringify({ member: id.slice(0, 8), status: input.status, by })}`);
  const member = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, id)).limit(1))[0];
  const [geos, tempIds] = await Promise.all([
    sellerGeosFor([id]).catch(() => new Map<string, SellerMemberGeo>()),
    member.provider === SELLER_LOCAL_PROVIDER ? readTempPasswordFlags([id]).catch(() => new Set<string>()) : Promise.resolve(new Set<string>())
  ]);
  return { ok: true as const, member: { ...adminMemberOf(member), geo: geos.get(id), ...(member.provider === SELLER_LOCAL_PROVIDER ? { tempPassword: tempIds.has(id) } : {}) } };
}

// 마케팅 수신에 동의한 이용 중 회원만(홍보용 연락처) — 동의하지 않은 회원은 넣지 않습니다.
export async function sellerMarketingWorkbook(now = new Date()) {
  const rows = await getDb().select().from(sellerMembers)
    .where(and(eq(sellerMembers.status, "active"), eq(sellerMembers.marketingAgreed, 1)))
    .orderBy(desc(sellerMembers.createdAt));
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("마케팅 수신 동의 회원");
  sheet.columns = [
    { header: "가입 방법", key: "provider", width: 10 },
    { header: "아이디", key: "username", width: 16 },
    { header: "이름", key: "name", width: 12 },
    { header: "닉네임(카카오)", key: "nickname", width: 16 },
    { header: "전화번호", key: "phone", width: 16 },
    { header: "이메일", key: "email", width: 28 },
    { header: "성별", key: "gender", width: 8 },
    { header: "연령대", key: "ageRange", width: 10 },
    { header: "카카오톡 채널", key: "channel", width: 14 },
    { header: "마케팅 동의일", key: "agreedAt", width: 20 },
    { header: "가입일", key: "createdAt", width: 20 },
    { header: "마지막 로그인", key: "lastLoginAt", width: 20 },
    { header: "키워드 분석 횟수", key: "keywordCount", width: 14 }
  ];
  const kst = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ") : "");
  for (const member of rows) {
    sheet.addRow({
      provider: member.provider === SELLER_LOCAL_PROVIDER ? "아이디" : member.provider === "kakao" ? "카카오" : member.provider,
      username: member.provider === SELLER_LOCAL_PROVIDER ? member.providerId : "",
      nickname: member.nickname ?? "",
      name: member.name ?? "",
      phone: member.phone ?? "",
      email: member.email ?? "",
      gender: member.gender === "female" ? "여성" : member.gender === "male" ? "남성" : "",
      ageRange: member.ageRange ?? "",
      channel: member.channelRelation === "ADDED" ? "친구" : member.channelRelation === "BLOCKED" ? "차단" : member.channelRelation === "NONE" ? "아님" : "",
      agreedAt: kst(member.marketingAgreedAt),
      createdAt: kst(member.createdAt),
      lastLoginAt: kst(member.lastLoginAt),
      keywordCount: member.keywordCount
    });
  }
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const bytes = await workbook.xlsx.writeBuffer();
  const day = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return { bytes: new Uint8Array(bytes as ArrayBuffer), filename: `두고푸드_마케팅수신동의_셀러회원_${day}.xlsx`, count: rows.length };
}

// 최근 n일 많이 분석한 검색어(관리자 통계·키워드 분석 첫 화면 추천)
export async function popularKeywords(days: number, limit: number) {
  if (!(await sellerTablesReady())) return [];
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const rows = await getDb()
    .select({ keyword: keywordSearchLogs.keyword, count: sql<number>`count(*)` })
    .from(keywordSearchLogs)
    .where(gte(keywordSearchLogs.createdAt, since))
    .groupBy(keywordSearchLogs.keyword)
    .orderBy(desc(sql`count(*)`))
    .limit(limit);
  return rows.map((row) => ({ keyword: row.keyword, count: Number(row.count) || 0 }));
}
