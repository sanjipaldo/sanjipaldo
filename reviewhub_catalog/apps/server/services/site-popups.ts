// 팝업 저장·읽기(2026-12-14 관리자 요청 — 공개 단가표(위탁셀러)·공급사 센터에 들어올 때 띄우는 팝업, 링크는 새 창).
// - 저장: baljuora_sync_store "site_popups" = { items: SitePopup[] } — 새 표·마이그레이션 없이(미리보기 배포에서도 바로) 씁니다.
//   공개 단가표가 통째로 내보내는 content_settings에는 두지 않습니다(공급사에게만 보일 팝업이 공개 응답에 섞이지 않게).
// - 두 관리자가 동시에 고쳐도 한쪽이 지워지지 않게, 읽은 때(updatedAt)가 그대로일 때만 쓰고 아니면 다시 읽어 다시 적용합니다.
// - 공개·공급사 화면은 게시 중인 것만 받습니다(livePopupsFor). 같은 서버에서는 20초 기억(관리자가 고치면 그 서버는 바로 새로).
import { and, eq } from "drizzle-orm";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncStore } from "../db/schema";
import {
  SITE_POPUP_AUDIENCES,
  SITE_POPUP_IMAGE_LAYOUTS,
  SITE_POPUP_LIMITS,
  SITE_POPUP_THEMES,
  isPopupDateKey,
  livePopupsFor,
  normalizeSitePopupInput,
  popupTodayKey,
  sitePopupStatus,
  sortSitePopups,
  type SitePopup,
  type SitePopupAdminView,
  type SitePopupAudience,
  type SitePopupView
} from "@repo/shared/site-popups";

export const SITE_POPUPS_KEY = "site_popups";
const CACHE_MS = 20_000;
const WRITE_TRIES = 4;

type Stored = { items: SitePopup[] };
type StoreRow = { items: SitePopup[]; updatedAt: string | null };

function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

/** 저장된 한 개를 믿지 않고 다시 정리(예전 모양·깨진 값은 빼거나 기본값) */
function cleanStored(value: unknown): SitePopup | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<Record<keyof SitePopup, unknown>>;
  const id = typeof item.id === "string" && item.id ? item.id : null;
  const title = text(item.title, SITE_POPUP_LIMITS.title).trim();
  if (!id || !title) return null;
  const audiences = Array.isArray(item.audiences) ? SITE_POPUP_AUDIENCES.filter((audience) => (item.audiences as unknown[]).includes(audience)) : [];
  if (audiences.length === 0) return null;
  const url = (raw: unknown) => (typeof raw === "string" && raw ? raw.slice(0, SITE_POPUP_LIMITS.url) : null);
  return {
    id,
    audiences,
    badge: text(item.badge, SITE_POPUP_LIMITS.badge),
    title,
    body: text(item.body, SITE_POPUP_LIMITS.body),
    imageUrl: url(item.imageUrl),
    imageLayout: (SITE_POPUP_IMAGE_LAYOUTS as readonly unknown[]).includes(item.imageLayout) ? item.imageLayout as SitePopup["imageLayout"] : "tile",
    buttonLabel: text(item.buttonLabel, SITE_POPUP_LIMITS.buttonLabel),
    linkUrl: url(item.linkUrl),
    theme: (SITE_POPUP_THEMES as readonly unknown[]).includes(item.theme) ? item.theme as SitePopup["theme"] : "green",
    startDate: isPopupDateKey(item.startDate) ? item.startDate : null,
    endDate: isPopupDateKey(item.endDate) ? item.endDate : null,
    isActive: item.isActive !== false,
    sortOrder: typeof item.sortOrder === "number" && Number.isFinite(item.sortOrder) ? item.sortOrder : 0,
    createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
    updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "",
    updatedBy: typeof item.updatedBy === "string" && item.updatedBy ? item.updatedBy : null
  };
}

function isMissingStore(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((message) => message.includes("no such table") && message.includes("baljuora_sync_store"));
}

async function readRow(): Promise<StoreRow> {
  try {
    const row = (await getDb().select({ value: baljuoraSyncStore.value, updatedAt: baljuoraSyncStore.updatedAt })
      .from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, SITE_POPUPS_KEY)).limit(1))[0];
    if (!row) return { items: [], updatedAt: null };
    let parsed: Partial<Stored> | null = null;
    try {
      parsed = JSON.parse(row.value) as Partial<Stored> | null;
    } catch {
      parsed = null;
    }
    const items = Array.isArray(parsed?.items) ? parsed.items.map(cleanStored).filter((item): item is SitePopup => item !== null) : [];
    return { items, updatedAt: row.updatedAt };
  } catch (error) {
    if (isMissingStore(error)) return { items: [], updatedAt: null };
    throw error;
  }
}

let cache: { at: number; promise: Promise<SitePopup[]> } | null = null;

function cachedItems(now = Date.now()) {
  if (cache && now - cache.at < CACHE_MS) return cache.promise;
  const promise = readRow().then((row) => row.items);
  cache = { at: now, promise };
  promise.catch(() => { if (cache?.promise === promise) cache = null; });
  return promise;
}

/** 시험에서 쓰기: 같은 서버 기억을 비움 */
export function resetSitePopupCacheForTest() {
  cache = null;
}

/**
 * 읽은 때와 그대로일 때만 씀(아니면 다시 읽어 change를 다시 적용). change가 null을 돌려주면 쓰지 않음.
 * 처음 쓸 때(줄이 없음)는 넣기 — 그사이 다른 곳이 먼저 넣었으면 다시 읽어 적용.
 */
async function writeItems<T>(change: (items: SitePopup[]) => { items: SitePopup[]; result: T }): Promise<T> {
  for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
    const row = await readRow();
    const { items, result } = change(row.items.map((item) => ({ ...item, audiences: [...item.audiences] })));
    const value = JSON.stringify({ items } satisfies Stored);
    let updatedAt = new Date().toISOString();
    if (row.updatedAt && updatedAt <= row.updatedAt) updatedAt = new Date(Date.parse(row.updatedAt) + 1).toISOString();
    const db = getDb();
    if (row.updatedAt === null) {
      const inserted = await db.insert(baljuoraSyncStore).values({ key: SITE_POPUPS_KEY, value, updatedAt }).onConflictDoNothing().returning({ key: baljuoraSyncStore.key });
      if (inserted.length > 0) {
        cache = null;
        return result;
      }
      continue;
    }
    const updated = await db.update(baljuoraSyncStore).set({ value, updatedAt })
      .where(and(eq(baljuoraSyncStore.key, SITE_POPUPS_KEY), eq(baljuoraSyncStore.updatedAt, row.updatedAt)))
      .returning({ key: baljuoraSyncStore.key });
    if (updated.length > 0) {
      cache = null;
      return result;
    }
  }
  throw new DatabaseError("DATABASE_QUERY_FAILED", "다른 곳에서 팝업을 고치는 중이에요. 잠시 후 다시 저장해 주세요.", 409);
}

function adminView(items: SitePopup[], today: string): SitePopupAdminView[] {
  return sortSitePopups(items).map((item) => ({ ...item, status: sitePopupStatus(item, today) }));
}

/** 관리자 '팝업 관리' 목록(순서대로 + 상태) */
export async function listSitePopupsAdmin(now: Date = new Date()) {
  const today = popupTodayKey(now);
  const { items } = await readRow();
  return { today, popups: adminView(items, today) };
}

function invalid(message: string) {
  return new DatabaseError("DATABASE_QUERY_FAILED", message, 400);
}

export async function createSitePopup(input: unknown, by: string | null, now: Date = new Date()): Promise<SitePopupAdminView> {
  const normalized = normalizeSitePopupInput(input);
  if ("error" in normalized) throw invalid(normalized.error);
  const stamp = now.toISOString();
  const created = await writeItems((items) => {
    if (items.length >= SITE_POPUP_LIMITS.count) throw invalid(`팝업은 ${SITE_POPUP_LIMITS.count}개까지 둘 수 있어요. 끝난 팝업을 지운 뒤 만들어 주세요.`);
    // 새 팝업은 맨 앞(먼저 보임)
    const first = items.reduce((min, item) => Math.min(min, item.sortOrder), Number.POSITIVE_INFINITY);
    const popup: SitePopup = {
      ...normalized.value,
      id: crypto.randomUUID(),
      sortOrder: Number.isFinite(first) ? first - 10 : 0,
      createdAt: stamp,
      updatedAt: stamp,
      updatedBy: by
    };
    return { items: [...items, popup], result: popup };
  });
  return { ...created, status: sitePopupStatus(created, popupTodayKey(now)) };
}

export async function updateSitePopup(id: string, input: unknown, by: string | null, now: Date = new Date()): Promise<SitePopupAdminView> {
  const normalized = normalizeSitePopupInput(input);
  if ("error" in normalized) throw invalid(normalized.error);
  const stamp = now.toISOString();
  const updated = await writeItems((items) => {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "팝업을 찾지 못했어요. 목록을 새로 불러와 주세요.", 404);
    const next: SitePopup = { ...items[index], ...normalized.value, updatedAt: stamp, updatedBy: by };
    const copy = [...items];
    copy[index] = next;
    return { items: copy, result: next };
  });
  return { ...updated, status: sitePopupStatus(updated, popupTodayKey(now)) };
}

/** 켜기·끄기만(목록의 스위치) */
export async function setSitePopupActive(id: string, isActive: boolean, by: string | null, now: Date = new Date()): Promise<SitePopupAdminView> {
  const stamp = now.toISOString();
  const updated = await writeItems((items) => {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "팝업을 찾지 못했어요. 목록을 새로 불러와 주세요.", 404);
    const next: SitePopup = { ...items[index], isActive, updatedAt: stamp, updatedBy: by };
    const copy = [...items];
    copy[index] = next;
    return { items: copy, result: next };
  });
  return { ...updated, status: sitePopupStatus(updated, popupTodayKey(now)) };
}

export async function deleteSitePopup(id: string) {
  return writeItems((items) => {
    if (!items.some((item) => item.id === id)) throw new DatabaseError("DATABASE_QUERY_FAILED", "팝업을 찾지 못했어요. 이미 지웠을 수 있어요.", 404);
    return { items: items.filter((item) => item.id !== id), result: { id } };
  });
}

/** 순서 정하기: 받은 id 순서대로 10, 20, 30 … (빠진 팝업은 그 뒤에 예전 순서대로) */
export async function reorderSitePopups(ids: string[]) {
  return writeItems((items) => {
    const known = new Set(items.map((item) => item.id));
    const order = [...new Set(ids.filter((id) => known.has(id)))];
    const rest = sortSitePopups(items).map((item) => item.id).filter((id) => !order.includes(id));
    const position = new Map([...order, ...rest].map((id, index) => [id, (index + 1) * 10]));
    const next = items.map((item) => ({ ...item, sortOrder: position.get(item.id) ?? item.sortOrder }));
    return { items: next, result: { ids: [...order, ...rest] } };
  });
}

/** 공개 단가표·공급사 센터가 받는 지금 게시 중인 팝업 */
export async function livePopups(audience: SitePopupAudience, now: Date = new Date()): Promise<SitePopupView[]> {
  return livePopupsFor(await cachedItems(now.getTime()), audience, popupTodayKey(now));
}
