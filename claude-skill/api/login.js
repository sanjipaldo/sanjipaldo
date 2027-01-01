import { fail, json, readBody, sql } from '../lib/db.js';
import { checkPassword, sha } from '../lib/password.js';
import { clearCookie, makeCookie } from '../lib/session.js';

const WINDOW = 15 * 60, PER_IP = 8, ALL = 200;

// 비밀번호가 정해졌는지 알려 준다
export async function GET() {
  try { const [r] = await sql(["SELECT 1 AS x FROM settings WHERE k='password'"]); return json({ ready: r.length > 0 }); } catch (e) { return fail(e); }
}

export async function POST(request) {
  try {
    const body = await readBody(request), pw = body && typeof body.password === 'string' ? body.password.trim() : '';
    if (!pw || pw.length > 200) return json({ error: 'bad' }, 400);
    const now = Math.floor(Date.now() / 1000), ip = sha(`${process.env.SESSION_SECRET}|${request.headers.get('x-real-ip') || 'unknown'}`).slice(0, 24);
    // 먼저 한 번 쓴 것으로 적고 센다. 한꺼번에 보내도 횟수를 넘기지 못한다
    const [, , mine, all, rows] = await sql(
      ['DELETE FROM tries WHERE CAST(at AS INTEGER) < CAST(? AS INTEGER)', now - WINDOW], ['INSERT INTO tries(ip,at) VALUES(?,?)', ip, now],
      ['SELECT count(*) AS n FROM tries WHERE ip=?', ip], ['SELECT count(*) AS n FROM tries'], ["SELECT k,v FROM settings WHERE k IN ('password','version')"]);
    if (Number(mine[0].n) > PER_IP || Number(all[0].n) > ALL) return json({ error: 'wait' }, 429);
    const set = Object.fromEntries(rows.map((r) => [r.k, r.v]));
    if (!set.password) return json({ error: 'unset' }, 409);
    if (!(await checkPassword(pw, set.password))) return json({ error: 'wrong', left: PER_IP - Number(mine[0].n) }, 401);
    await sql(['DELETE FROM tries WHERE ip=?', ip]);
    return json({ ok: true }, 200, { 'Set-Cookie': await makeCookie(set.version || '1') });
  } catch (e) { return fail(e); }
}

export const DELETE = () => json({ ok: true }, 200, { 'Set-Cookie': clearCookie });
