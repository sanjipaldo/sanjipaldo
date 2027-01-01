import { fail, json, readBody, sql } from '../lib/db.js';
import { clearCookie, readSession } from '../lib/session.js';

const signedIn = async (request) => { const v = await readSession(request); if (!v) return false; const [r] = await sql(["SELECT v FROM settings WHERE k='version'"]); return r.length > 0 && r[0].v === v; };
const locked = () => json({ error: 'login' }, 401, { 'Set-Cookie': clearCookie });

export async function GET(request) {
  try {
    if (!(await signedIn(request))) return locked();
    const [projects, rooms, uses] = await sql(['SELECT room,name,kind,url,auto FROM projects'], ['SELECT id,repo,first,last FROM rooms'], ['SELECT room,skill,day,how,req FROM usage ORDER BY day DESC']);
    const all = new Map(projects.map((p) => [p.room, { ...p, auto: p.auto !== '0', seen: false, uses: [] }]));
    const of = (id) => { if (!all.has(id)) all.set(id, { room: id, name: null, kind: null, url: null, auto: true, seen: false, uses: [] }); return all.get(id); };
    rooms.forEach((r) => Object.assign(of(r.id), { seen: true, repo: r.repo, first: r.first, last: r.last }));
    uses.forEach(({ room, ...u }) => of(room).uses.push(u));
    return json({ projects: [...all.values()] });
  } catch (e) { return fail(e); }
}

// 프로젝트 이름과 주소를 고친다
export async function POST(request) {
  try {
    if (!(await signedIn(request))) return locked();
    const b = await readBody(request), name = b && typeof b.name === 'string' ? b.name.trim().slice(0, 60) : '', url = b && typeof b.url === 'string' ? b.url.trim().slice(0, 200) : '';
    if (!b || !/^\w{20,40}$/.test(b.room || '') || !name) return json({ error: 'bad' }, 400);
    if (url) { try { if (!/^https?:$/.test(new URL(url).protocol)) throw 0; } catch { return json({ error: 'url' }, 400); } }
    const [known] = await sql(['SELECT room FROM projects WHERE room=? UNION SELECT id FROM rooms WHERE id=?', b.room, b.room]);
    if (!known.length) return json({ error: 'bad' }, 404);
    await sql(['INSERT INTO projects(room,name,url) VALUES(?,?,?) ON CONFLICT(room) DO UPDATE SET name=excluded.name,url=excluded.url', b.room, name, url || null]);
    return json({ ok: true });
  } catch (e) { return fail(e); }
}
