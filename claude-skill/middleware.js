import { readSession } from './lib/session.js';

// 로그인 화면과 링크 미리보기에 필요한 파일만 열어 두고, 나머지는 모두 비밀번호를 거친다
const OPEN = /^\/(?:login(?:\.html|\.js|\.css)?|setup|api\/(?:login|setup|record)|fonts\/[\w.-]+|icon\.svg|apple-touch-icon\.png|og\.png|favicon\.ico)$/;

export default async function middleware(request) {
  const url = new URL(request.url);
  if (OPEN.test(url.pathname) || (await readSession(request).catch(() => null))) return;
  if (url.pathname.startsWith('/api/')) return new Response('{"error":"login"}', { status: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  return new Response(null, { status: 307, headers: { Location: new URL('/login', url).href, 'Cache-Control': 'no-store' } });
}
