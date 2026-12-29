// 공급사 입점 시스템화(2026-12-17 관리자 요청 "공급사가 점점 많아져 한 사람이 운영할 수 있게 시스템화"):
// ① 입점 승인 → 공급사 메일로 '두고푸드 입점 축하' + 아이디·비밀번호를 직접 만드는 링크(14일, 다시 보내면 예전 링크는 막힘)
//    링크 = https://doogofood.site/supplier/join#t=<토큰>(# 뒤라 서버 기록에 남지 않음) — 토큰 = base64url(JSON {v, s 공급사 id, n 1회용 값, x 만료}) + "." + HMAC
//    열쇠는 BETTER_AUTH_SECRET에서 이 용도로만 만든 값(운영에서 그 값이 없으면 링크를 만들지 않음 — settlement-download.ts와 같은 규칙)
// ② 공급사가 만든 아이디·비밀번호 = 공급사 센터 로그인 계정(createSupplierAccount 그대로 — 관리자 공급사 관리에도 바로 보임)
// ③ 처음 로그인하면 입점 정보를 모두 받음(글자 칸 + 사업자등록증·통장 사본 사진). 사업자등록번호·정산 계좌는 원래 자리
//    (suppliers.businessNumber · 거래명세서 입금 계좌)에, 대표자·사업장 주소는 공급사 관리 칸에, 나머지는 키-값 저장소에 둡니다.
//    서류 사진은 비공개 저장소(private_file_storage — Vercel은 비공개 Blob)에 두고 공개 주소를 만들지 않습니다.
//    볼 때마다 서버가 로그인(관리자 또는 그 공급사)을 확인하고 사진 내용을 직접 보냅니다(캐시 안 함).
// ④ 사용법 둘러보기를 끝낸 때(tourDoneAt) — 다른 기기에서 다시 뜨지 않게
// ⑤ 2026-12-29 관리자 요청 "입점 URL에서 아이디·비밀번호 + 정산 계좌·은행·세금계산서 이메일 + 사업자등록증·통장 사본까지 다 넣어야 입점,
//    MD가 '공급사 계약서 전달'을 누르면 메일 · 가입 뒤 로그인하면 적은 정보가 자동으로 채워지고 계약서에 서명해야 최종 승인":
//    가입 링크 화면이 ③의 정보·서류를 아이디를 만들기 전에 모두 받습니다(서류는 토큰으로 따로 올림 `uploadJoinDocument`).
//    가입하면 정보는 원래 자리에 바로 저장하고 prefilledAt을 적어, 첫 로그인에 '맞는지 확인'(confirmedAt) → 공급 계약서 서명 → 튜토리얼.
//    메일은 '공급사 계약서 전달'(계약 조건 한눈에 + 가입 링크) — 계약서 자체는 로그인한 뒤 서명 화면에서 모두 읽고 서명합니다.
// 저장 자리(마이그레이션 없음): baljuora_sync_store "supplier_invite:<공급사 id>" · "supplier_onboarding:<공급사 id>"
// 로그(console)에는 이메일·토큰·계좌·사업자등록번호를 남기지 않습니다.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  SUPPLIER_DOC_KINDS,
  SUPPLIER_DOC_LABELS,
  SUPPLIER_INFO_FIELDS,
  SUPPLIER_JOIN_LINK_DAYS,
  checkOnboardingField,
  cleanOnboardingInfo,
  emptyOnboardingInfo,
  joinPasswordProblem,
  joinUsernameProblem,
  maskEmail,
  onboardingMissing,
  sniffImageType,
  supplierDocProblem,
  type SupplierDocKind,
  type SupplierDocView,
  type SupplierInfoField,
  type SupplierJoinPrefill,
  type SupplierJoinView,
  type SupplierOnboardingInfo,
  type SupplierOnboardingView
} from "@repo/shared/supplier-onboarding";
import { isValidBusinessNumber, maskedBankLabel, parseBusinessNumber, parseRequiredBankAccount, profileChangeSummary, type SupplierProfileChange, type SupplierProfileField } from "@repo/shared/supplier-profile";
import type { SupplierBankAccount } from "@repo/shared/supplier-invoice";
import { supplyContractKeyLines, supplyContractTermsOf, type SupplyContractTerms } from "@repo/shared/supply-contract";
import { DatabaseError, getDb } from "../_core/db";
import { env } from "../_core/env";
import { baljuoraSyncStore, supplierAccounts, suppliers, user } from "../db/schema";
import { getHometaxSettings } from "./baljuora-sales";
import { mailButton, mailCard, mailDocument, SITE_URL } from "./mail-design";
import { sendServiceMail } from "./partner-mail";
import { privateFilePut, privateFileRead, StorageError } from "./private_file_storage";
import { createSupplierAccount, type SupplierContext } from "./supplier-portal";
import { getSupplierBankAccount, saveSupplierBankAccount } from "./supplier-invoice";
import { inviteView, readInvite, readInvites, writeInvite, type InviteRecord } from "./supplier-invite-store";
import { recordProfileChange } from "./supplier-profile";
import { effectiveSettlementFor, loadSettlementDirectory } from "./supplier-settlement";

const ONBOARDING_PREFIX = "supplier_onboarding:";

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

type DocRecord = { fileId: string; name: string; type: string; size: number; uploadedAt: string };
type OnboardingRecord = {
  info?: Partial<SupplierOnboardingInfo>;
  docs?: Partial<Record<SupplierDocKind, DocRecord>>;
  /** 입점 축하 메일로 아이디를 만든 공급사 → 입점 정보를 다 낼 때까지 닫을 수 없는 창 */
  required?: boolean;
  joinedAt?: string | null;
  submittedAt?: string | null;
  updatedAt?: string | null;
  tourDoneAt?: string | null;
  /** 가입 링크 화면에서 입점 정보를 모두 받은 때(2026-12-29~) — 첫 로그인에 '맞는지 확인' 창을 띄움 */
  prefilledAt?: string | null;
  /** 공급사가 로그인해서 입점 정보를 확인·저장한 때(첫 로그인 창 · 내 정보) */
  confirmedAt?: string | null;
};

// ── 키-값 저장소 ─────────────────────────────────────────────────────
async function readJson<T>(key: string): Promise<T | null> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1))[0];
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as T : null;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown) {
  const text = JSON.stringify(value);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

async function readMany<T>(prefix: string, ids: string[]) {
  const result = new Map<string, T>();
  if (ids.length === 0) return result;
  const keys = ids.map((id) => `${prefix}${id}`);
  for (let index = 0; index < keys.length; index += 200) {
    const rows = await getDb().select().from(baljuoraSyncStore).where(inArray(baljuoraSyncStore.key, keys.slice(index, index + 200)));
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.value) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) result.set(row.key.slice(prefix.length), parsed as T);
      } catch {
        // 깨진 기록은 없는 것으로
      }
    }
  }
  return result;
}

const readOnboarding = async (supplierId: string) => (await readJson<OnboardingRecord>(`${ONBOARDING_PREFIX}${supplierId}`)) ?? {};
const writeOnboarding = (supplierId: string, record: OnboardingRecord) => writeJson(`${ONBOARDING_PREFIX}${supplierId}`, record);

// ── 서명 링크 ────────────────────────────────────────────────────────
function joinKey(): Buffer | null {
  const configured = process.env.BETTER_AUTH_SECRET?.trim();
  if (!configured && (process.env.VERCEL_ENV || process.env.NODE_ENV === "production")) return null;
  const secret = configured || env.BETTER_AUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update("doogo-supplier-join-v1").digest();
}

export function supplierJoinEnabled() {
  return joinKey() !== null;
}

function createJoinToken(supplierId: string, nonce: string, expiresAtMs: number) {
  const key = joinKey();
  if (!key) return null;
  const payload = Buffer.from(JSON.stringify({ v: 1, s: supplierId, n: nonce, x: Math.floor(expiresAtMs / 1000) })).toString("base64url");
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

type TokenRead = { ok: true; supplierId: string; nonce: string; expiresAt: number } | { ok: false; reason: "invalid" | "disabled" };

function readJoinToken(token: unknown): TokenRead {
  const key = joinKey();
  if (!key) return { ok: false, reason: "disabled" };
  if (typeof token !== "string" || token.length > 600) return { ok: false, reason: "invalid" };
  const parts = token.trim().split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "invalid" };
  const expected = createHmac("sha256", key).update(parts[0]).digest();
  const given = Buffer.from(parts[1], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "invalid" };
  try {
    const data = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as { v?: unknown; s?: unknown; n?: unknown; x?: unknown };
    if (data.v !== 1 || typeof data.s !== "string" || typeof data.n !== "string" || typeof data.x !== "number") return { ok: false, reason: "invalid" };
    return { ok: true, supplierId: data.s, nonce: data.n, expiresAt: data.x * 1000 };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

export function supplierJoinUrl(token: string) {
  return `${SITE_URL}/supplier/join#t=${token}`;
}

// ── 공급사 계약서 전달 메일(2026-12-29 전 이름 '입점 축하 메일') ─────────────────
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

function dateText(iso: string) {
  const date = new Date(new Date(iso).getTime() + 9 * 3_600_000);
  return `${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일`;
}

function lines(items: string[]) {
  return items.map((item, index) => `<p style="margin:${index === 0 ? 0 : 10}px 0 0;font-size:15.5px;line-height:1.65;color:#333d4b;word-break:keep-all">${item}</p>`).join("");
}

/** 가입 순서(메일·가입 화면과 같은 말) */
const JOIN_STEPS = [
  "<b>1. 공급사 가입</b> — 아이디·비밀번호, 정산 받을 계좌·은행, 세금계산서 받을 이메일, 사업자 정보, 사업자등록증·통장 사본(JPG·PNG 사진, 5MB 미만 · PDF는 안 돼요)을 한 번에 적어요.",
  "<b>2. 로그인</b> — 만든 아이디·비밀번호로 로그인하면 가입 때 적은 정보가 채워져 있어요. 맞는지만 확인해 주세요.",
  "<b>3. 공급 계약서 서명</b> — 계약서를 끝까지 읽고 마우스·손가락 서명(또는 이름 입력)과 동의 문구를 쓰면 입점이 최종 승인돼요.",
  "<b>4. 튜토리얼</b> — 메뉴마다 짧은 안내가 떠요. 공급사 센터를 즐겨찾기에 꼭 넣어 두세요."
];

/**
 * '공급사 계약서 전달' 메일 — 계약 조건 한눈에 + 공급사 가입 링크(14일).
 * 계약서 전문은 로그인한 뒤 서명 화면에서 보여 주므로 메일에는 핵심 조건만 적습니다(terms가 없으면 조건 칸 없이).
 */
export function buildSupplierWelcomeMail(input: { supplierName: string; link: string; expiresAt: string; terms?: SupplyContractTerms | null }) {
  const name = escapeHtml(input.supplierName);
  const until = dateText(input.expiresAt);
  const keyLines = input.terms ? supplyContractKeyLines(input.terms) : [];
  const subject = `[두고푸드] ${input.supplierName} 대표님, 공급 계약서와 공급사 가입 안내드려요`;
  const termsCard = keyLines.length
    ? mailCard("📄", "계약 조건 한눈에", lines([
      ...keyLines.map((line) => `<b>${escapeHtml(line.label)}</b><br>${escapeHtml(line.text)}`),
      "정산 대금은 가입 때 등록한 통장으로 보내 드리고, 세금계산서는 적어 주신 이메일로 주고받아요.",
      "<span style=\"color:#6b7684\">계약서 전체 조항은 로그인한 뒤 서명 화면에서 모두 읽고 서명해요.</span>"
    ]))
    : "";
  const html = mailDocument({
    subject,
    preheader: "공급사 가입 → 로그인 → 공급 계약서 서명 순서로 입점을 마쳐 주세요.",
    title: "공급사 계약서를 전달드려요 📄",
    periodLine: `${input.supplierName} · 두고푸드 공급사 입점 안내`,
    greeting: `안녕하세요, ${input.supplierName} 대표님.`,
    lead: "두고푸드와 함께해 주셔서 감사드려요. 아래 버튼으로 공급사 가입을 마치고, 로그인해서 공급 계약서에 서명하면 입점이 최종 완료돼요.",
    top: `<tr><td class="dg-px" style="padding:22px 32px 0">${mailButton(input.link, "계약서 확인하고 가입하기", "#0f8f4e", "big")}
<p style="margin:10px 0 0;font-size:13.5px;line-height:1.6;color:#6b7684;text-align:center;word-break:keep-all">이 버튼은 <b>${until}</b>까지 쓸 수 있어요. 기간이 지나면 이 메일에 답장해 다시 보내 달라고 말씀해 주세요.</p></td></tr>`,
    cards: [
      termsCard,
      mailCard("🚀", "입점 순서", lines(JOIN_STEPS)),
      mailCard("📦", "상품 · 품절", lines([
        "상품은 <b>두고푸드 MD팀이 등록해요.</b> 새 상품은 공급사 센터 <b>신규 상품 요청</b>으로 보내 주시면 MD팀이 확인해 문제가 없으면 바로 승인하고 <b>두고푸드 도매몰</b>에 올려 드려요.",
        "품절이 나면 공급사 센터 <b>내 상품 → 품절 요청</b>을 눌러 주세요. 두고푸드가 알림을 받고 바로 품절 처리해요."
      ])),
      mailCard("💬", "소통은 카카오톡 단톡방에서", lines([
        "<b>정산 · CS · 세금계산서 · 신규 상품</b> 등은 <b>카카오톡 단톡방</b>에서 이야기해요. 단톡방 초대는 두고푸드 담당자가 보내 드려요."
      ]))
    ].filter(Boolean),
    notes: "",
    cta: `<p style="margin:0;font-size:14px;line-height:1.6;color:#6b7684;word-break:keep-all">${name} 대표님과 오래 함께하고 싶어요. 궁금한 점은 이 메일에 답장해 주세요.</p>`,
    autoLine: "이 메일은 두고푸드 담당자가 '공급사 계약서 전달'을 누를 때 보내는 메일이에요."
  });
  const text = [
    `${input.supplierName} 대표님, 두고푸드 공급 계약서와 공급사 가입 안내드려요.`,
    "",
    "아래 주소에서 공급사 가입을 마치고, 로그인해서 공급 계약서에 서명하면 입점이 최종 완료돼요.",
    input.link,
    `(${until}까지 쓸 수 있어요)`,
    ...(keyLines.length ? ["", "[계약 조건 한눈에]", ...keyLines.map((line) => `- ${line.label}: ${line.text}`), "- 계약서 전체 조항은 로그인한 뒤 서명 화면에서 모두 읽고 서명해요."] : []),
    "",
    "[입점 순서]",
    "1. 공급사 가입: 아이디·비밀번호, 정산 계좌·은행, 세금계산서 이메일, 사업자 정보, 사업자등록증·통장 사본(JPG·PNG 5MB 미만, PDF 불가)",
    "2. 로그인: 가입 때 적은 정보가 채워져 있어요. 맞는지 확인",
    "3. 공급 계약서 서명: 서명 + 동의 문구 → 입점 최종 승인",
    "4. 튜토리얼: 메뉴마다 짧은 안내 · 공급사 센터 즐겨찾기",
    "",
    "상품은 두고푸드 MD팀이 등록해요. 새 상품은 공급사 센터 '신규 상품 요청'으로 보내 주시면 MD팀이 확인해 문제가 없으면 바로 승인하고 두고푸드 도매몰에 올려 드려요.",
    "품절이 나면 '내 상품 → 품절 요청'을 눌러 주세요. 두고푸드가 알림을 받고 바로 품절 처리해요.",
    "정산·CS·세금계산서·신규 상품 등은 카카오톡 단톡방에서 이야기해요.",
    "",
    "(주) 두고홀딩스 · DOOGO FOOD · doogofood.site"
  ].join("\n");
  return { subject, html, text };
}

/** 이 공급사의 계약 조건(정산 방식 + 판매 수수료 부가세) — 공급 계약서 서명 화면과 같은 값. 못 읽으면 null(메일·가입 화면에서 조건 칸만 뺌) */
async function contractTermsFor(supplierId: string): Promise<SupplyContractTerms | null> {
  try {
    const [settlement, hometax] = await Promise.all([effectiveSettlementFor(supplierId), getHometaxSettings()]);
    return supplyContractTermsOf(settlement, hometax.commissionVatIncluded);
  } catch (error) {
    console.warn(`[supplier-join] contract terms unavailable for supplier ${supplierId.slice(0, 8)}: ${error instanceof Error ? error.name : "unknown"}`);
    return null;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function accountOf(supplierId: string) {
  return (await getDb().select({ username: supplierAccounts.username }).from(supplierAccounts).where(eq(supplierAccounts.supplierId, supplierId)).limit(1))[0] ?? null;
}

/** 공급사들의 '공급사 계약서 전달' 메일 상태(입점 신청 상세·공급사 관리 배지) */
export async function supplierInviteStates(supplierIds: string[]) {
  const [records, accounts] = await Promise.all([
    readInvites(supplierIds),
    supplierIds.length ? getDb().select({ supplierId: supplierAccounts.supplierId, username: supplierAccounts.username }).from(supplierAccounts).where(inArray(supplierAccounts.supplierId, supplierIds)) : Promise.resolve([])
  ]);
  const accountBy = new Map(accounts.map((row) => [row.supplierId, row]));
  return new Map(supplierIds.map((id) => [id, inviteView(records.get(id) ?? null, accountBy.get(id) ?? null)]));
}

/**
 * '공급사 계약서 전달' 메일(계약 조건 + 공급사 가입 링크, 2026-12-29 전 이름 '입점 축하 메일') 보내기 · 다시 보내기. 다시 보내면 예전 링크는 막힙니다.
 * 이미 공급사 센터 계정이 있으면 409(아이디를 다시 만들 수 없음 — 비밀번호는 공급사 관리에서 바꿈).
 * 메일을 보내지 못해도 링크는 만들어 두고 돌려줍니다(관리자가 카카오톡으로 보낼 수 있게).
 */
export async function sendSupplierInvite(supplierId: string, input: { email?: string | null; requestId?: string | null; fallbackEmail?: string | null }, sentBy: string | null) {
  const db = getDb();
  const supplier = (await db.select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1))[0];
  if (!supplier) fail("공급사를 찾을 수 없어요.", 404);
  if (!supplier.isActive) fail("사용 중지된 공급사에는 보낼 수 없어요. 공급사 관리에서 사용 중으로 바꿔 주세요.");
  const account = await accountOf(supplierId);
  if (account) fail(`이미 공급사 센터 계정(아이디 ${account.username})이 있어요. 비밀번호를 잊었으면 공급사 관리에서 새 비밀번호를 정해 주세요.`, 409);
  const email = String(input.email ?? "").trim().toLowerCase() || String(input.fallbackEmail ?? "").trim().toLowerCase() || String(supplier.email ?? "").trim().toLowerCase();
  if (!email) fail("받는 이메일 주소를 써 주세요.");
  if (!EMAIL_PATTERN.test(email) || email.length > 160) fail("이메일 주소를 다시 확인해 주세요.");
  if (!supplierJoinEnabled()) fail("링크 서명 열쇠가 설정되지 않아 보낼 수 없어요. 개발자에게 알려 주세요.", 503);

  const previous = await readInvite(supplierId);
  const now = Date.now();
  const expiresAtMs = now + SUPPLIER_JOIN_LINK_DAYS * 86_400_000;
  const nonce = randomBytes(12).toString("base64url");
  const token = createJoinToken(supplierId, nonce, expiresAtMs);
  if (!token) fail("링크를 만들지 못했어요.", 503);
  const link = supplierJoinUrl(token);
  const expiresAt = new Date(Math.floor(expiresAtMs / 1000) * 1000).toISOString();
  // 먼저 저장(새 링크가 유효해지고 예전 링크는 막힘) → 보내기 → 결과 저장
  const record: InviteRecord = {
    nonce,
    email,
    sentAt: new Date(now).toISOString(),
    sentBy: sentBy ? sentBy.slice(0, 120) : null,
    expiresAt,
    mail: "skipped",
    count: (previous?.count ?? 0) + 1,
    requestId: input.requestId ?? previous?.requestId ?? null,
    usedAt: null,
    username: null
  };
  await writeInvite(supplierId, record);
  const message = buildSupplierWelcomeMail({ supplierName: supplier.name, link, expiresAt, terms: await contractTermsFor(supplierId) });
  record.mail = await sendServiceMail({ to: [email], subject: message.subject, html: message.html, text: message.text });
  await writeInvite(supplierId, record);
  // 공급사 이메일 칸이 비어 있으면 보낸 주소로 채움(덮어쓰지 않음)
  if (!supplier.email?.trim()) await db.update(suppliers).set({ email, updatedAt: new Date().toISOString() }).where(eq(suppliers.id, supplierId));
  console.info(`[supplier-join] invite ${record.mail} for supplier ${supplierId.slice(0, 8)} (count ${record.count})`);
  return { invite: inviteView(record, null), link, mail: record.mail };
}

type JoinState =
  | { status: "ok"; supplierId: string; supplier: SupplierRow; invite: InviteRecord }
  | { status: "used"; supplier: SupplierRow; username: string | null }
  | { status: "expired" | "replaced" | "invalid" | "disabled" | "stopped" };

/** 가입 링크가 지금 쓸 수 있는지(가벼운 읽기 — 화면 정보·서류 올리기·가입이 함께 씀) */
async function joinStateOf(token: unknown): Promise<JoinState> {
  const read = readJoinToken(token);
  if (!read.ok) return { status: read.reason };
  const supplier = (await getDb().select().from(suppliers).where(eq(suppliers.id, read.supplierId)).limit(1))[0];
  if (!supplier) return { status: "invalid" };
  const [invite, account] = await Promise.all([readInvite(read.supplierId), accountOf(read.supplierId)]);
  if (account) return { status: "used", supplier, username: invite?.nonce === read.nonce ? account.username : null };
  if (!invite || invite.nonce !== read.nonce) return { status: invite ? "replaced" : "invalid" };
  if (read.expiresAt < Date.now()) return { status: "expired" };
  if (!supplier.isActive) return { status: "stopped" };
  return { status: "ok", supplierId: read.supplierId, supplier, invite };
}

/** 쓸 수 있는 링크만 통과(아니면 화면에 보일 까닭으로 실패) */
async function openJoin(token: unknown) {
  const state = await joinStateOf(token);
  if (state.status === "used") fail("이미 가입했어요. 로그인 화면에서 만든 아이디로 로그인해 주세요.", 409);
  if (state.status === "expired") fail("링크 기간이 지났어요. 두고푸드에 다시 보내 달라고 말씀해 주세요.", 409);
  if (state.status === "replaced") fail("새 링크를 보내 드렸어요. 가장 최근에 받은 메일의 버튼을 눌러 주세요.", 409);
  if (state.status === "stopped") fail("거래가 멈춘 공급사예요. 두고푸드에 문의해 주세요.", 403);
  if (state.status !== "ok") fail("링크가 올바르지 않아요. 메일의 버튼을 다시 눌러 주세요.", 404);
  return state;
}

/**
 * 가입 화면 1단계 '다음'(2026-12-29): 정한 아이디를 쓸 수 있는지 — 입점 정보를 다 적은 뒤 마지막에 막히지 않게 먼저 알려 줌.
 * 쓸 수 있는 가입 링크가 있어야 물을 수 있고, 마지막 가입(`completeSupplierJoin`)이 같은 확인을 한 번 더 합니다.
 */
export async function checkJoinUsername(token: unknown, raw: unknown) {
  await openJoin(token);
  const username = String(raw ?? "").trim().toLowerCase();
  const problem = joinUsernameProblem(username);
  if (problem) return { username, available: false, message: problem };
  const taken = await getDb().select({ id: user.id }).from(user).where(eq(user.username, username)).limit(1);
  if (taken[0]) return { username, available: false, message: `'${username}'는 이미 쓰고 있는 아이디예요. 다른 아이디를 정해 주세요.` };
  return { username, available: true, message: null };
}

/** 가입 링크로 어느 공급사인지(쓸 수 있는 링크만) — 가입 화면 계약서 미리 보기가 씀 */
export async function joinSupplierOf(token: unknown) {
  const join = await openJoin(token);
  return { supplierId: join.supplierId, supplierName: join.supplier.name };
}

/**
 * 가입 화면에 미리 채울 값 — 입점 신청·공급사 관리에 이미 있는 사업자 정보와 받은 메일 주소(세금계산서 이메일).
 * 정산 계좌는 공개 링크라 미리 채우지 않습니다(공급사가 직접 적음).
 */
function joinPrefill(supplier: SupplierRow, record: OnboardingRecord, inviteEmail: string): SupplierJoinPrefill {
  const info = infoFrom(record, supplier);
  const phone = supplier.phone?.trim() ?? "";
  if (phone) {
    const mobile = checkOnboardingField("mobile", phone);
    if (!mobile.error && !info.mobile) info.mobile = mobile.value;
    else if (mobile.error && !info.csPhone) {
      const cs = checkOnboardingField("csPhone", phone);
      if (!cs.error) info.csPhone = cs.value;
    }
  }
  if (!info.taxEmail) {
    const email = checkOnboardingField("taxEmail", inviteEmail || supplier.email || "");
    if (!email.error) info.taxEmail = email.value;
  }
  return { info, businessNumber: supplier.businessNumber?.trim() || "" };
}

/** 가입 화면: 링크가 쓸 수 있는지 + 이미 올린 서류 + 미리 채울 값 + 계약 조건 */
export async function getSupplierJoin(token: unknown): Promise<SupplierJoinView> {
  const state = await joinStateOf(token);
  if (state.status === "used") return { status: "used", supplierName: state.supplier.name, username: state.username };
  if (state.status !== "ok") return { status: state.status };
  const [record, terms] = await Promise.all([readOnboarding(state.supplierId), contractTermsFor(state.supplierId)]);
  return {
    status: "ok",
    supplierName: state.supplier.name,
    expiresAt: state.invite.expiresAt,
    emailHint: maskEmail(state.invite.email),
    suggestion: suggestUsername(state.invite.email),
    docs: docsView(record),
    prefill: joinPrefill(state.supplier, record, state.invite.email),
    terms
  };
}

function suggestUsername(email: string) {
  const local = email.split("@")[0]?.toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 30) ?? "";
  return local.length >= 3 ? local : "";
}

type BankInput = NonNullable<ReturnType<typeof parseRequiredBankAccount>["value"]>;

/** 공급사 관리 칸에 옮길 값(사업자등록번호·대표자·주소는 새 값으로, 담당자 연락처·이메일은 비어 있을 때만) */
function supplierPatchFor(supplier: SupplierRow, info: SupplierOnboardingInfo, businessNumber: string) {
  const patch: Partial<typeof suppliers.$inferInsert> = {};
  if ((supplier.businessNumber?.trim() || null) !== businessNumber) patch.businessNumber = businessNumber;
  if ((supplier.representative?.trim() || "") !== info.representative) patch.representative = info.representative;
  if ((supplier.address?.trim() || "") !== info.address) patch.address = info.address;
  if (!supplier.phone?.trim()) patch.phone = info.mobile;
  if (!supplier.email?.trim()) patch.email = info.taxEmail;
  return patch;
}

/** 바뀐 칸(관리자 '공급사 정보 변경' 알림 — 계좌는 끝 4자리만) */
function onboardingChanges(input: { supplier: SupplierRow; record: OnboardingRecord; beforeBank: SupplierBankAccount | null; info: SupplierOnboardingInfo; businessNumber: string; bank: BankInput }) {
  const beforeInfo = infoFrom(input.record, input.supplier);
  const payoutChange = profileChangeSummary({ businessNumber: input.supplier.businessNumber?.trim() || null, bank: input.beforeBank }, { businessNumber: input.businessNumber, bank: input.bank });
  const fields: SupplierProfileField[] = [...payoutChange.fields];
  const summary = { ...payoutChange.summary } as Record<string, { before: string | null; after: string | null }>;
  for (const field of SUPPLIER_INFO_FIELDS) {
    if ((beforeInfo[field] || "") === (input.info[field] || "")) continue;
    fields.push(field);
    summary[field] = { before: beforeInfo[field] || null, after: input.info[field] || null };
  }
  return { fields, summary: summary as SupplierProfileChange["summary"], bankChanged: payoutChange.fields.includes("bank") };
}

/** 입점 정보 글자 칸 + 사업자등록번호 + 정산 계좌 확인(가입 · 첫 로그인 창 · 내 정보 같은 규칙) */
function checkOnboardingInput(input: Record<string, unknown>) {
  const cleaned = cleanOnboardingInfo(input as Partial<Record<SupplierInfoField, unknown>>);
  const number = parseBusinessNumber(input.businessNumber);
  const bank = parseRequiredBankAccount(input);
  const firstError = Object.values(cleaned.errors)[0] ?? number.error ?? bank.error;
  if (firstError || !number.value || !bank.value) fail(firstError ?? "입점 정보를 확인해 주세요.");
  return { info: cleaned.value, businessNumber: number.value, bank: bank.value };
}

function failMissingDocs(record: OnboardingRecord) {
  const missingDocs = SUPPLIER_DOC_KINDS.filter((kind) => !record.docs?.[kind]?.fileId);
  if (missingDocs.length > 0) fail(`${missingDocs.map((kind) => SUPPLIER_DOC_LABELS[kind]).join("·")} 사진을 올려 주세요.`);
}

/**
 * 공급사 가입 → 공급사 센터 계정. 2026-12-29부터 아이디·비밀번호와 함께 입점 정보(글자 칸 + 사업자등록번호 + 정산 계좌)를 받고,
 * 서류 사진 두 장이 먼저 올라와 있어야 합니다 — 모두 확인한 뒤에만 계정을 만듭니다.
 * 계정을 만든 뒤 정보는 원래 자리에 저장하고(prefilledAt), 첫 로그인에 '맞는지 확인' → 공급 계약서 서명으로 이어집니다.
 */
export async function completeSupplierJoin(input: Record<string, unknown>) {
  const join = await openJoin(input.token);
  const supplierId = join.supplierId;
  const username = String(input.username ?? "").trim().toLowerCase();
  const password = String(input.password ?? "");
  const usernameError = joinUsernameProblem(username);
  if (usernameError) fail(usernameError);
  const passwordError = joinPasswordProblem(password, username);
  if (passwordError) fail(passwordError);
  // 예전 화면(아이디·비밀번호만 보냄)이 열려 있던 경우
  const sentInfo = [...SUPPLIER_INFO_FIELDS, "businessNumber", "bankName", "accountNumber", "accountHolder"].some((field) => typeof input[field] === "string" && String(input[field]).trim());
  if (!sentInfo) fail("화면을 새로 고친 뒤 입점 정보(사업자 정보·연락처·정산 계좌)까지 적어 주세요.");
  const checked = checkOnboardingInput(input);
  const [record, beforeBank] = await Promise.all([readOnboarding(supplierId), getSupplierBankAccount(supplierId)]);
  failMissingDocs(record);

  const settlement = (await loadSettlementDirectory()).byId.get(supplierId);
  const account = await createSupplierAccount(supplierId, {
    username,
    password,
    commissionRate: settlement?.commissionRate ?? null,
    settlementCycle: settlement?.cycle
  });
  const now = new Date().toISOString();
  const changes = onboardingChanges({ supplier: join.supplier, record, beforeBank, info: checked.info, businessNumber: checked.businessNumber, bank: checked.bank });
  // 가입 때 올린 서류도 관리자 '공급사 정보 변경' 알림에(첫 로그인 창에서 올릴 때와 같게)
  const docFields = SUPPLIER_DOC_KINDS.filter((kind) => record.docs?.[kind]?.fileId);
  const changeFields: SupplierProfileField[] = [...changes.fields, ...docFields];
  const changeSummary = { ...changes.summary, ...Object.fromEntries(docFields.map((kind) => [kind, { before: null, after: "가입 때 올림" }])) } as SupplierProfileChange["summary"];
  await writeOnboarding(supplierId, { ...record, info: checked.info, required: true, joinedAt: now, submittedAt: now, updatedAt: now, prefilledAt: now, confirmedAt: null });
  await writeInvite(supplierId, { ...join.invite, usedAt: now, username: account.username });
  // 공급사 관리 칸 · 정산 계좌 — 못 저장해도 가입은 끝난 것으로(첫 로그인 창이 빠진 칸을 다시 받음)
  const patch = supplierPatchFor(join.supplier, checked.info, checked.businessNumber);
  const saved = await Promise.allSettled([
    Object.keys(patch).length > 0 ? getDb().update(suppliers).set({ ...patch, updatedAt: now }).where(eq(suppliers.id, supplierId)) : Promise.resolve(),
    changes.bankChanged ? saveSupplierBankAccount(supplierId, checked.bank, `공급사 ${account.username}`) : Promise.resolve(),
    changeFields.length > 0 ? recordProfileChange({ supplierId, supplierName: join.supplier.name, changedBy: account.username, fields: changeFields, summary: changeSummary }) : Promise.resolve()
  ]);
  const failed = saved.filter((result) => result.status === "rejected").length;
  if (failed > 0) console.error(`[supplier-join] ${failed} join step(s) failed to save for supplier ${supplierId.slice(0, 8)}`);
  console.info(`[supplier-join] account created by supplier ${supplierId.slice(0, 8)} with onboarding info (${changeFields.length} fields)`);
  return { username: account.username, supplierName: join.supplier.name };
}

// ── 서류 저장소(시험에서 바꿔 끼움) ─────────────────────────────────────
export type SupplierDocStorage = {
  put: (key: string, bytes: Uint8Array, contentType: string, userId: string | null) => Promise<{ id: string }>;
  read: (fileId: string) => Promise<{ bytes: Uint8Array; contentType: string }>;
};

const realStorage: SupplierDocStorage = { put: privateFilePut, read: privateFileRead };
let docStorage: SupplierDocStorage = realStorage;

export function setSupplierDocStorageForTest(storage: SupplierDocStorage | null) {
  docStorage = storage ?? realStorage;
}

function docView(kind: SupplierDocKind, record: DocRecord | undefined): SupplierDocView | undefined {
  if (!record?.fileId) return undefined;
  return { kind, name: record.name, type: record.type, size: record.size, uploadedAt: record.uploadedAt };
}

function docsView(record: OnboardingRecord) {
  const docs: SupplierOnboardingView["docs"] = {};
  for (const kind of SUPPLIER_DOC_KINDS) {
    const view = docView(kind, record.docs?.[kind]);
    if (view) docs[kind] = view;
  }
  return docs;
}

/** 올린 파일 이름에서 경로 기호(역슬래시·슬래시)와 보이지 않는 제어 문자를 '_'로 */
function safeFileName(value: string) {
  return [...value].map((char) => (char === "\\" || char === "/" || char.charCodeAt(0) < 0x20 ? "_" : char)).join("");
}

/** 서류 파일 확인(종류·크기·정말 사진인지) → 비공개 저장소 → 입점 기록에 적기(공급사 센터 · 가입 화면 공용) */
async function storeSupplierDocument(supplierId: string, kind: unknown, file: File | null, userId: string | null) {
  if (!(SUPPLIER_DOC_KINDS as readonly unknown[]).includes(kind)) fail("올릴 서류를 확인해 주세요.", 404);
  const docKind = kind as SupplierDocKind;
  if (!file) fail(`${SUPPLIER_DOC_LABELS[docKind]} 파일을 골라 주세요.`);
  const problem = supplierDocProblem({ name: file.name, type: file.type, size: file.size });
  if (problem) fail(problem);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffImageType(bytes);
  if (!sniffed) fail("JPG·PNG 사진 파일이 아니에요. 사진으로 찍거나 화면을 캡처해서 올려 주세요.");
  const ext = sniffed === "image/png" ? "png" : "jpg";
  let stored: { id: string };
  try {
    stored = await docStorage.put(`catalog/supplier-private/${supplierId}/${docKind}-${randomBytes(10).toString("hex")}.${ext}`, bytes, sniffed, userId);
  } catch (error) {
    if (error instanceof StorageError) fail("파일을 저장하지 못했어요. 잠시 후 다시 올려 주세요.", error.status === 503 ? 503 : 502);
    throw error;
  }
  const record = await readOnboarding(supplierId);
  const before = record.docs?.[docKind];
  const now = new Date().toISOString();
  const name = safeFileName(file.name || `${SUPPLIER_DOC_LABELS[docKind]}.${ext}`).slice(-120);
  record.docs = { ...(record.docs ?? {}), [docKind]: { fileId: stored.id, name, type: sniffed, size: bytes.length, uploadedAt: now } };
  record.updatedAt = now;
  await writeOnboarding(supplierId, record);
  return { docKind, hadBefore: Boolean(before), size: bytes.length, view: docView(docKind, record.docs[docKind]) as SupplierDocView };
}

/** 공급사가 서류 사진 올리기(바로 저장 — 입점 정보를 다 쓰기 전에 올려도 남음) */
export async function uploadSupplierDocument(context: SupplierContext, kind: unknown, file: File | null) {
  const supplierId = context.supplier.id;
  const saved = await storeSupplierDocument(supplierId, kind, file, context.account.userId);
  await recordProfileChange({
    supplierId,
    supplierName: context.supplier.name,
    changedBy: context.account.username,
    fields: [saved.docKind],
    summary: { [saved.docKind]: { before: saved.hadBefore ? "파일 있음" : null, after: "새 파일" } } as SupplierProfileChange["summary"]
  });
  console.info(`[supplier-docs] ${saved.docKind} uploaded for supplier ${supplierId.slice(0, 8)} (${Math.round(saved.size / 1024)}KB)`);
  return saved.view;
}

/**
 * 가입 화면에서 서류 사진 올리기(2026-12-29, 로그인 없음 — 가입 링크 토큰으로 어느 공급사인지 정함).
 * 쓸 수 있는 링크일 때만, 서류마다 따로(Vercel 요청 크기 한도 4.5MB) — 가입을 마치기 전에 올려 둡니다.
 */
export async function uploadJoinDocument(token: unknown, kind: unknown, file: File | null) {
  const join = await openJoin(token);
  const saved = await storeSupplierDocument(join.supplierId, kind, file, null);
  console.info(`[supplier-docs] ${saved.docKind} uploaded at join for supplier ${join.supplierId.slice(0, 8)} (${Math.round(saved.size / 1024)}KB)`);
  return saved.view;
}

export type SupplierDocumentFile = { kind: SupplierDocKind; name: string; type: string; bytes: Uint8Array<ArrayBuffer> };

/** 서류 사진 내용 — 관리자 또는 그 공급사만 부름(라우트가 로그인 확인). 공개 주소는 만들지 않음 */
export async function readSupplierDocument(supplierId: string, kind: unknown, viewer: "admin" | "supplier"): Promise<SupplierDocumentFile> {
  if (!(SUPPLIER_DOC_KINDS as readonly unknown[]).includes(kind)) fail("서류 종류를 확인해 주세요.", 404);
  const docKind = kind as SupplierDocKind;
  const record = (await readOnboarding(supplierId)).docs?.[docKind];
  if (!record?.fileId) fail(`${SUPPLIER_DOC_LABELS[docKind]}을(를) 아직 올리지 않았어요.`, 404);
  let file: { bytes: Uint8Array; contentType: string };
  try {
    file = await docStorage.read(record.fileId);
  } catch (error) {
    if (error instanceof StorageError) fail(`${SUPPLIER_DOC_LABELS[docKind]}을(를) 불러오지 못했어요. 잠시 후 다시 열어 주세요.`, error.status === 404 ? 404 : 502);
    throw error;
  }
  // 올릴 때 확인한 사진 종류(JPG·PNG)로만 보냄 — 내용이 사진이 아니면 보내지 않음
  const type = sniffImageType(file.bytes);
  if (!type) fail(`${SUPPLIER_DOC_LABELS[docKind]} 파일이 사진이 아니에요. 다시 올려 주세요.`, 404);
  console.info(`[supplier-docs] ${docKind} viewed by ${viewer} for supplier ${supplierId.slice(0, 8)}`);
  return { kind: docKind, name: record.name, type, bytes: new Uint8Array(file.bytes) };
}

/** 서류 사진 응답 머리 — 저장·캐시하지 않고, 사진으로만 열림 */
export function supplierDocumentHeaders(file: SupplierDocumentFile): Record<string, string> {
  const fallback = `${file.kind}.${file.type === "image/png" ? "png" : "jpg"}`;
  // RFC 5987: encodeURIComponent가 남기는 ' ( ) * 도 바꿔 적음(' 는 filename* 구분 기호)
  const encodedName = encodeURIComponent(file.name || fallback).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return {
    "Content-Type": file.type,
    "Content-Length": String(file.bytes.byteLength),
    "Content-Disposition": `inline; filename="${fallback}"; filename*=UTF-8''${encodedName}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
  };
}

// ── 입점 정보 보기 · 저장 ─────────────────────────────────────────────
type SupplierRow = typeof suppliers.$inferSelect;

function infoFrom(record: OnboardingRecord, supplier: SupplierRow): SupplierOnboardingInfo {
  const info = emptyOnboardingInfo();
  for (const field of SUPPLIER_INFO_FIELDS) info[field] = String(record.info?.[field] ?? "").trim();
  // 대표자·사업장 주소는 공급사 관리 칸이 기준(관리자가 고쳤으면 그 값)
  info.representative = supplier.representative?.trim() || info.representative;
  info.address = supplier.address?.trim() || info.address;
  return info;
}

function buildView(supplier: SupplierRow, record: OnboardingRecord, bank: SupplierBankAccount | null): SupplierOnboardingView {
  const info = infoFrom(record, supplier);
  const businessNumber = supplier.businessNumber?.trim() || null;
  const docs = docsView(record);
  return {
    supplierName: supplier.name,
    info,
    businessNumber,
    bank: bank ? { bankName: bank.bankName, accountNumber: bank.accountNumber, accountHolder: bank.accountHolder } : null,
    docs,
    missing: onboardingMissing({ info, businessNumberOk: isValidBusinessNumber(businessNumber), bankOk: Boolean(bank), docs }),
    required: record.required === true,
    submittedAt: record.submittedAt ?? null,
    updatedAt: record.updatedAt ?? null,
    tourDoneAt: record.tourDoneAt ?? null,
    prefilledAt: record.prefilledAt ?? null,
    confirmedAt: record.confirmedAt ?? null
  };
}

async function supplierRow(supplierId: string) {
  const row = (await getDb().select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1))[0];
  if (!row) fail("공급사를 찾을 수 없어요.", 404);
  return row;
}

/** 공급사 센터(본인) 입점 정보 */
export async function getSupplierOnboarding(context: SupplierContext) {
  const [supplier, record, bank] = await Promise.all([supplierRow(context.supplier.id), readOnboarding(context.supplier.id), getSupplierBankAccount(context.supplier.id)]);
  return buildView(supplier, record, bank);
}

/** 관리자: 공급사 한 곳의 입점 정보 + 축하 메일 상태 + 계정 */
export async function getSupplierOnboardingAdmin(supplierId: string) {
  const [supplier, record, bank, invite, account] = await Promise.all([
    supplierRow(supplierId),
    readOnboarding(supplierId),
    getSupplierBankAccount(supplierId),
    readInvite(supplierId),
    accountOf(supplierId)
  ]);
  return {
    supplierId,
    onboarding: buildView(supplier, record, bank),
    invite: inviteView(invite, account),
    username: account?.username ?? null,
    joinEnabled: supplierJoinEnabled()
  };
}

/** 관리자 공급사 목록 배지: 입점 정보를 다 냈는지 · 빠진 칸 수 */
export async function supplierOnboardingSummaries(supplierIds: string[]) {
  const records = await readMany<OnboardingRecord>(ONBOARDING_PREFIX, supplierIds);
  const result = new Map<string, { submittedAt: string | null; docs: number; required: boolean }>();
  for (const id of supplierIds) {
    const record = records.get(id);
    if (!record) continue;
    result.set(id, { submittedAt: record.submittedAt ?? null, docs: SUPPLIER_DOC_KINDS.filter((kind) => record.docs?.[kind]?.fileId).length, required: record.required === true });
  }
  return result;
}

/**
 * 공급 계약서(2026-12-29, services/supply-contract.ts)가 쓰는 공급사 당사자 칸과 입점 기록:
 * 상호 · 대표자 · 사업자등록번호 · 사업장 주소(입점 정보 창과 같은 값) + 축하 메일로 만든 공급사인지(required) · 입점 정보를 처음 낸 때.
 */
export async function supplierContractBasics(supplierId: string) {
  const [supplier, record] = await Promise.all([supplierRow(supplierId), readOnboarding(supplierId)]);
  const info = infoFrom(record, supplier);
  return {
    name: supplier.name,
    representative: info.representative,
    businessNumber: supplier.businessNumber?.trim() || "",
    address: info.address,
    required: record.required === true,
    submittedAt: record.submittedAt ?? null
  };
}

/**
 * 공급사가 입점 정보 저장(첫 로그인 창 · 내 정보). 글자 칸 + 사업자등록번호 + 정산 계좌를 한 번에 받고, 서류 사진 두 장이 모두 있어야 합니다.
 * 바뀐 칸은 관리자 '공급사 정보 변경' 알림에 남깁니다(계좌는 끝 4자리만).
 */
export async function saveSupplierOnboarding(context: SupplierContext, input: Record<string, unknown>) {
  const supplierId = context.supplier.id;
  const checked = checkOnboardingInput(input);
  const [supplier, record, beforeBank] = await Promise.all([supplierRow(supplierId), readOnboarding(supplierId), getSupplierBankAccount(supplierId)]);
  failMissingDocs(record);
  const changes = onboardingChanges({ supplier, record, beforeBank, info: checked.info, businessNumber: checked.businessNumber, bank: checked.bank });

  const now = new Date().toISOString();
  const patch = supplierPatchFor(supplier, checked.info, checked.businessNumber);
  if (Object.keys(patch).length > 0) await getDb().update(suppliers).set({ ...patch, updatedAt: now }).where(eq(suppliers.id, supplierId));
  if (changes.bankChanged) await saveSupplierBankAccount(supplierId, checked.bank, `공급사 ${context.account.username}`);
  // 공급사가 직접 확인·저장했음(가입 때 미리 채운 정보의 '맞는지 확인' 창은 이것으로 끝)
  const next: OnboardingRecord = { ...record, info: checked.info, updatedAt: now, submittedAt: record.submittedAt ?? now, confirmedAt: record.confirmedAt ?? now };
  await writeOnboarding(supplierId, next);
  if (changes.fields.length > 0) {
    await recordProfileChange({ supplierId, supplierName: supplier.name, changedBy: context.account.username, fields: changes.fields, summary: changes.summary });
  }
  console.info(`[supplier] onboarding saved for supplier ${supplierId.slice(0, 8)}: ${changes.fields.join(",") || "no change"}`);
  const fresh = await supplierRow(supplierId);
  return { onboarding: buildView(fresh, next, checked.bank), changed: changes.fields, bankLabel: maskedBankLabel(checked.bank) };
}

/** 튜토리얼(2026-12-29 전 이름 '사용법 둘러보기')을 끝냄(또는 건너뜀) */
export async function markSupplierTourDone(context: SupplierContext) {
  const record = await readOnboarding(context.supplier.id);
  const now = new Date().toISOString();
  await writeOnboarding(context.supplier.id, { ...record, tourDoneAt: now });
  return { tourDoneAt: now };
}
