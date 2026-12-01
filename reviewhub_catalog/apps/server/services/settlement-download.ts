// 정산서 메일의 '정산서 다운로드 받기' 링크(2026-12-01 관리자 요청 "정산서 다운로드 받기 누르면 PDF·엑셀을 공급사가 원하는 대로 내려받게").
// - 로그인 없이 여는 링크라 위조할 수 없게 서명합니다: 토큰 = base64url(JSON {v, s 공급사 이름, i [[주기, 기간]…], x 만료 초}) + "." + HMAC-SHA256.
//   열쇠 = BETTER_AUTH_SECRET에서 이 용도로만 만든 값(운영에서 그 환경 변수가 없으면 링크를 만들지 않음 — 코드에 있는 기본값으로는 서명하지 않음).
// - 링크로 받을 수 있는 것: 메일에 적힌 공급사 · 그 정산 기간의 거래명세서(관리자 '거래명세서'와 같은 문서, 계좌번호는 끝 4자리만)뿐.
// - 열 때마다 지금 기준으로 다시 만들어(반품·취소가 바뀌면 함께 바뀜) 내려 줍니다. 열기만 하고 바꾸는 것은 없습니다(메일 앱 링크 검사에도 안전).
// - 서버 기록에는 형식·주기만 남깁니다(공급사 이름·금액 없음).
import { createHmac, timingSafeEqual } from "node:crypto";
import { invoiceFileName, type InvoiceKind, type SupplierInvoice } from "@repo/shared/supplier-invoice";
import { formatPayoutLabel, formatPeriodLabel, isSettlementPeriod } from "@repo/shared/supplier-portal";
import { maskAccountNumber } from "@repo/shared/supplier-profile";
import { env } from "../_core/env";
import { getSupplierInvoice } from "./supplier-invoice";
import { buildSupplierInvoicePdf, buildSupplierInvoiceXlsx } from "./supplier-invoice-files";

/** 링크를 쓸 수 있는 기간(메일 받은 날부터) */
export const DOWNLOAD_LINK_DAYS = 180;
const SITE_URL = "https://doogofood.site";
/** 메일에 넣는 주소(운영). 내려받기 페이지 안의 버튼은 같은 사이트 주소(/api/…)를 씀 */
export const SETTLEMENT_DOWNLOAD_URL = `${SITE_URL}/api/settlement-mail/download`;
const MAX_ITEMS = 6;
const KINDS: InvoiceKind[] = ["weekly", "monthly", "daily"];

export type SettlementDownloadItem = { kind: InvoiceKind; period: string };
export type SettlementDownloadFormat = "pdf" | "xlsx";
type TokenRead =
  | { ok: true; supplierName: string; items: SettlementDownloadItem[]; expiresAt: string }
  | { ok: false; reason: "invalid" | "expired" | "disabled" };

function linkKey(): Buffer | null {
  const configured = process.env.BETTER_AUTH_SECRET?.trim();
  // 배포된 서버(Vercel·운영)에서 환경 변수가 없으면 서명하지 않음 — 코드에 적힌 기본값으로 서명하면 누구나 링크를 만들 수 있어서
  if (!configured && (process.env.VERCEL_ENV || process.env.NODE_ENV === "production")) return null;
  const secret = configured || env.BETTER_AUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update("doogo-settlement-download-v1").digest();
}

/** 관리자 '예시 메일 미리보기'의 버튼 주소(실제 정산서 없음 — 누르면 안내만) */
export const EXAMPLE_DOWNLOAD_TOKEN = "example";

export function settlementDownloadEnabled() {
  return linkKey() !== null;
}

/** 공급사 · 정산 기간들 → 서명한 링크 토큰(만료 180일). 열쇠가 없으면 null(메일에 버튼을 넣지 않음) */
export function createSettlementDownloadToken(supplierName: string, items: SettlementDownloadItem[], now = Date.now()) {
  const key = linkKey();
  const list = items.filter((item) => KINDS.includes(item.kind) && isSettlementPeriod(item.kind, item.period)).slice(0, MAX_ITEMS);
  if (!key || !supplierName.trim() || list.length === 0) return null;
  const expires = Math.floor(now / 1000) + DOWNLOAD_LINK_DAYS * 86_400;
  const payload = Buffer.from(JSON.stringify({ v: 1, s: supplierName, i: list.map((item) => [item.kind, item.period]), x: expires })).toString("base64url");
  const signature = createHmac("sha256", key).update(payload).digest("base64url");
  return { token: `${payload}.${signature}`, expiresAt: new Date(expires * 1000).toISOString(), items: list };
}

export function readSettlementDownloadToken(token: string | null | undefined, now = Date.now()): TokenRead {
  const key = linkKey();
  if (!key) return { ok: false, reason: "disabled" };
  if (!token || token.length > 3000) return { ok: false, reason: "invalid" };
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "invalid" };
  const expected = createHmac("sha256", key).update(parts[0]).digest();
  const given = Buffer.from(parts[1], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "invalid" };
  let data: { v?: unknown; s?: unknown; i?: unknown; x?: unknown };
  try {
    data = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (data.v !== 1 || typeof data.s !== "string" || !data.s.trim() || typeof data.x !== "number" || !Array.isArray(data.i)) return { ok: false, reason: "invalid" };
  const items: SettlementDownloadItem[] = [];
  for (const entry of data.i.slice(0, MAX_ITEMS)) {
    if (!Array.isArray(entry)) return { ok: false, reason: "invalid" };
    const [kind, period] = entry as [unknown, unknown];
    if (!KINDS.includes(kind as InvoiceKind) || typeof period !== "string" || !isSettlementPeriod(kind as InvoiceKind, period)) return { ok: false, reason: "invalid" };
    items.push({ kind: kind as InvoiceKind, period });
  }
  if (items.length === 0) return { ok: false, reason: "invalid" };
  if (data.x * 1000 < now) return { ok: false, reason: "expired" };
  return { ok: true, supplierName: data.s, items, expiresAt: new Date(data.x * 1000).toISOString() };
}

/** 링크 만료일(한국 날짜) "2027년 5월 30일" */
export function downloadExpiryLabel(expiresAt: string) {
  const [year, month, day] = new Date(Date.parse(expiresAt) + 9 * 3_600_000).toISOString().slice(0, 10).split("-").map(Number);
  return `${year}년 ${month}월 ${day}일`;
}

export const settlementDownloadPageUrl = (token: string) => `${SETTLEMENT_DOWNLOAD_URL}?t=${encodeURIComponent(token)}`;
export const settlementDownloadFileUrl = (token: string, index: number, format: SettlementDownloadFormat, base = SETTLEMENT_DOWNLOAD_URL) =>
  `${base}/file?t=${encodeURIComponent(token)}&n=${index}&format=${format}`;

/** 공급사에게 보내는 거래명세서: 계좌번호는 끝 4자리만(메일·링크는 전달·보관되므로 — 관리자 내려받기 파일은 그대로 전체) */
export function supplierSafeInvoice(invoice: SupplierInvoice): SupplierInvoice {
  return invoice.bank ? { ...invoice, bank: { ...invoice.bank, accountNumber: maskAccountNumber(invoice.bank.accountNumber) } } : invoice;
}

/** 링크로 받는 파일(PDF·엑셀). 토큰이 틀리거나 만료면 error */
export async function settlementDownloadFile(token: string | null | undefined, index: number, format: SettlementDownloadFormat) {
  if (token === EXAMPLE_DOWNLOAD_TOKEN) return { error: "example" } as const;
  const read = readSettlementDownloadToken(token);
  if (!read.ok) return { error: read.reason } as const;
  const item = read.items[index];
  if (!item) return { error: "missing" } as const;
  const invoice = await getSupplierInvoice({ kind: item.kind, period: item.period, supplier: read.supplierName });
  const safe = supplierSafeInvoice(invoice);
  const bytes = format === "pdf" ? await buildSupplierInvoicePdf(safe) : await buildSupplierInvoiceXlsx(safe);
  console.info(`[settlement-mail] download ${JSON.stringify({ format, kind: item.kind })}`);
  return {
    filename: invoiceFileName(invoice, format),
    fallbackName: `doogo-invoice-${invoice.number}.${format}`,
    bytes,
    contentType: format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  } as const;
}

// ── 내려받기 페이지(메일의 '정산서 다운로드 받기' → PDF·엑셀 고르기) ─────────────────────
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;

/** 판매 기간 "2026년 11월 1일 ~ 30일" · "2026년 11월 30일 ~ 12월 6일"(휴대폰 한 줄에 들어가게 같은 해·달은 줄여 씀) */
function periodText(start: string, end: string) {
  const [startYear, startMonth, startDay] = start.slice(0, 10).split("-").map(Number);
  const [endYear, endMonth, endDay] = end.slice(0, 10).split("-").map(Number);
  const head = `${startYear}년 ${startMonth}월 ${startDay}일`;
  if (start === end) return head;
  if (startYear === endYear && startMonth === endMonth) return `${head} ~ ${endDay}일`;
  if (startYear === endYear) return `${head} ~ ${endMonth}월 ${endDay}일`;
  return `${head} ~ ${endYear}년 ${endMonth}월 ${endDay}일`;
}

function itemTitle(item: SettlementDownloadItem, start: string, end: string) {
  if (item.kind === "monthly") return `${Number(item.period.slice(5, 7))}월 정산서`;
  if (start === end) return `${Number(start.slice(5, 7))}월 ${Number(start.slice(8, 10))}일 정산서`;
  return `${formatPeriodLabel({ start, end })} 정산서`;
}

const PAGE_STYLE = `*{box-sizing:border-box}body{margin:0;background:#f2f4f6;color:#191f28;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',Pretendard,'Malgun Gothic','Noto Sans KR',sans-serif;-webkit-text-size-adjust:100%}
.wrap{max-width:560px;margin:0 auto;padding:20px 14px 40px}.sheet{background:#fff;border-radius:18px;overflow:hidden}
.head{display:flex;align-items:center;gap:8px;padding:20px 24px 16px;border-bottom:1px solid #d9dde2}.head img{width:30px;height:30px;border-radius:8px}.head b{font-size:21px;color:#163300;letter-spacing:-.4px}.head span{font-size:12px;font-weight:700;color:#8b95a1;letter-spacing:.4px}
.body{padding:26px 24px 28px}.kicker{margin:0;color:#159565;font-size:14px;font-weight:800}h1{margin:6px 0 0;font-size:28px;line-height:1.3;letter-spacing:-.6px;word-break:keep-all}.sub{margin:10px 0 0;color:#6b7684;font-size:15.5px;line-height:1.6;word-break:keep-all}
.card{margin-top:18px;padding:20px;border-radius:16px;background:#f7f8fa}.card h2{margin:0 0 12px;font-size:18px;word-break:keep-all}.row{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:5px 0;font-size:15px;color:#4e5968}.row span{flex:none;white-space:nowrap}.row b{color:#191f28;text-align:right;word-break:keep-all}
.btns{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}.btn{flex:1 1 150px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:58px;padding:11px 16px;border-radius:14px;color:#fff;font-size:16.5px;font-weight:800;line-height:1.3;text-decoration:none}.btn:active{opacity:.85}.btn.pdf{background:#e5484d}.btn.xlsx{background:#1f8a4c}.btn small{font-size:12px;font-weight:700;opacity:.88}
.warn{margin:14px 0 0;padding:12px 14px;border-radius:12px;background:#fff4e5;color:#8a4b00;font-size:14px;line-height:1.6}
.notes{margin:22px 0 0;padding:0;list-style:none;color:#6b7684;font-size:13.5px;line-height:1.7}.notes li{position:relative;padding-left:12px;word-break:keep-all}.notes li:before{content:"·";position:absolute;left:0}
.help{margin:18px 0 0;color:#8b95a1;font-size:13px;line-height:1.7;word-break:keep-all}.help a{color:#3182f6}.foot{margin:16px 0 0;text-align:center;color:#b0b8c1;font-size:12px}`;

function page(title: string, inner: string) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)} · 두고푸드</title><link rel="icon" href="/favicon-32.png"><style>${PAGE_STYLE}</style></head>
<body><div class="wrap"><div class="sheet"><div class="head"><img src="/icon-192.png" alt=""><b>두고푸드</b><span>DOOGO FOOD</span></div><div class="body">${inner}</div></div><p class="foot">(주) 두고홀딩스 · DOOGO FOOD · doogofood.site</p></div></body></html>`;
}

function messagePage(heading: string, message: string, help = true) {
  return page(heading, `<p class="kicker">정산서 다운로드</p><h1>${escapeHtml(heading)}</h1><p class="sub">${escapeHtml(message)}</p>
${help ? `<p class="help">새 링크가 필요하면 정산 메일에 답장하거나 <a href="mailto:cs.doogo@gmail.com">cs.doogo@gmail.com</a>으로 알려 주세요. 바로 보내 드릴게요.</p>` : ""}`);
}

export type DownloadProblem = "invalid" | "expired" | "disabled" | "missing" | "bad" | "failed" | "example";

/** 링크가 틀렸거나 만료됐을 때 · 파일을 만들지 못했을 때 보여 주는 화면 */
export function downloadProblemPage(reason: DownloadProblem): { status: 200 | 400 | 403 | 404 | 410 | 503; html: string } {
  switch (reason) {
    case "expired":
      return { status: 410, html: messagePage("링크 사용 기간이 지났어요", `보안을 위해 정산서 다운로드 링크는 메일을 받은 날부터 ${DOWNLOAD_LINK_DAYS}일 동안만 쓸 수 있어요.`) };
    case "disabled":
      return { status: 503, html: messagePage("지금은 내려받을 수 없어요", "잠시 뒤 다시 열어 주세요. 메일에 붙은 첨부 파일로도 받을 수 있어요.") };
    case "missing":
      return { status: 404, html: messagePage("정산서를 찾을 수 없어요", "정산 메일의 '정산서 다운로드 받기' 버튼을 다시 눌러 주세요.") };
    case "bad":
      return { status: 400, html: messagePage("주소를 확인해 주세요", "PDF 또는 엑셀 버튼을 다시 눌러 주세요.") };
    case "failed":
      return { status: 503, html: messagePage("정산서를 만들지 못했어요", "잠시 뒤 다시 눌러 주세요. 메일에 붙은 첨부 파일로도 받을 수 있어요.") };
    case "example":
      return { status: 200, html: messagePage("예시 메일의 버튼이에요", "실제 정산 메일에서 이 버튼을 누르면 그 공급사의 정산서를 PDF·엑셀로 골라 내려받는 화면이 열려요.", false) };
    default:
      return { status: 403, html: messagePage("열 수 없는 링크예요", "주소가 잘렸거나 바뀐 것 같아요. 정산 메일의 '정산서 다운로드 받기' 버튼을 다시 눌러 주세요.") };
  }
}

export type DownloadPageEntry = { item: SettlementDownloadItem; invoice: SupplierInvoice | null };

/** 고르는 화면 그리기(DB 없이 — 거래명세서는 불러온 것을 받음): 정산 기간마다 정산 금액 · 입금 예정 · PDF/엑셀 버튼 */
export function renderSettlementDownloadPage(input: { token: string; supplierName: string; expiresAt: string; entries: DownloadPageEntry[] }) {
  const base = "/api/settlement-mail/download";
  const cards = input.entries.map(({ item, invoice }, index) => {
    if (!invoice) {
      return `<section class="card"><h2>${escapeHtml(itemTitle(item, item.period, item.period))}</h2><p class="warn">지금은 이 기간 정산서를 만들 수 없어요. 정산 메일에 답장해 주시면 바로 보내 드릴게요.</p></section>`;
    }
    const payoutRange = { payoutStart: invoice.payoutStart, payoutEnd: invoice.payoutEnd };
    const payout = invoice.payoutStart === invoice.payoutEnd ? formatPayoutLabel(payoutRange) : `${formatPayoutLabel(payoutRange)} 사이`;
    const pdf = settlementDownloadFileUrl(input.token, index, "pdf", base);
    const xlsx = settlementDownloadFileUrl(input.token, index, "xlsx", base);
    return `<section class="card"><h2>${escapeHtml(itemTitle(item, invoice.start, invoice.end))}</h2>
<div class="row"><span>판매 기간</span><b>${escapeHtml(periodText(invoice.start, invoice.end))}</b></div>
<div class="row"><span>정산 금액</span><b>${escapeHtml(won(invoice.settlement.payoutAmount))}</b></div>
<div class="row"><span>입금 예정</span><b>${escapeHtml(payout)}</b></div>
<div class="row"><span>주문</span><b>${escapeHtml(`${invoice.totals.orders.toLocaleString("ko-KR")}건 · 판매 ${invoice.totals.quantity.toLocaleString("ko-KR")}개`)}</b></div>
<div class="btns"><a class="btn pdf" href="${escapeHtml(pdf)}">PDF로 내려받기<small>보관·출력용</small></a><a class="btn xlsx" href="${escapeHtml(xlsx)}">엑셀로 내려받기<small>장부 정리용</small></a></div></section>`;
  });
  const first = input.entries[0];
  const heading = input.entries.length > 1
    ? `정산서 ${input.entries.length}건`
    : first ? itemTitle(first.item, first.invoice?.start ?? first.item.period, first.invoice?.end ?? first.item.period) : "정산서";
  const inner = `<p class="kicker">정산서 다운로드</p><h1>${escapeHtml(heading)}</h1><p class="sub">${escapeHtml(input.supplierName)} 담당자님, 필요한 형식을 골라 내려받으세요.</p>
${cards.join("\n")}
<ul class="notes"><li>PDF는 보관·출력용, 엑셀은 주문별로 정리하거나 장부에 옮길 때 편해요.</li><li>내려받는 파일은 지금 기준의 최신 정산 내용이에요(반품·취소가 바뀌면 함께 바뀌어요).</li><li>보안을 위해 계좌번호는 끝 4자리만 보여요.</li><li>이 링크는 ${escapeHtml(downloadExpiryLabel(input.expiresAt))}까지 쓸 수 있어요. 다른 사람에게 전달하지 마세요.</li></ul>
<p class="help">금액이 다르거나 궁금한 점은 정산 메일에 답장하거나 <a href="mailto:cs.doogo@gmail.com">cs.doogo@gmail.com</a>으로 알려 주세요.</p>`;
  return page(heading, inner);
}

/** '정산서 다운로드 받기'로 여는 페이지(서명 확인 → 거래명세서를 지금 기준으로 불러와 그림) */
export async function settlementDownloadPage(token: string | null | undefined): Promise<{ status: 200 | 400 | 403 | 404 | 410 | 503; html: string }> {
  if (token === EXAMPLE_DOWNLOAD_TOKEN) return downloadProblemPage("example");
  const read = readSettlementDownloadToken(token);
  if (!read.ok || !token) return downloadProblemPage(read.ok ? "invalid" : read.reason);
  const entries: DownloadPageEntry[] = [];
  for (const item of read.items) {
    const invoice = await getSupplierInvoice({ kind: item.kind, period: item.period, supplier: read.supplierName }).catch(() => null);
    entries.push({ item, invoice });
  }
  return { status: 200, html: renderSettlementDownloadPage({ token, supplierName: read.supplierName, expiresAt: read.expiresAt, entries }) };
}
