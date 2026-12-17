// 입점 축하 메일(아이디·비밀번호 만들기 링크) 기록 — supplier-onboarding.ts · 입점 신청 상세(partner-supplier.ts)가 함께 씀(2026-12-17).
// 자리: baljuora_sync_store "supplier_invite:<공급사 id>"(마이그레이션 없음). 이 파일은 가볍게(다른 서비스를 불러오지 않음) 둡니다.
import { eq, inArray } from "drizzle-orm";
import type { SupplierInviteView } from "@repo/shared/supplier-onboarding";
import { getDb } from "../_core/db";
import { baljuoraSyncStore } from "../db/schema";

export const INVITE_PREFIX = "supplier_invite:";

export type InviteRecord = {
  /** 1회용 값 — 다시 보내면 바뀌어 예전 링크가 막힘 */
  nonce: string;
  email: string;
  sentAt: string;
  sentBy: string | null;
  expiresAt: string;
  mail: "sent" | "failed" | "skipped";
  count: number;
  requestId: string | null;
  usedAt: string | null;
  username: string | null;
};

function parse(value: string): InviteRecord | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as InviteRecord : null;
  } catch {
    return null;
  }
}

export async function readInvite(supplierId: string) {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, `${INVITE_PREFIX}${supplierId}`)).limit(1))[0];
  return row ? parse(row.value) : null;
}

export async function writeInvite(supplierId: string, record: InviteRecord) {
  const text = JSON.stringify(record);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: `${INVITE_PREFIX}${supplierId}`, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

export async function readInvites(supplierIds: string[]) {
  const result = new Map<string, InviteRecord>();
  const keys = [...new Set(supplierIds)].map((id) => `${INVITE_PREFIX}${id}`);
  for (let index = 0; index < keys.length; index += 200) {
    const rows = await getDb().select().from(baljuoraSyncStore).where(inArray(baljuoraSyncStore.key, keys.slice(index, index + 200)));
    for (const row of rows) {
      const record = parse(row.value);
      if (record) result.set(row.key.slice(INVITE_PREFIX.length), record);
    }
  }
  return result;
}

/** 화면에 보여 줄 상태: 계정이 있으면 '만들었어요' · 기간 지남 · 보냄 · 보내지 못함 */
export function inviteView(record: InviteRecord | null, account: { username: string } | null, now = Date.now()): SupplierInviteView {
  if (!record) {
    return { status: account ? "used" : "none", email: null, sentAt: null, sentBy: null, expiresAt: null, usedAt: null, username: account?.username ?? null, sendCount: 0 };
  }
  const status = record.usedAt || account ? "used" : Date.parse(record.expiresAt) < now ? "expired" : record.mail === "sent" ? "sent" : "failed";
  return {
    status,
    email: record.email,
    sentAt: record.sentAt,
    sentBy: record.sentBy,
    expiresAt: record.expiresAt,
    usedAt: record.usedAt,
    username: record.username ?? account?.username ?? null,
    sendCount: record.count
  };
}
