import { randomBytes } from 'node:crypto';
import { fail, json, readBody, sql } from '../lib/db.js';
import { locked, signedIn } from '../lib/gate.js';
import { sha } from '../lib/password.js';

// 기록 열쇠: 다른 환경의 작업방이 사용 기록을 보낼 때만 쓴다. 읽기는 못 하고, DB에는 지문만 남긴다
export async function GET(request) {
  try {
    if (!(await signedIn(request))) return locked();
    const [r] = await sql(["SELECT 1 AS x FROM settings WHERE k='record_key'"]); return json({ exists: r.length > 0 });
  } catch (e) { return fail(e); }
}
export async function POST(request) {
  try {
    if (!(await signedIn(request))) return locked();
    if (!(await readBody(request))) return json({ error: 'bad' }, 400);
    const key = `csk_${randomBytes(64).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 43)}`; // '-'가 있으면 길게 눌러 복사할 때 일부만 잡힌다
    await sql(["INSERT INTO settings(k,v) VALUES('record_key',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", sha(key)]);
    return json({ key });
  } catch (e) { return fail(e); }
}
