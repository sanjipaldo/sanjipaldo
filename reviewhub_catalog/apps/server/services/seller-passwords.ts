// 위탁셀러 아이디 회원의 비밀번호(2026-12-20 일반 회원가입). 마이그레이션 없음.
// - 비밀번호는 scrypt(소금 16바이트, N=16384·r=8·p=1, 64바이트)로 바꿔 baljuora_sync_store "seller_password:<회원 id>"에만 둡니다.
//   비밀번호 원문은 DB·기록 어디에도 남기지 않고, 이 값은 어떤 API로도 내보내지 않습니다.
// - 같은 줄에 잇달아 틀린 횟수(failed)와 잠금 끝 시각(lockedUntil), 관리자가 만든 임시 비밀번호인지(temp)를 함께 둡니다.
// - 가입이 너무 많이 들어오는 곳 막기: "seller_signup_ip:<접속 주소 해시>"에 1시간 동안 가입 수.
// - 2026-12-24 비밀번호 찾기(seller-password-reset.ts): 1시간 한도 공용 `takeHourlySlot` · 읽은 값 그대로일 때만 바꾸기 `swapPasswordRecord`.
import { createHash, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../_core/db";
import { baljuoraSyncStore } from "../db/schema";

export const PASSWORD_PREFIX = "seller_password:";
const SIGNUP_IP_PREFIX = "seller_signup_ip:";
/** 한 접속 주소에서 1시간에 가입할 수 있는 수 */
export const SIGNUP_PER_IP_HOUR = 10;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 } as const;

function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

// 같은 글자를 다른 방식으로 쳐도(전각·조합형 한글 등) 같은 비밀번호로
const normalized = (password: string) => password.normalize("NFKC");

export async function hashSellerPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(normalized(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifySellerPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, saltText, keyText] = stored.split("$");
  if (kind !== "scrypt" || !saltText || !keyText) return false;
  const N = Number(n);
  const rr = Number(r);
  const pp = Number(p);
  if (!Number.isInteger(N) || !Number.isInteger(rr) || !Number.isInteger(pp) || N < 2 || N > 2 ** 20) return false;
  const expected = Buffer.from(keyText, "base64url");
  const key = await scrypt(normalized(password), Buffer.from(saltText, "base64url"), expected.length, { N, r: rr, p: pp, maxmem: 64 * 1024 * 1024 });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// 없는 아이디로 로그인할 때도 비밀번호를 한 번 맞춰 봐 걸리는 시간이 같게(아이디가 있는지 시간으로 알 수 없게)
let dummyHash: Promise<string> | null = null;
export function dummySellerPasswordHash() {
  dummyHash ??= hashSellerPassword(randomBytes(12).toString("base64url"));
  return dummyHash;
}

export type PasswordRecord = {
  hash: string;
  updatedAt: string;
  // 잇달아 틀린 횟수(맞으면 0)
  failed: number;
  // 이때까지 로그인 막음(ISO)
  lockedUntil: string | null;
  // 관리자가 만든 임시 비밀번호
  temp: boolean;
};

function parseRecord(value: string): PasswordRecord | null {
  try {
    const parsed = JSON.parse(value) as Partial<PasswordRecord> | null;
    if (!parsed || typeof parsed.hash !== "string") return null;
    return {
      hash: parsed.hash,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      failed: Number.isFinite(parsed.failed) ? Number(parsed.failed) : 0,
      lockedUntil: typeof parsed.lockedUntil === "string" ? parsed.lockedUntil : null,
      temp: parsed.temp === true
    };
  } catch {
    return null;
  }
}

export const passwordKey = (memberId: string) => `${PASSWORD_PREFIX}${memberId}`;

export async function readPasswordRecord(memberId: string): Promise<PasswordRecord | null> {
  return (await readPasswordRow(memberId))?.record ?? null;
}

/** 저장된 글자 그대로(value)와 읽은 값 — 바꾸기 전 값을 swapPasswordRecord에 넘길 때 */
export async function readPasswordRow(memberId: string): Promise<{ value: string; record: PasswordRecord } | null> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, passwordKey(memberId))).limit(1))[0];
  const record = row ? parseRecord(row.value) : null;
  return row && record ? { value: row.value, record } : null;
}

/** 저장된 값이 expected 그대로일 때만 바꿈(같은 재설정 링크를 두 창에서 동시에 눌러도 한 번만 바뀜) — 바꿨으면 true */
export async function swapPasswordRecord(memberId: string, expected: string, record: PasswordRecord): Promise<boolean> {
  const rows = await getDb().update(baljuoraSyncStore)
    .set({ value: JSON.stringify(record), updatedAt: new Date().toISOString() })
    .where(and(eq(baljuoraSyncStore.key, passwordKey(memberId)), eq(baljuoraSyncStore.value, expected)))
    .returning({ key: baljuoraSyncStore.key });
  return rows.length > 0;
}

/** 넣기 문(가입 때 회원 줄과 함께 db.batch로) */
/**
 * 관리자 '셀러 회원' 목록: 관리자가 초기화한 임시 비밀번호를 아직 바꾸지 않은 회원(2026-12-24 '임시 비밀번호 · 변경 전' 표시).
 * 해시는 읽기만 하고 내보내지 않습니다. 회원 수만큼 한 번에(쪽마다 100명 안) 읽습니다.
 */
export async function readTempPasswordFlags(memberIds: string[]): Promise<Set<string>> {
  const flagged = new Set<string>();
  const ids = [...new Set(memberIds.filter(Boolean))];
  if (!ids.length) return flagged;
  const rows = await getDb().select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore)
    .where(inArray(baljuoraSyncStore.key, ids.map(passwordKey)));
  for (const row of rows) {
    if (parseRecord(String(row.value))?.temp === true) flagged.add(String(row.key).slice(PASSWORD_PREFIX.length));
  }
  return flagged;
}

export function insertPasswordRecord(memberId: string, record: PasswordRecord) {
  return getDb().insert(baljuoraSyncStore).values({ key: passwordKey(memberId), value: JSON.stringify(record), updatedAt: record.updatedAt || new Date().toISOString() });
}

export async function writePasswordRecord(memberId: string, record: PasswordRecord) {
  const value = JSON.stringify(record);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: passwordKey(memberId), value, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
}

export async function deletePasswordRecord(memberId: string) {
  await getDb().delete(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, passwordKey(memberId)));
}

// 임시 비밀번호: 헷갈리는 글자(0·O·1·l·I)를 뺀 영문 소문자 6자 + 숫자 4자를 섞어 10자
const TEMP_LETTERS = "abcdefghjkmnpqrstuvwxyz";
const TEMP_DIGITS = "23456789";
export function makeTempPassword(): string {
  const chars = [
    ...Array.from({ length: 6 }, () => TEMP_LETTERS[randomInt(TEMP_LETTERS.length)]),
    ...Array.from({ length: 4 }, () => TEMP_DIGITS[randomInt(TEMP_DIGITS.length)])
  ];
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1);
    [chars[index], chars[swap]] = [chars[swap], chars[index]];
  }
  return chars.join("");
}

/** 접속 주소 열쇠(해시 앞 16자리만 — 접속 주소 자체는 저장하지 않음) */
export const ipSlotKey = (prefix: string, ip: string) => `${prefix}${createHash("sha256").update(ip).digest("hex").slice(0, 16)}`;

// 가입이 너무 많이 들어오는 곳 막기(접속 주소는 해시 앞 16자리만 저장)
export async function takeSignupSlot(ip: string | null, now = Date.now()): Promise<boolean> {
  if (!ip) return true;
  return takeHourlySlot(ipSlotKey(SIGNUP_IP_PREFIX, ip), SIGNUP_PER_IP_HOUR, now);
}

/** 1시간에 limit번까지: 이번 시간 수를 하나 올리고 true, 이미 limit번이면 false(가입 · 비밀번호 찾기) */
export async function takeHourlySlot(key: string, limit: number, now = Date.now()): Promise<boolean> {
  const hour = Math.floor(now / 3_600_000);
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1))[0];
  let count = 0;
  try {
    const parsed = row ? (JSON.parse(row.value) as { hour?: number; count?: number }) : null;
    count = parsed?.hour === hour ? Number(parsed.count) || 0 : 0;
  } catch {
    count = 0;
  }
  if (count >= limit) return false;
  const value = JSON.stringify({ hour, count: count + 1 });
  const updatedAt = new Date(now).toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key, value, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
  return true;
}
