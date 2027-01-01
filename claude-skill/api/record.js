import { timingSafeEqual } from 'node:crypto';
import { fail, json, sql } from '../lib/db.js';
import { sha } from '../lib/password.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/, HOW = new Set(['skill', 'slash', 'script', 'cli']);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : ''), day = (v) => (DAY.test(v || '') ? v : '');

// 거절한 까닭만 남긴다: none 열쇠가 안 옴, format 모양이 다름, old 지금 열쇠가 아님. 열쇠 값은 남기지 않는다
const refuse = (why, size) => { console.warn('record refused', why, size); return json({ error: 'key', why }, 401); };

// 기록 열쇠를 가진 작업방이 보낸 사용 기록을 더한다. 있던 기록은 바꾸거나 지우지 못한다
export async function POST(request) {
  try {
    const auth = request.headers.get('authorization') || '', m = /(?:^|\s)(csk_[\w-]{43})\s*$/.exec(auth); // 앞에 Bearer를 한 번 더 적은 열쇠도 받는다
    if (!m) return refuse(auth ? 'format' : 'none', auth.length);
    const [k] = await sql(["SELECT v FROM settings WHERE k='record_key'"]);
    if (!k.length || !timingSafeEqual(Buffer.from(sha(m[1])), Buffer.from(k[0].v))) return refuse('old', auth.length);
    const text = await request.text(); if (text.length > 400000) return json({ error: 'big' }, 413);
    let b; try { b = JSON.parse(text); } catch { return json({ error: 'bad' }, 400); }
    if (!b || !/^\w{20,40}$/.test(b.room || '') || !Array.isArray(b.uses) || b.uses.length > 500) return json({ error: 'bad' }, 400);
    const uses = b.uses.filter((u) => Array.isArray(u) && /^[0-9a-f]{20}$/.test(u[0]) && /^[\w.-]{1,80}$/.test(u[1]) && HOW.has(u[3]));
    await sql(
      ["INSERT INTO rooms(id,repo,first,last) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET repo=excluded.repo,first=CASE WHEN excluded.first='' THEN first WHEN first='' THEN excluded.first ELSE min(first,excluded.first) END,last=max(last,excluded.last)", b.room, str(b.repo, 80), day(b.first), day(b.last)],
      ['UPDATE projects SET auto=1 WHERE room=?', b.room],
      ...uses.map((u) => ['INSERT OR IGNORE INTO usage(id,room,skill,day,how,req) VALUES(?,?,?,?,?,?)', u[0], b.room, u[1], day(u[2]), u[3], str(u[4], 120)]));
    return json({ ok: true, saved: uses.length });
  } catch (e) { return fail(e); }
}
