import { fail, json, readBody, sql } from '../lib/db.js';
import { hashPassword, sha } from '../lib/password.js';
import { makeCookie } from '../lib/session.js';

// 한 번만 쓰는 설정 링크로 비밀번호를 정한다. 정하면 링크는 바로 못 쓰게 되고, 전에 로그인한 기기는 모두 풀린다
export async function POST(request) {
  try {
    const b = await readBody(request);
    if (!b || typeof b.token !== 'string' || b.token.length > 100 || typeof b.password !== 'string' || b.password.length > 200) return json({ error: 'bad' }, 400);
    const pw = b.password.trim();
    if ([...pw].length < 8) return json({ error: 'short' }, 400);
    const version = Date.now(), now = Math.floor(version / 1000);
    const [used] = await sql(["DELETE FROM settings WHERE k='setup' AND v LIKE ? AND CAST(substr(v,66) AS INTEGER) > CAST(? AS INTEGER)", `${sha(b.token)}:%`, now]);
    if (!used.changed) return json({ error: 'link' }, 403);
    await sql(["INSERT INTO settings(k,v) VALUES('password',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", await hashPassword(pw)],
      ["INSERT INTO settings(k,v) VALUES('version',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", version], ['DELETE FROM tries']);
    return json({ ok: true }, 200, { 'Set-Cookie': await makeCookie(version) });
  } catch (e) { return fail(e); }
}
