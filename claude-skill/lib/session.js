// 로그인 표시(쿠키)를 만들고 확인한다. 모양은 "만료시각.비밀번호버전.서명"
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const DAYS = 180;

async function sign(text) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET missing');
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export async function makeCookie(version) {
  const body = `${Math.floor(Date.now() / 1000) + DAYS * 86400}.${version}`;
  return `cs=${body}.${await sign(body)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DAYS * 86400}`;
}
export const clearCookie = 'cs=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';

// 맞으면 비밀번호 버전(문자열), 아니면 null
export async function readSession(request) {
  const raw = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith('cs='));
  const m = raw && /^(\d{10})\.(\d{1,12})\.([\w-]{43})$/.exec(raw.slice(3));
  if (!m || Number(m[1]) < Date.now() / 1000) return null;
  return same(await sign(`${m[1]}.${m[2]}`), m[3]) ? m[2] : null;
}
