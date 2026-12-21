// 셀러 회원 가입·접속 지역(2026-12-21 관리자 요청 "IP 추적 기능을 넣어서, 어느 지역에 가입했는지 알 수 있게").
// - 가입(아이디 가입·카카오 첫 가입)과 로그인 때 접속 IP와 Vercel 위치 머리글(나라·시도·도시)을 회원마다 한 줄로 적습니다.
//   저장: baljuora_sync_store `seller_geo:<회원 id>` = { v, signup, last } (마이그레이션 없음 — 비밀번호 기록과 같은 곳)
// - 외부 위치 조회 서비스에 IP를 보내지 않고, 서버 기록(로그)에도 IP·지역을 남기지 않습니다.
// - 회원이 탈퇴하면 지웁니다(withdrawSellerMember). 이 기능 전에 가입한 회원은 가입 기록이 없고 다음 로그인부터 '최근 접속'이 생깁니다.
// - 기록이 실패해도 가입·로그인은 그대로 됩니다(기록만 건너뜀).
import { and, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { getDb } from "../_core/db";
import { baljuoraSyncStore, sellerMembers } from "../db/schema";
import {
  cleanGeoHeaders,
  geoIpQuery,
  krRegionCodesOf,
  sellerGeoGroupKey,
  sellerGeoGroupLabel,
  sellerGeoView,
  type SellerGeoEntry,
  type SellerGeoSummary,
  type SellerMemberGeo
} from "@repo/shared/seller-geo";

const KEY_PREFIX = "seller_geo:";
// ':' 다음 글자 — 열쇠 범위(seller_geo: 이상 seller_geo; 미만)로 회원 지역 기록만 빠르게 고름
const KEY_END = "seller_geo;";

type GeoRecord = { v: 1; signup: SellerGeoEntry | null; last: SellerGeoEntry | null };
export type RequestGeo = Omit<SellerGeoEntry, "at">;

// 요청의 접속 IP·위치 머리글(Vercel이 붙여 줌 — 클라이언트가 보낸 X-Forwarded-For는 Vercel이 덮어씀). 아무 것도 없으면 null.
export function requestGeo(header: (name: string) => string | undefined): RequestGeo | null {
  const geo = cleanGeoHeaders({
    ip: header("x-forwarded-for") || header("x-real-ip"),
    country: header("x-vercel-ip-country"),
    region: header("x-vercel-ip-country-region"),
    city: header("x-vercel-ip-city")
  });
  return geo.ip || geo.country ? geo : null;
}

function parseRecord(value: unknown): GeoRecord | null {
  try {
    const data = JSON.parse(String(value ?? "")) as Partial<GeoRecord>;
    const entry = (item: unknown): SellerGeoEntry | null => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const text = (key: string) => (typeof row[key] === "string" && row[key] ? String(row[key]) : null);
      const at = text("at");
      return at ? { ip: text("ip"), country: text("country"), region: text("region"), city: text("city"), at } : null;
    };
    return { v: 1, signup: entry(data.signup), last: entry(data.last) };
  } catch {
    return null;
  }
}

async function readRecord(memberId: string): Promise<GeoRecord | null> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, KEY_PREFIX + memberId)).limit(1))[0];
  return row ? parseRecord(row.value) : null;
}

// 가입이면 가입 기록(처음 한 번)과 최근 접속을, 로그인이면 최근 접속만 바꿉니다.
export async function recordSellerGeo(memberId: string, geo: RequestGeo | null, kind: "signup" | "login", now = new Date()): Promise<void> {
  if (!geo || !memberId) return;
  try {
    const entry: SellerGeoEntry = { ...geo, at: now.toISOString() };
    const current = await readRecord(memberId);
    const record: GeoRecord = { v: 1, signup: current?.signup ?? (kind === "signup" ? entry : null), last: entry };
    const value = JSON.stringify(record);
    const updatedAt = now.toISOString();
    await getDb().insert(baljuoraSyncStore).values({ key: KEY_PREFIX + memberId, value, updatedAt })
      .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
  } catch (error) {
    console.warn(`[seller-geo] record failed ${JSON.stringify({ kind, error: error instanceof Error ? error.name : "unknown" })}`);
  }
}

export async function deleteSellerGeo(memberId: string): Promise<void> {
  try {
    await getDb().delete(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, KEY_PREFIX + memberId));
  } catch (error) {
    console.warn(`[seller-geo] delete failed ${JSON.stringify({ error: error instanceof Error ? error.name : "unknown" })}`);
  }
}

const inGeoRange = and(gte(baljuoraSyncStore.key, KEY_PREFIX), lt(baljuoraSyncStore.key, KEY_END));

// 회원 목록 한 쪽의 가입·최근 접속 지역 + 가입 IP가 같은 다른 회원 수(탈퇴 회원은 기록이 지워져 빠짐)
export async function sellerGeosFor(memberIds: string[]): Promise<Map<string, SellerMemberGeo>> {
  const result = new Map<string, SellerMemberGeo>();
  if (!memberIds.length) return result;
  const db = getDb();
  const rows = await db.select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore)
    .where(inArray(baljuoraSyncStore.key, memberIds.map((id) => KEY_PREFIX + id)));
  const records = new Map<string, GeoRecord>();
  for (const row of rows) {
    const record = parseRecord(row.value);
    if (record) records.set(String(row.key).slice(KEY_PREFIX.length), record);
  }
  const ips = [...new Set([...records.values()].map((record) => record.signup?.ip).filter((ip): ip is string => Boolean(ip)))];
  const ipCounts = new Map<string, number>();
  if (ips.length) {
    const signupIp = sql<string>`json_extract(${baljuoraSyncStore.value}, '$.signup.ip')`;
    const counted = await db.select({ ip: signupIp, count: sql<number>`count(*)` }).from(baljuoraSyncStore)
      .where(and(inGeoRange, sql`${signupIp} IN (${sql.join(ips.map((ip) => sql`${ip}`), sql`, `)})`))
      .groupBy(signupIp);
    for (const row of counted) ipCounts.set(String(row.ip), Number(row.count) || 0);
  }
  for (const id of memberIds) {
    const record = records.get(id);
    const ip = record?.signup?.ip ?? null;
    result.set(id, {
      signup: sellerGeoView(record?.signup),
      last: sellerGeoView(record?.last),
      sameIp: ip ? Math.max(0, (ipCounts.get(ip) ?? 1) - 1) : 0
    });
  }
  return result;
}

// 관리자 회원 찾기(2026-12-21): 검색어가 IP면 그 IP로 가입·마지막 접속한 회원, 시·도 이름이면 그 지역에서 가입한 회원을 고르는 조건.
// 아니면 null. 회원 id 목록을 따로 읽지 않고 하위 쿼리로(회원이 많아도 한 번에).
export function geoSearchCondition(query: string): SQL | null {
  const ip = geoIpQuery(query);
  const codes = ip ? [] : krRegionCodesOf(query);
  if (!ip && !codes.length) return null;
  const value = baljuoraSyncStore.value;
  const match = ip
    ? sql`(lower(json_extract(${value}, '$.signup.ip')) = ${ip.toLowerCase()} OR lower(json_extract(${value}, '$.last.ip')) = ${ip.toLowerCase()})`
    : sql`(json_extract(${value}, '$.signup.country') = 'KR' AND json_extract(${value}, '$.signup.region') IN (${sql.join(codes.map((code) => sql`${code}`), sql`, `)}))`;
  return sql`${sellerMembers.id} IN (SELECT substr(${baljuoraSyncStore.key}, ${KEY_PREFIX.length + 1}) FROM ${baljuoraSyncStore} WHERE ${baljuoraSyncStore.key} >= ${KEY_PREFIX} AND ${baljuoraSyncStore.key} < ${KEY_END} AND ${match})`;
}

// 가입 지역별 회원 수(시·도 · 해외는 나라). members = 탈퇴하지 않은 회원 수 → 기록 없는 회원은 unknown
export async function sellerGeoSummary(members: number): Promise<SellerGeoSummary> {
  const country = sql<string | null>`json_extract(${baljuoraSyncStore.value}, '$.signup.country')`;
  const region = sql<string | null>`json_extract(${baljuoraSyncStore.value}, '$.signup.region')`;
  const rows = await getDb().select({ country, region, count: sql<number>`count(*)` }).from(baljuoraSyncStore)
    .where(and(inGeoRange, sql`json_extract(${baljuoraSyncStore.value}, '$.signup.at') IS NOT NULL`))
    .groupBy(country, region);
  const groups = new Map<string, number>();
  for (const row of rows) {
    const key = sellerGeoGroupKey({ country: row.country ?? null, region: row.region ?? null });
    groups.set(key, (groups.get(key) ?? 0) + (Number(row.count) || 0));
  }
  const items = [...groups.entries()]
    .map(([key, count]) => ({ key, label: sellerGeoGroupLabel(key), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ko"));
  const known = items.reduce((sum, item) => sum + item.count, 0);
  return { items, unknown: Math.max(0, members - known) };
}
