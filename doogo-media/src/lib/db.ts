import "server-only";
import { createClient, type Client, type InArgs, type Row } from "@libsql/client";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * DB 연결
 * - 로컬 개발: DATABASE_URL 미설정 시 ./data/doogo.db 파일 DB
 * - 배포: Turso(libSQL) 주소 + DATABASE_AUTH_TOKEN
 */
let client: Client | null = null;
let ready: Promise<void> | null = null;

function getClient(): Client {
  if (client) return client;
  const url = process.env.DATABASE_URL || "file:./data/doogo.db";
  if (url.startsWith("file:")) {
    const file = url.slice("file:".length);
    mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  client = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
  return client;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS inquiries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,              -- quote | guide | price | contact
    status TEXT NOT NULL DEFAULT 'new', -- new | in_progress | replied | closed
    brand TEXT, name TEXT, email TEXT NOT NULL, phone TEXT, link TEXT,
    services TEXT,                   -- JSON array
    scale TEXT, when_text TEXT, category TEXT, message TEXT,
    ref_work TEXT,                   -- JSON {title, thumb}
    estimate_total INTEGER, estimate_items TEXT, -- JSON
    preferred_date TEXT,
    consent_marketing INTEGER DEFAULT 0,
    page TEXT, admin_memo TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    status TEXT NOT NULL DEFAULT 'requested', -- requested | confirmed | tentative | cancelled | done
    date TEXT NOT NULL, team TEXT, duration TEXT,
    start_time TEXT, end_time TEXT,
    company TEXT, name TEXT, phone TEXT, email TEXT NOT NULL, memo TEXT,
    admin_memo TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS schedule_blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,     -- shoot | tent | meet | closed
    team TEXT NOT NULL,     -- photo | video | both
    start_time TEXT, end_time TEXT,
    note TEXT,
    booking_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_blocks_date ON schedule_blocks(date)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_type TEXT, target_id INTEGER,
    kind TEXT,              -- auto_reply | admin_notify | admin_reply | status_notice | test
    to_email TEXT, subject TEXT, body TEXT,
    status TEXT,            -- sent | failed | skipped
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_target ON messages(target_type, target_id)`,
  `CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inquiry_id INTEGER NOT NULL,
    filename TEXT, mime TEXT, size INTEGER, data BLOB,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS portfolio_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,       -- film | photo
    title TEXT, brand TEXT,
    category TEXT,            -- film: 브랜드필름/제품 영상/숏폼·콘텐츠, photo: 제품/모델/푸드·리빙
    media_type TEXT,          -- youtube | video | image | (빈 값 = 교체 대기 자리)
    media_url TEXT, thumb_url TEXT,
    vertical INTEGER DEFAULT 0,
    featured INTEGER DEFAULT 1, -- 홈 화면 노출
    sort_order INTEGER DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
];

const FILM_SEED: Array<[string, string, number]> = [
  // [category, title, vertical]
  ["브랜드필름", "브랜드 필름 01", 0],
  ["브랜드필름", "제품 영상 02", 0],
  ["브랜드필름", "캠페인 영상 03", 0],
  ["브랜드필름", "브랜드 필름 04 (30s)", 0],
  ["숏폼·콘텐츠", "숏폼 05 (세로)", 1],
  ["숏폼·콘텐츠", "숏폼 06 (세로)", 1],
  ["제품 영상", "제품 영상 07", 0],
  ["제품 영상", "제품 영상 08", 0],
  ["제품 영상", "제품 영상 09", 0],
  ["숏폼·콘텐츠", "숏폼 10 (세로)", 1],
  ["브랜드필름", "브랜드 필름 11", 0],
  ["제품 영상", "제품 영상 12", 0],
];

const PHOTO_CATS = ["제품", "제품", "제품", "모델", "모델", "제품", "제품", "모델", "모델", "제품", "모델", "모델", "제품", "모델", "모델", "제품", "제품", "제품", "제품", "제품", "모델", "제품", "제품", "제품", "모델", "제품", "푸드·리빙", "푸드·리빙", "제품", "모델", "푸드·리빙", "제품"];

async function migrate(c: Client) {
  for (const sql of SCHEMA) await c.execute(sql);
  const seeded = await c.execute("SELECT value FROM settings WHERE key = '__seeded'");
  if (seeded.rows.length === 0) {
    const stmts: Array<{ sql: string; args: InArgs }> = [];
    FILM_SEED.forEach(([cat, title, vertical], i) => {
      stmts.push({
        sql: `INSERT INTO portfolio_items (kind, title, brand, category, media_type, media_url, thumb_url, vertical, featured, sort_order)
              VALUES ('film', ?, '', ?, '', '', '', ?, ?, ?)`,
        args: [title, cat, vertical, i < 7 ? 1 : 0, i + 1],
      });
    });
    PHOTO_CATS.forEach((cat, i) => {
      stmts.push({
        sql: `INSERT INTO portfolio_items (kind, title, brand, category, media_type, media_url, thumb_url, vertical, featured, sort_order)
              VALUES ('photo', ?, '', ?, '', '', '', 0, ?, ?)`,
        args: [`사진 ${String(i + 1).padStart(2, "0")}`, cat, i < 27 ? 1 : 0, i + 1],
      });
    });
    stmts.push({ sql: "INSERT INTO settings (key, value) VALUES ('__seeded', '1')", args: [] });
    await c.batch(stmts, "write");
  }
}

export async function db(): Promise<Client> {
  const c = getClient();
  if (!ready) {
    ready = migrate(c).catch((e) => {
      ready = null;
      throw e;
    });
  }
  await ready;
  return c;
}

/** 편의 함수: 여러 행 조회 */
export async function all<T = Record<string, unknown>>(sql: string, args: InArgs = []): Promise<T[]> {
  const c = await db();
  const r = await c.execute({ sql, args });
  return r.rows.map((row) => toPlain(row) as T);
}

/** 편의 함수: 한 행 조회 */
export async function one<T = Record<string, unknown>>(sql: string, args: InArgs = []): Promise<T | null> {
  const rows = await all<T>(sql, args);
  return rows[0] ?? null;
}

/** 편의 함수: 실행 (INSERT/UPDATE/DELETE) → 마지막 id */
export async function run(sql: string, args: InArgs = []): Promise<number> {
  const c = await db();
  const r = await c.execute({ sql, args });
  return r.lastInsertRowid !== undefined ? Number(r.lastInsertRowid) : 0;
}

function toPlain(row: Row): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(row)) {
    const v = (row as unknown as Record<string, unknown>)[k];
    o[k] = typeof v === "bigint" ? Number(v) : v;
  }
  return o;
}

export function parseJSON<T>(v: unknown, fallback: T): T {
  if (typeof v !== "string" || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}
