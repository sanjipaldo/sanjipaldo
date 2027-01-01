import { json, sql } from './db.js';
import { clearCookie, readSession } from './session.js';

// 쿠키 서명이 맞고, 그 뒤로 비밀번호가 바뀌지 않았는지 본다
export async function signedIn(request) {
  const v = await readSession(request); if (!v) return false;
  const [r] = await sql(["SELECT v FROM settings WHERE k='version'"]); return r.length > 0 && r[0].v === v;
}
export const locked = () => json({ error: 'login' }, 401, { 'Set-Cookie': clearCookie });
