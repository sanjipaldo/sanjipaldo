import "server-only";
import { createClient, type Client, type InArgs, type Row } from "@libsql/client";
import { BlobPreconditionFailedError, get as blobGet, put as blobPut } from "@vercel/blob";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SEED_FILMS, SEED_PHOTOS, SEED_SETTINGS } from "./media-seed";

/**
 * DB 연결 (세 가지 방식)
 * 1) 로컬 개발: DATABASE_URL 미설정 시 ./data/doogo.db 파일 DB
 * 2) Turso: DATABASE_URL=libsql://… + DATABASE_AUTH_TOKEN
 * 3) Vercel Blob: Vercel 프로젝트에 Blob 저장소가 연결돼 있고(BLOB_STORE_ID 또는 BLOB_READ_WRITE_TOKEN)
 *    DATABASE_URL이 없으면, DB 파일 하나를 비공개 Blob에 저장해요.
 *    읽을 때는 바뀐 경우에만 내려받고, 쓸 때는 ETag 조건부 업로드로 동시 저장 충돌을 막아요.
 *    문의·예약이 많지 않은 회사 사이트에 맞춘 방식이에요. 규모가 커지면 Turso로 옮기세요.
 */
let client: Client | null = null;
let ready: Promise<void> | null = null;

export function blobMode(): boolean {
  if (process.env.DATABASE_URL) return false;
  return Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
}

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
    blob_path TEXT,                  -- Blob 저장 방식일 때 파일 위치 (data는 비움)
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
  `CREATE TABLE IF NOT EXISTS admin_account (
    id INTEGER PRIMARY KEY CHECK (id = 1), -- 마스터 관리자 한 명
    password_hash TEXT,              -- 비어 있으면 환경 변수 ADMIN_PASSWORD로 로그인
    name TEXT, phone TEXT,
    email TEXT,                      -- 인증을 마친 비밀번호 찾기 이메일
    email_verified_at TEXT,
    pending_email TEXT, pending_code_hash TEXT, pending_expires_at INTEGER, pending_attempts INTEGER DEFAULT 0,
    session_version INTEGER NOT NULL DEFAULT 1, -- 올리면 다른 기기의 로그인이 풀려요
    password_changed_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS admin_reset_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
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

/** 스키마가 바뀌면 올려요 (Blob 방식에서 다시 마이그레이션할지 판단) */
const SCHEMA_VERSION = 4;

async function migrate(c: Client) {
  for (const sql of SCHEMA) await c.execute(sql);
  const cols = await c.execute("PRAGMA table_info(attachments)");
  if (!cols.rows.some((r) => r.name === "blob_path")) await c.execute("ALTER TABLE attachments ADD COLUMN blob_path TEXT");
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
  const media = await c.execute("SELECT value FROM settings WHERE key = '__media_v1'");
  if (media.rows.length === 0) await seedMedia(c);
}

/**
 * 기본 미디어(public/media)를 한 번만 채워요.
 * - 포트폴리오: 비어 있는 '교체 예정' 자리에만 넣고, 남는 빈자리는 지워요. 관리자가 넣은 작업은 그대로.
 * - 설정(히어로 영상·고객사 로고·스튜디오 사진): 값이 비어 있을 때만 채워요.
 */
async function seedMedia(c: Client) {
  const stmts: Array<{ sql: string; args: InArgs }> = [];
  for (const [kind, items] of [
    ["film", SEED_FILMS],
    ["photo", SEED_PHOTOS],
  ] as const) {
    const ph = await c.execute({
      sql: "SELECT id FROM portfolio_items WHERE kind = ? AND media_url = '' ORDER BY featured DESC, sort_order, id",
      args: [kind],
    });
    const ids = ph.rows.map((r) => Number(r.id));
    items.forEach((it, i) => {
      if (i >= ids.length) return;
      stmts.push({
        sql: `UPDATE portfolio_items SET title = ?, brand = ?, category = ?, media_type = ?, media_url = ?, thumb_url = ?, vertical = ?, featured = 1, sort_order = ?
              WHERE id = ?`,
        args: [it.title, it.brand, it.category, it.media_type, it.media_url, it.thumb_url, it.vertical, i + 1, ids[i]],
      });
    });
    for (const id of ids.slice(items.length)) stmts.push({ sql: "DELETE FROM portfolio_items WHERE id = ?", args: [id] });
  }
  for (const [k, v] of Object.entries(SEED_SETTINGS)) {
    stmts.push({
      sql: `INSERT INTO settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value IS NULL OR settings.value = ''`,
      args: [k, v],
    });
  }
  stmts.push({ sql: "INSERT INTO settings (key, value) VALUES ('__media_v1', '1')", args: [] });
  await c.batch(stmts, "write");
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

/* ── Vercel Blob 저장 방식 ── */
const BLOB_DB = "db/doogo.sqlite";
const LOCAL_DB = path.join(os.tmpdir(), "doogo-blob.sqlite");
const FRESH_MS = 1500; // 이 시간 안에는 다시 확인하지 않고 내 사본을 읽어요
let etag: string | null = null;
let checkedAt = 0;
let queue: Promise<unknown> = Promise.resolve();

/** 한 서버 안에서는 DB 작업을 한 줄로 세워요 (파일 교체 중 조회 방지) */
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn, fn);
  queue = p.catch(() => undefined);
  return p;
}

function closeLocal() {
  if (client) {
    try {
      client.close();
    } catch {}
    client = null;
  }
}

async function openLocal(): Promise<Client> {
  closeLocal();
  client = createClient({ url: `file:${LOCAL_DB}` });
  // 쓰기 직후 파일 하나에 모든 내용이 들어가도록
  await client.execute("PRAGMA journal_mode=DELETE");
  return client;
}

async function push(create: boolean) {
  const bytes = readFileSync(LOCAL_DB);
  const res = await blobPut(BLOB_DB, bytes, {
    access: "private",
    addRandomSuffix: false,
    contentType: "application/vnd.sqlite3",
    ...(create || !etag ? { allowOverwrite: false } : { ifMatch: etag }),
  });
  etag = res.etag;
  checkedAt = Date.now();
}

/** 최신 DB를 내 사본으로 가져와요. force=false면 잠깐 전에 확인했으면 건너뜀 */
async function pull(force: boolean): Promise<Client> {
  if (!force && client && Date.now() - checkedAt < FRESH_MS) return client;
  const r = await blobGet(BLOB_DB, { access: "private", useCache: false, ifNoneMatch: client && etag ? etag : undefined });
  checkedAt = Date.now();
  if (r && r.statusCode === 304 && client) return client;
  if (!r) {
    // 처음 실행: 새 DB를 만들어 올려요. 다른 서버가 먼저 만들었으면 그걸 받아요.
    closeLocal();
    rmSync(LOCAL_DB, { force: true });
    etag = null;
    const c = await openLocal();
    await migrate(c);
    await c.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    try {
      await push(true);
    } catch (e) {
      closeLocal();
      const again = await blobGet(BLOB_DB, { access: "private", useCache: false });
      if (!again || again.statusCode !== 200) throw e;
      await replaceLocal(again.stream, again.blob.etag);
    }
    return client!;
  }
  if (r.statusCode !== 200) throw new Error("DB를 불러오지 못했어요.");
  await replaceLocal(r.stream, r.blob.etag);
  return client!;
}

async function replaceLocal(stream: ReadableStream<Uint8Array>, tag: string) {
  const buf = Buffer.from(await new Response(stream).arrayBuffer());
  closeLocal();
  rmSync(`${LOCAL_DB}-journal`, { force: true });
  writeFileSync(LOCAL_DB, buf);
  etag = tag;
  const c = await openLocal();
  const v = await c.execute("PRAGMA user_version");
  if (Number(v.rows[0]?.user_version ?? 0) < SCHEMA_VERSION) {
    await migrate(c);
    await c.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    await push(false);
  }
}

async function blobRead<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  return locked(async () => fn(await pull(false)));
}

async function blobWrite<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  return locked(async () => {
    for (let attempt = 0; ; attempt++) {
      const c = await pull(true);
      const result = await fn(c);
      try {
        await push(false);
        return result;
      } catch (e) {
        // 그 사이 다른 서버가 저장했으면 최신본을 받아 다시 실행해요
        if (e instanceof BlobPreconditionFailedError && attempt < 8) {
          await new Promise((r) => setTimeout(r, 40 + Math.random() * 120 * (attempt + 1)));
          continue;
        }
        closeLocal();
        etag = null;
        throw e;
      }
    }
  });
}

const WRITE_SQL = /^\s*(insert|update|delete|replace|create|alter|drop)\b/i;

async function exec(sql: string, args: InArgs) {
  if (!blobMode()) {
    const c = await db();
    return c.execute({ sql, args });
  }
  return WRITE_SQL.test(sql) ? blobWrite((c) => c.execute({ sql, args })) : blobRead((c) => c.execute({ sql, args }));
}

/** 편의 함수: 여러 행 조회 */
export async function all<T = Record<string, unknown>>(sql: string, args: InArgs = []): Promise<T[]> {
  const r = await exec(sql, args);
  return r.rows.map((row) => toPlain(row) as T);
}

/** 편의 함수: 한 행 조회 */
export async function one<T = Record<string, unknown>>(sql: string, args: InArgs = []): Promise<T | null> {
  const rows = await all<T>(sql, args);
  return rows[0] ?? null;
}

/** 편의 함수: 실행 (INSERT/UPDATE/DELETE) → 마지막 id */
export async function run(sql: string, args: InArgs = []): Promise<number> {
  const r = await (blobMode() ? blobWrite((c) => c.execute({ sql, args })) : exec(sql, args));
  return r.lastInsertRowid !== undefined ? Number(r.lastInsertRowid) : 0;
}

/** 편의 함수: 실행 → 바뀐 행 수 (한 번만 쓰는 토큰처럼 '내가 바꿨는지'가 중요할 때) */
export async function runCount(sql: string, args: InArgs = []): Promise<number> {
  const r = await (blobMode() ? blobWrite((c) => c.execute({ sql, args })) : exec(sql, args));
  return r.rowsAffected;
}

/** 여러 쓰기를 한 번에 실행 (Blob 방식에서는 내려받기·올리기를 한 번만 해요) */
export async function runBatch(stmts: Array<{ sql: string; args?: InArgs }>): Promise<void> {
  if (stmts.length === 0) return;
  const list = stmts.map((st) => ({ sql: st.sql, args: st.args ?? [] }));
  if (blobMode()) await blobWrite((c) => c.batch(list, "write"));
  else await (await db()).batch(list, "write");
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
