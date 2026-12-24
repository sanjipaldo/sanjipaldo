// 위탁셀러 아이디 회원 '비밀번호 찾기'(2026-12-24 관리자 요청 "비밀번호 초기화 하는것도 있어야 할 것 같고", 마이그레이션 없음 · 기존 데이터 변경 없음).
// - 회원이 로그인 창 '아이디·비밀번호 찾기'에서 가입한 이메일을 넣으면(API는 아이디도 받지만 화면은 이메일만), 맞는 아이디 회원(이용 중)이 있을 때만
//   그 이메일로 재설정 링크를 보냅니다(메일에 아이디가 적혀 있어 아이디 찾기도 됨). 화면에는 늘 같은 답("맞는 회원이 있으면 보냈어요")을 줍니다.
//   (가입 창이 '이 이메일로 가입한 아이디가 이미 있어요'를 알려 주므로 시간 차이로 알 수 있는 것은 더 늘지 않습니다.)
// - 링크(https://doogofood.site/account/reset#t=…)는 서명한 값: 회원 id · 지금 비밀번호(해시)의 지문 · 30분 끝 시각.
//   비밀번호가 바뀌면(이 링크 · 관리자 임시 비밀번호 · 내 정보에서 바꾸기) 지문이 달라져 그 링크는 다시 쓸 수 없습니다(한 번만).
//   토큰은 DB에 저장하지 않고, 주소의 # 뒤라 서버 기록에도 남지 않습니다(확인·바꾸기는 POST 본문으로 받음).
// - 새 비밀번호로 바꾸면 5번 틀림 잠금이 풀리고, 그 회원의 다른 로그인을 모두 끝낸 뒤 이 기기만 로그인합니다(seller-auth.route.ts).
// - 요청 수 막기: 접속 주소마다 1시간 5번 · 회원마다 1시간 메일 3통(관리자 비밀번호 초기화 메일 포함). 기록에는 수와 회원 id 앞 8자리만.
// - 관리자 '셀러 회원' → 비밀번호 초기화(2026-12-24 두 번째 요청 "임시 비밀번호 클릭하면 해당 메일로 임시 비밀번호 전송"):
//   임시 비밀번호를 만든 뒤(seller-members.ts issueTempPassword) 그 회원 이메일로 아이디·임시 비밀번호 메일을 보냅니다
//   (sendSellerTempPasswordMail · 막힌 회원·이메일 없음·메일 설정 없음·1시간 3통을 넘으면 보내지 않고 이유만 돌려줌).
//   예전 '재설정 메일 보내기'(관리자가 재설정 링크를 보냄)는 이 흐름으로 바뀌어 없앴습니다.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  SELLER_LOCAL_PROVIDER,
  SELLER_RESET_LINK_MINUTES,
  SELLER_RESET_PATH,
  cleanSellerEmail,
  cleanSellerUsername,
  sellerEmailProblem,
  sellerPasswordProblem,
  type SellerTempMailStatus,
  type SellerTempPasswordView
} from "@repo/shared/seller-account";
import { getDb } from "../_core/db";
import { env } from "../_core/env";
import { sellerMembers, type SellerMemberRow } from "../db/schema";
import { SITE_URL, escapeHtml, mailButton, mailCard, mailDocument } from "./mail-design";
import { isMailConfigured, sendServiceMail, type MailResult } from "./partner-mail";
import { hashSellerPassword, ipSlotKey, readPasswordRow, swapPasswordRecord, takeHourlySlot, type PasswordRecord } from "./seller-passwords";
import { issueTempPassword, revokeMemberSessions, type SellerAuthFailure } from "./seller-members";

export const SELLER_RESET_PER_IP_HOUR = 5;
export const SELLER_RESET_PER_MEMBER_HOUR = 3;
const RESET_IP_PREFIX = "seller_reset_ip:";
const RESET_MEMBER_PREFIX = "seller_reset_member:";
const TOKEN_MAX_LENGTH = 600;
const MEMBER_MATCH_LIMIT = 3;

/** 요청하면 늘 이 답(맞는 회원이 있든 없든) */
export const SELLER_RESET_SENT_MESSAGE =
  `입력한 정보와 맞는 아이디 회원이 있으면 가입한 이메일로 비밀번호 재설정 링크를 보냈어요. 메일이 안 보이면 스팸함도 확인해 주세요. 링크는 ${SELLER_RESET_LINK_MINUTES}분 동안 한 번만 쓸 수 있어요.`;

const failure = (status: SellerAuthFailure["status"], code: string, message: string, field?: SellerAuthFailure["field"]): SellerAuthFailure =>
  ({ ok: false, status, code, message, ...(field ? { field } : {}) });

export const RESET_FAILURES = {
  invalid: failure(400, "RESET_INVALID", "쓸 수 없는 링크예요. 로그인 창의 '아이디·비밀번호 찾기'에서 메일을 다시 받아 주세요."),
  expired: failure(400, "RESET_EXPIRED", `링크를 쓸 수 있는 시간(${SELLER_RESET_LINK_MINUTES}분)이 지났어요. 로그인 창의 '아이디·비밀번호 찾기'에서 메일을 다시 받아 주세요.`),
  used: failure(409, "RESET_USED", "이미 쓴 링크예요(비밀번호가 그 뒤에 바뀌었어요). 새 비밀번호로 로그인하거나 메일을 다시 받아 주세요."),
  blocked: failure(403, "BLOCKED", "이용이 막힌 계정이에요. 두고푸드에 문의해 주세요."),
  unavailable: failure(503, "RESET_UNAVAILABLE", "지금은 비밀번호 찾기를 쓸 수 없어요. 1:1 톡상담으로 문의해 주세요."),
  mail: failure(503, "MAIL_UNAVAILABLE", "지금은 메일을 보낼 수 없어요. 1:1 톡상담으로 문의해 주세요.")
} as const;

// 서명 열쇠: 운영에서 비밀 값(SELLER_AUTH_SECRET 또는 BETTER_AUTH_SECRET)이 없으면 쓰지 않음(누구나 아는 기본값으로 서명하지 않게)
function resetKey(): Buffer | null {
  const configured = process.env.SELLER_AUTH_SECRET?.trim() || process.env.BETTER_AUTH_SECRET?.trim();
  if (!configured && (process.env.VERCEL_ENV || process.env.NODE_ENV === "production")) return null;
  const secret = configured || env.BETTER_AUTH_SECRET;
  return secret ? createHmac("sha256", secret).update("doogo-seller-password-reset-v1").digest() : null;
}

export const sellerResetReady = () => resetKey() !== null;

/** 지금 비밀번호의 지문 — 비밀번호가 바뀌면(새 소금) 달라져 링크를 다시 못 씀 */
const fingerprintOf = (memberId: string, record: PasswordRecord) =>
  createHash("sha256").update(`${memberId}\n${record.hash}`).digest("base64url").slice(0, 22);

function sameText(first: string, second: string) {
  const a = Buffer.from(first);
  const b = Buffer.from(second);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createSellerResetToken(memberId: string, record: PasswordRecord, expiresAtMs: number): string | null {
  const key = resetKey();
  if (!key) return null;
  const payload = Buffer.from(JSON.stringify({ v: 1, m: memberId, f: fingerprintOf(memberId, record), x: Math.floor(expiresAtMs / 1000) })).toString("base64url");
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

type TokenRead = { ok: true; memberId: string; fingerprint: string; expiresAt: number } | { ok: false; reason: "invalid" | "disabled" };

function readSellerResetToken(token: unknown): TokenRead {
  const key = resetKey();
  if (!key) return { ok: false, reason: "disabled" };
  if (typeof token !== "string" || !token || token.length > TOKEN_MAX_LENGTH) return { ok: false, reason: "invalid" };
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "invalid" };
  const expected = createHmac("sha256", key).update(parts[0]).digest();
  const given = Buffer.from(parts[1], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "invalid" };
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as { v?: unknown; m?: unknown; f?: unknown; x?: unknown };
    if (payload.v !== 1 || typeof payload.m !== "string" || typeof payload.f !== "string" || typeof payload.x !== "number") return { ok: false, reason: "invalid" };
    return { ok: true, memberId: payload.m, fingerprint: payload.f, expiresAt: payload.x * 1000 };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

export const sellerResetUrl = (token: string) => `${SITE_URL}${SELLER_RESET_PATH}#t=${token}`;

type ResetTarget = { ok: true; member: SellerMemberRow; row: { value: string; record: PasswordRecord }; expiresAt: number };

async function resolveReset(token: unknown, now: Date): Promise<ResetTarget | SellerAuthFailure> {
  const read = readSellerResetToken(token);
  if (!read.ok) return read.reason === "disabled" ? RESET_FAILURES.unavailable : RESET_FAILURES.invalid;
  const member = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, read.memberId)).limit(1))[0];
  if (!member || member.provider !== SELLER_LOCAL_PROVIDER || (member.status !== "active" && member.status !== "blocked")) return RESET_FAILURES.invalid;
  if (member.status === "blocked") return RESET_FAILURES.blocked;
  const row = await readPasswordRow(member.id);
  if (!row || !sameText(fingerprintOf(member.id, row.record), read.fingerprint)) return RESET_FAILURES.used;
  if (read.expiresAt <= now.getTime()) return RESET_FAILURES.expired;
  return { ok: true, member, row, expiresAt: read.expiresAt };
}

/** 링크 화면이 처음 열릴 때: 아직 쓸 수 있는 링크인지 + 어느 아이디인지 */
export async function checkSellerPasswordReset(token: unknown, now = new Date()): Promise<{ ok: true; username: string; expiresAt: string } | SellerAuthFailure> {
  const target = await resolveReset(token, now);
  if (!target.ok) return target;
  return { ok: true, username: target.member.providerId, expiresAt: new Date(target.expiresAt).toISOString() };
}

/** 새 비밀번호로 바꾸기 — 잠금도 풀고 그 회원의 로그인을 모두 끝냄(이 기기 로그인은 라우트가 새로 만듦) */
export async function completeSellerPasswordReset(token: unknown, password: unknown, now = new Date()): Promise<{ ok: true; member: SellerMemberRow } | SellerAuthFailure> {
  const target = await resolveReset(token, now);
  if (!target.ok) return target;
  const next = String(password ?? "");
  const problem = sellerPasswordProblem(next, target.member.providerId);
  if (problem) return failure(400, "INVALID_INPUT", problem, "password");
  const at = now.toISOString();
  const record: PasswordRecord = { hash: await hashSellerPassword(next), updatedAt: at, failed: 0, lockedUntil: null, temp: false };
  // 같은 링크를 두 창에서 동시에 눌러도 한 번만: 읽은 값 그대로일 때만 바꿈. 그사이 로그인 실패 수만 바뀌었으면(비밀번호는 그대로) 한 번 더.
  let row = target.row;
  for (let attempt = 0; !(await swapPasswordRecord(target.member.id, row.value, record)); attempt += 1) {
    const again = await readPasswordRow(target.member.id);
    if (attempt >= 2 || !again || again.record.hash !== row.record.hash) return RESET_FAILURES.used;
    row = again;
  }
  await revokeMemberSessions(target.member.id);
  await getDb().update(sellerMembers)
    .set({ loginCount: sql`${sellerMembers.loginCount} + 1`, lastLoginAt: at, updatedAt: at })
    .where(eq(sellerMembers.id, target.member.id));
  const fresh = (await getDb().select().from(sellerMembers).where(eq(sellerMembers.id, target.member.id)).limit(1))[0] ?? target.member;
  console.info(`[seller-members] password reset ${JSON.stringify({ member: target.member.id.slice(0, 8) })}`);
  return { ok: true, member: fresh };
}

// 메일 ─────────────────────────────────────────────

const seoulClock = (iso: string) =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

function lines(items: string[]) {
  return items.map((item, index) => `<p style="margin:${index === 0 ? 0 : 10}px 0 0;font-size:15.5px;line-height:1.65;color:#333d4b;word-break:keep-all">${item}</p>`).join("");
}

export function buildSellerResetMail(input: { username: string; name: string | null; link: string; expiresAt: string }) {
  const until = seoulClock(input.expiresAt);
  const who = input.name?.trim() ? `${input.name.trim()}님` : "회원님";
  const subject = "[두고푸드] 비밀번호 재설정 링크";
  const link = escapeHtml(input.link);
  const lead = "비밀번호 찾기를 요청하셔서 재설정 링크를 보내 드려요. 아래 버튼을 눌러 새 비밀번호를 직접 정해 주세요.";
  const html = mailDocument({
    subject,
    preheader: `${SELLER_RESET_LINK_MINUTES}분 안에 버튼을 눌러 새 비밀번호를 정해 주세요.`,
    title: "비밀번호 재설정 🔑",
    periodLine: `아이디 ${input.username} · 두고푸드 DB센터`,
    greeting: `안녕하세요, ${who}.`,
    lead,
    top: `<tr><td class="dg-px" style="padding:22px 32px 0">${mailButton(input.link, "새 비밀번호 정하기", "#0f8f4e", "big")}
<p style="margin:10px 0 0;font-size:13.5px;line-height:1.6;color:#6b7684;text-align:center;word-break:keep-all">이 버튼은 <b>${escapeHtml(until)}</b>까지(${SELLER_RESET_LINK_MINUTES}분) 한 번만 쓸 수 있어요.</p></td></tr>`,
    cards: [
      mailCard("🪪", "내 아이디", lines([
        `아이디: <b>${escapeHtml(input.username)}</b>`,
        "새 비밀번호로 바꾸면 이 기기는 바로 로그인되고, 다른 기기의 로그인은 끝나요."
      ])),
      mailCard("🛡️", "직접 요청하지 않았다면", lines([
        "이 메일은 지워 주세요. 버튼을 누르지 않으면 비밀번호는 바뀌지 않아요.",
        "이 링크는 다른 사람에게 보내지 마세요."
      ]))
    ],
    notes: "",
    cta: `<p style="margin:0;font-size:14px;line-height:1.6;color:#6b7684;word-break:keep-all">버튼이 눌리지 않으면 아래 주소를 브라우저 주소창에 붙여 넣어 주세요.</p>
<p style="margin:8px 0 0;font-size:12.5px;line-height:1.55;word-break:break-all"><a href="${link}" style="color:#0f8f4e">${link}</a></p>`,
    autoLine: "이 메일은 두고푸드 DB센터에서 비밀번호 찾기를 요청하면 보내는 메일이에요.",
    replyLine: "궁금한 점이 있으면 이 메일에 답장하거나 1:1 톡상담으로 문의해 주세요."
  });
  const text = [
    `안녕하세요, ${who}.`,
    "",
    "비밀번호 찾기를 요청하셔서 재설정 링크를 보내 드려요.",
    `아이디: ${input.username}`,
    "",
    "아래 주소에서 새 비밀번호를 정해 주세요.",
    input.link,
    `(${until}까지 · ${SELLER_RESET_LINK_MINUTES}분 동안 한 번만 쓸 수 있어요)`,
    "",
    "직접 요청하지 않았다면 이 메일은 지워 주세요. 링크를 누르지 않으면 비밀번호는 바뀌지 않아요.",
    "",
    "(주) 두고홀딩스 · DOOGO FOOD · doogofood.site"
  ].join("\n");
  return { subject, html, text };
}

async function mailResetLink(member: SellerMemberRow, now: Date): Promise<{ result: MailResult | "no-record"; expiresAt: string }> {
  const expiresAt = new Date(now.getTime() + SELLER_RESET_LINK_MINUTES * 60_000).toISOString();
  const row = await readPasswordRow(member.id);
  const token = row ? createSellerResetToken(member.id, row.record, Date.parse(expiresAt)) : null;
  if (!row || !token || !member.email) return { result: "no-record", expiresAt };
  const mail = buildSellerResetMail({ username: member.providerId, name: member.name, link: sellerResetUrl(token), expiresAt });
  const result = await sendServiceMail({ to: [member.email], subject: mail.subject, html: mail.html, text: mail.text });
  return { result, expiresAt };
}

const memberSlot = (memberId: string, now: Date) => takeHourlySlot(`${RESET_MEMBER_PREFIX}${memberId}`, SELLER_RESET_PER_MEMBER_HOUR, now.getTime());

/** 로그인 창 '아이디·비밀번호 찾기' — 맞는 회원이 있을 때만 메일, 답은 늘 같음 */
export async function requestSellerPasswordReset(input: { username?: unknown; email?: unknown }, ip: string | null, now = new Date()): Promise<{ ok: true; message: string } | SellerAuthFailure> {
  const email = cleanSellerEmail(input.email);
  const emailProblem = sellerEmailProblem(email);
  if (emailProblem) return failure(400, "INVALID_INPUT", email ? emailProblem : "가입한 이메일을 써 주세요.", "email");
  if (!sellerResetReady()) return RESET_FAILURES.unavailable;
  if (!isMailConfigured()) return RESET_FAILURES.mail;
  if (ip && !(await takeHourlySlot(ipSlotKey(RESET_IP_PREFIX, ip), SELLER_RESET_PER_IP_HOUR, now.getTime()))) {
    return failure(429, "TOO_MANY_REQUESTS", "비밀번호 찾기를 너무 여러 번 했어요. 1시간쯤 뒤에 다시 해 주세요.");
  }
  const username = cleanSellerUsername(input.username);
  const conditions = [
    eq(sellerMembers.provider, SELLER_LOCAL_PROVIDER),
    eq(sellerMembers.status, "active"),
    sql`lower(${sellerMembers.email}) = ${email}`,
    ...(username ? [eq(sellerMembers.providerId, username)] : [])
  ];
  const members = await getDb().select().from(sellerMembers).where(and(...conditions)).limit(MEMBER_MATCH_LIMIT);
  const counts = { matched: members.length, sent: 0, limited: 0, failed: 0 };
  for (const member of members) {
    if (!(await memberSlot(member.id, now))) {
      counts.limited += 1;
      continue;
    }
    const { result } = await mailResetLink(member, now);
    if (result === "sent") counts.sent += 1;
    else counts.failed += 1;
  }
  console.info(`[seller-members] password reset request ${JSON.stringify({ ...counts, withUsername: Boolean(username) })}`);
  return { ok: true, message: SELLER_RESET_SENT_MESSAGE };
}

// 관리자 비밀번호 초기화 → 임시 비밀번호 메일 ─────────────────────────────

/** 로그인 창을 바로 여는 주소(SellerAuthHost가 #seller-open=login을 읽어 로그인 창을 엶) */
export const SELLER_LOGIN_URL = `${SITE_URL}/#seller-open=login`;

export function buildSellerTempPasswordMail(input: { username: string; name: string | null; password: string }) {
  const who = input.name?.trim() ? `${input.name.trim()}님` : "회원님";
  const subject = "[두고푸드] 임시 비밀번호 안내";
  const box = `<tr><td class="dg-px" style="padding:22px 32px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3faf5;border:1px solid #cfe9d8;border-radius:14px">
<tr><td style="padding:18px 20px 6px;font-size:13.5px;line-height:1.5;color:#4e5968;font-weight:700">아이디</td></tr>
<tr><td style="padding:0 20px 12px;font-size:20px;line-height:1.4;color:#191f28;font-weight:800;word-break:break-all">${escapeHtml(input.username)}</td></tr>
<tr><td style="padding:4px 20px 6px;font-size:13.5px;line-height:1.5;color:#4e5968;font-weight:700;border-top:1px solid #dcefe3">임시 비밀번호</td></tr>
<tr><td style="padding:0 20px 18px"><span class="dg-big" style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:30px;line-height:1.3;color:#0f8f4e;font-weight:800;letter-spacing:2px;word-break:break-all">${escapeHtml(input.password)}</span></td></tr>
</table>
<div style="margin:18px 0 0">${mailButton(SELLER_LOGIN_URL, "두고푸드 DB센터에서 로그인하기", "#0f8f4e", "big")}</div>
<p style="margin:10px 0 0;font-size:13.5px;line-height:1.6;color:#6b7684;text-align:center;word-break:keep-all">로그인하면 <b>새 비밀번호를 정하는 창</b>이 떠요. 직접 정한 비밀번호로 바꿔 주세요.</p></td></tr>`;
  const html = mailDocument({
    subject,
    preheader: "아이디와 임시 비밀번호로 로그인한 뒤 새 비밀번호를 정해 주세요.",
    title: "임시 비밀번호 안내 🔑",
    periodLine: `아이디 ${input.username} · 두고푸드 DB센터`,
    greeting: `안녕하세요, ${who}.`,
    lead: "두고푸드 담당자가 비밀번호를 초기화해 임시 비밀번호를 보내 드려요. 예전 비밀번호로는 더 이상 로그인할 수 없어요.",
    top: box,
    cards: [
      mailCard("🔐", "로그인한 뒤 바로 바꿔 주세요", lines([
        "임시 비밀번호로 로그인하면 새 비밀번호를 정하는 창이 떠요.",
        "새 비밀번호로 바꾸기 전에는 이 창을 닫을 수 없어요."
      ])),
      mailCard("🛡️", "다른 사람에게 알려 주지 마세요", lines([
        "임시 비밀번호는 이 메일에만 적혀 있어요. 다른 사람에게 보내지 마세요.",
        "직접 요청하지 않았다면 1:1 톡상담으로 두고푸드에 알려 주세요."
      ]))
    ],
    notes: "",
    cta: `<p style="margin:0;font-size:14px;line-height:1.6;color:#6b7684;word-break:keep-all">버튼이 눌리지 않으면 아래 주소를 브라우저 주소창에 붙여 넣어 주세요.</p>
<p style="margin:8px 0 0;font-size:12.5px;line-height:1.55;word-break:break-all"><a href="${escapeHtml(SELLER_LOGIN_URL)}" style="color:#0f8f4e">${escapeHtml(SELLER_LOGIN_URL)}</a></p>`,
    autoLine: "이 메일은 두고푸드 담당자가 비밀번호를 초기화하면 보내는 메일이에요.",
    replyLine: "궁금한 점이 있으면 이 메일에 답장하거나 1:1 톡상담으로 문의해 주세요."
  });
  const text = [
    `안녕하세요, ${who}.`,
    "",
    "두고푸드 담당자가 비밀번호를 초기화해 임시 비밀번호를 보내 드려요.",
    `아이디: ${input.username}`,
    `임시 비밀번호: ${input.password}`,
    "",
    "아래 주소에서 위 아이디와 임시 비밀번호로 로그인해 주세요.",
    SELLER_LOGIN_URL,
    "로그인하면 새 비밀번호를 정하는 창이 떠요. 직접 정한 비밀번호로 바꿔 주세요.",
    "",
    "임시 비밀번호는 다른 사람에게 알려 주지 마세요. 직접 요청하지 않았다면 1:1 톡상담으로 알려 주세요.",
    "",
    "(주) 두고홀딩스 · DOOGO FOOD · doogofood.site"
  ].join("\n");
  return { subject, html, text };
}

/**
 * 관리자 '비밀번호 초기화'로 만든 임시 비밀번호를 그 회원 이메일로 보냅니다(보내지 못해도 임시 비밀번호는 그대로 — 관리자가 직접 알려 줄 수 있게).
 * 막힌 회원에게는 보내지 않고(풀어 준 뒤 다시 초기화), 비밀번호 찾기 메일과 같은 회원마다 1시간 3통 한도를 씁니다.
 */
export async function sendSellerTempPasswordMail(
  member: Pick<SellerMemberRow, "id" | "providerId" | "name" | "email" | "status">,
  password: string,
  now = new Date()
): Promise<SellerTempMailStatus> {
  if (member.status === "blocked") return "blocked";
  const email = cleanSellerEmail(member.email);
  if (!email || sellerEmailProblem(email)) return "no-email";
  if (!isMailConfigured()) return "unconfigured";
  if (!(await memberSlot(member.id, now))) return "limited";
  const mail = buildSellerTempPasswordMail({ username: member.providerId, name: member.name, password });
  const result = await sendServiceMail({ to: [email], subject: mail.subject, html: mail.html, text: mail.text });
  return result === "sent" ? "sent" : "failed";
}

/**
 * 관리자 '셀러 회원' → 비밀번호 초기화: 임시 비밀번호(그 회원의 로그인은 모두 끝남) → 회원 이메일로 메일 → 서버 기록.
 * 메일이 나가지 않아도 임시 비밀번호는 응답에 한 번만 담아 관리자가 직접(CS 메시지) 알려 줄 수 있게 합니다.
 * 기록에는 회원 id 앞 8자리·누가·메일 결과만(비밀번호·이메일은 남기지 않음).
 */
export async function resetSellerPasswordByAdmin(memberId: string, by: string, now = new Date()): Promise<{ ok: true; view: SellerTempPasswordView } | { ok: false; status: 400 | 404; message: string }> {
  const issued = await issueTempPassword(memberId, now);
  if (!issued.ok) return issued;
  let status: SellerTempMailStatus;
  try {
    status = await sendSellerTempPasswordMail(issued.member, issued.password, now);
  } catch (error) {
    console.warn(`[seller-members] temp password mail failed ${error instanceof Error ? error.message : String(error)}`);
    status = "failed";
  }
  console.info(`[seller-members] temp password ${JSON.stringify({ member: issued.member.id.slice(0, 8), by, mail: status })}`);
  const email = cleanSellerEmail(issued.member.email);
  return { ok: true, view: { username: issued.username, password: issued.password, mail: { status, email: email && !sellerEmailProblem(email) ? email : null } } };
}
