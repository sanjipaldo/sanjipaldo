// 위탁셀러 회원(카카오 1초 회원가입, 2026-12-19, migration 046 seller_members·seller_sessions).
// - 로그인: 카카오가 넘겨 준 회원 번호로 회원을 찾거나 만들고, 브라우저에 무작위 쿠키(doogo_seller, HttpOnly)를 줍니다.
//   DB에는 쿠키 값의 SHA-256만 저장합니다(쿠키 값 자체는 저장하지 않음).
// - 가입 마무리: 처음 가입한 회원은 [필수] 이용약관·개인정보 수집·이용과 [선택] 마케팅 수신에 답해야 '로그인한 회원'이 됩니다.
// - 잠금(seller_gate, content_settings): 가격 · 키워드 분석 · 백과사전 · 입점 신청을 로그인한 회원(+ 관리자·공급사 계정)에게만
//   (2026-12-19 네 번째 요청부터 백과사전·입점 신청도, 기본 모두 켬). 가격·백과사전·입점 신청은 카카오 로그인 키가 있을 때만 실제로 잠급니다
//   — 키가 없으면 아무도 로그인할 수 없어 운영 화면이 모두에게 막히므로(sellerAccess).
// - 046 전 DB(운영 DB를 함께 쓰는 미리보기)에서는 표가 없어 회원 기능을 쓰지 않고(로그인 안 됨 안내), 공개 화면은 예전처럼 둡니다.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { and, desc, eq, gte, like, or, sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import {
  DEFAULT_SELLER_GATE,
  SELLER_GATE_VERSION,
  cleanSellerGate,
  seoulDayStart,
  storedSellerGate,
  type SellerAdminListView,
  type SellerAdminMember,
  type SellerGateSettings,
  type SellerMeView,
  type SellerMemberStatus
} from "@repo/shared/keyword-analysis";
import { getDb } from "../_core/db";
import type { AuthUser } from "../_core/auth";
import { contentSettings, keywordSearchLogs, sellerMembers, sellerSessions, type SellerMemberRow } from "../db/schema";
import { getSupplierContext } from "./supplier-portal";
import { kakaoConfig, type KakaoProfile } from "./kakao-login";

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

async function revokeMemberSessions(memberId: string) {
  await getDb().delete(sellerSessions).where(eq(sellerSessions.memberId, memberId));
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
  // 카카오 로그인 키가 서버에 있고 회원 표(046)가 있는지 — 없으면 가격·백과사전·입점 신청은 잠그지 않음
  kakaoReady: boolean;
  // 가격 잠금이 실제로 걸렸는지(공개 단가표 응답을 사람마다 다르게 → 앞단 재사용 끔)
  pricesGated: boolean;
  canSeePrices: boolean;
  canUseKeyword: boolean;
  canReadEncyclopedia: boolean;
  canApplyPartner: boolean;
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
  const kakaoReady = kakaoConfig().ready && (await sellerTablesReady().catch(() => false));
  const open = loggedIn || Boolean(staff);
  // 가격·백과사전·입점 신청: 카카오 로그인을 할 수 있을 때만 잠금(키가 없을 때 잠그면 아무도 볼 수 없음)
  const enforced = (on: boolean) => on && kakaoReady;
  const access: SellerAccess = {
    gate,
    staff,
    member,
    loggedIn,
    kakaoReady,
    pricesGated: enforced(gate.prices),
    canSeePrices: !enforced(gate.prices) || open,
    // 키워드 분석은 예전처럼 설정만 보고 잠금(키가 없으면 관리자·공급사 계정만 — 네이버 API 하루 한도를 지키려고)
    canUseKeyword: !gate.keyword || open,
    canReadEncyclopedia: !enforced(gate.encyclopedia) || open,
    canApplyPartner: !enforced(gate.partner) || open
  };
  (c as unknown as { set: (key: string, value: unknown) => void }).set(ACCESS_KEY, access);
  return access;
}

export function sellerMeView(member: SellerMemberRow): SellerMeView {
  return {
    id: member.id,
    nickname: member.nickname,
    email: member.email,
    profileImage: member.profileImage,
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

// 회원 탈퇴: 개인 정보 칸을 지우고(카카오 회원 번호도 끊어 다시 가입하면 새 회원), 로그인을 모두 끝냅니다.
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
  console.info(`[seller-members] withdrawn ${JSON.stringify({ member: memberId.slice(0, 8) })}`);
  return { kakaoId: current.provider === "kakao" ? current.providerId : null };
}

// 관리자: 회원 목록·바꾸기·내려받기

function adminMemberOf(member: SellerMemberRow): SellerAdminMember {
  return {
    id: member.id,
    provider: member.provider,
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

export type SellerListFilter = "all" | "active" | "blocked" | "withdrawn" | "marketing" | "pending";
export const SELLER_LIST_FILTERS: SellerListFilter[] = ["all", "active", "blocked", "withdrawn", "marketing", "pending"];

function filterWhere(filter: SellerListFilter, query: string) {
  const parts = [];
  if (filter === "active") parts.push(eq(sellerMembers.status, "active"));
  if (filter === "blocked") parts.push(eq(sellerMembers.status, "blocked"));
  if (filter === "withdrawn") parts.push(eq(sellerMembers.status, "withdrawn"));
  if (filter === "marketing") parts.push(and(eq(sellerMembers.status, "active"), eq(sellerMembers.marketingAgreed, 1)));
  if (filter === "pending") parts.push(and(eq(sellerMembers.status, "active"), sql`${sellerMembers.termsAgreedAt} IS NULL`));
  const text = query.trim().slice(0, 60);
  if (text) {
    const pattern = `%${text.replace(/[%_]/g, "")}%`;
    const digits = text.replace(/\D/g, "");
    parts.push(or(
      like(sellerMembers.nickname, pattern),
      like(sellerMembers.name, pattern),
      like(sellerMembers.email, pattern),
      like(sellerMembers.memo, pattern),
      ...(digits.length >= 3 ? [like(sql`replace(${sellerMembers.phone}, '-', '')`, `%${digits}%`)] : [])
    ));
  }
  return parts.length ? and(...parts) : undefined;
}

export async function listSellerMembers(input: { filter?: SellerListFilter; query?: string; page?: number; size?: number }, extras: { kakao: SellerAdminListView["kakao"] }): Promise<SellerAdminListView> {
  const gate = await readSellerGate();
  const size = Math.min(100, Math.max(5, Math.round(input.size ?? 20)));
  const page = Math.max(1, Math.round(input.page ?? 1));
  const empty: SellerAdminListView = {
    ready: false,
    members: [],
    total: 0,
    page,
    size,
    counts: { all: 0, active: 0, blocked: 0, withdrawn: 0, marketing: 0, today: 0, pending: 0 },
    gate,
    kakao: extras.kakao,
    popular: []
  };
  if (!(await sellerTablesReady())) return empty;
  const filter = SELLER_LIST_FILTERS.includes(input.filter ?? "all") ? (input.filter ?? "all") : "all";
  const where = filterWhere(filter, input.query ?? "");
  const db = getDb();
  const { startIso } = seoulDayStart(new Date());
  const [rows, totalRows, countRows, popular] = await Promise.all([
    db.select().from(sellerMembers).where(where).orderBy(desc(sellerMembers.createdAt)).limit(size).offset((page - 1) * size),
    db.select({ count: sql<number>`count(*)` }).from(sellerMembers).where(where),
    db.select({
      all: sql<number>`count(*)`,
      active: sql<number>`sum(case when ${sellerMembers.status} = 'active' then 1 else 0 end)`,
      blocked: sql<number>`sum(case when ${sellerMembers.status} = 'blocked' then 1 else 0 end)`,
      withdrawn: sql<number>`sum(case when ${sellerMembers.status} = 'withdrawn' then 1 else 0 end)`,
      marketing: sql<number>`sum(case when ${sellerMembers.status} = 'active' and ${sellerMembers.marketingAgreed} = 1 then 1 else 0 end)`,
      today: sql<number>`sum(case when ${sellerMembers.createdAt} >= ${startIso} then 1 else 0 end)`,
      pending: sql<number>`sum(case when ${sellerMembers.status} = 'active' and ${sellerMembers.termsAgreedAt} IS NULL then 1 else 0 end)`
    }).from(sellerMembers),
    popularKeywords(7, 12)
  ]);
  const counts = countRows[0] ?? {};
  const number = (value: unknown) => Number(value ?? 0) || 0;
  return {
    ready: true,
    members: rows.map(adminMemberOf),
    total: number(totalRows[0]?.count),
    page,
    size,
    counts: {
      all: number(counts.all),
      active: number(counts.active),
      blocked: number(counts.blocked),
      withdrawn: number(counts.withdrawn),
      marketing: number(counts.marketing),
      today: number(counts.today),
      pending: number(counts.pending)
    },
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
  return { ok: true as const, member: adminMemberOf(member) };
}

// 마케팅 수신에 동의한 이용 중 회원만(홍보용 연락처) — 동의하지 않은 회원은 넣지 않습니다.
export async function sellerMarketingWorkbook(now = new Date()) {
  const rows = await getDb().select().from(sellerMembers)
    .where(and(eq(sellerMembers.status, "active"), eq(sellerMembers.marketingAgreed, 1)))
    .orderBy(desc(sellerMembers.createdAt));
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("마케팅 수신 동의 회원");
  sheet.columns = [
    { header: "닉네임", key: "nickname", width: 16 },
    { header: "이름", key: "name", width: 12 },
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
