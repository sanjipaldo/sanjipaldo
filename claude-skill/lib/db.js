// Turso HTTP API. 주소와 열쇠는 Vercel 환경 변수에만 있다.
export async function sql(...stmts) {
  const requests = stmts.map(([q, ...args]) => ({ type: 'execute', stmt: { sql: q, args: args.map((v) => (v == null ? { type: 'null' } : { type: 'text', value: String(v) })) } }));
  const r = await fetch(`${process.env.TURSO_URL}/v2/pipeline`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.TURSO_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [...requests, { type: 'close' }] }), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`db ${r.status}`);
  return (await r.json()).results.slice(0, -1).map((x) => {
    if (x.type === 'error') throw new Error(`db ${x.error.code || 'error'}`);
    const { cols, rows, affected_row_count: changed } = x.response.result;
    return Object.assign(rows.map((row) => Object.fromEntries(row.map((c, i) => [cols[i].name, c.value ?? null]))), { changed });
  });
}
export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

// 다른 사이트에서 몰래 보낸 요청을 막고 본문을 읽는다
export async function readBody(request) {
  const origin = request.headers.get('origin');
  if (!/^application\/json/.test(request.headers.get('content-type') || '') || (origin && new URL(origin).host !== request.headers.get('host'))) return null;
  const text = await request.text();
  if (text.length > 4000) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
export const fail = (e) => { console.error(e.message); return json({ error: 'server' }, 500); };
