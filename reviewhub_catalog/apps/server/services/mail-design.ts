// 공급사에게 보내는 두고푸드 메일의 공용 디자인(2026-12-01): 정산서 메일(settlement-mail.ts) · 판매 수수료 청구서(commission-mail.ts).
// 포트원 리포트 메일처럼 흰 바탕 · 왼쪽 위 로고 · 큰 제목 · 기간 · 회색 둥근 카드(이모지 아이콘 + 제목 + 가는 줄) · 가운데 버튼 · 아래 안내.
// 메일 앱마다 지원하는 CSS가 달라 표(table)와 글자 속 스타일만 씁니다(아이콘은 그림 대신 이모지 — 그림 차단에도 보임).
import { DEFAULT_PARTNER_NOTIFY_TO } from "./partner-mail";

export const SITE_URL = "https://doogofood.site";
export const MAIL_FONT = "-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',Pretendard,'Malgun Gothic','Noto Sans KR',sans-serif";
export const MAIL_LOGO_URL = `${SITE_URL}/icon-192.png`;
export const COLOR = {
  page: "#f2f4f6",
  card: "#f7f8fa",
  line: "#e5e8eb",
  ink: "#191f28",
  body: "#333d4b",
  sub: "#4e5968",
  mute: "#6b7684",
  faint: "#8b95a1",
  pale: "#b0b8c1",
  brand: "#163300",
  button: "#159565",
  money: "#0b7a43"
};

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
export const num = (value: number) => Math.round(value).toLocaleString("ko-KR");
export const won = (value: number) => `${num(value)}원`;

const h = escapeHtml;

/** 회색 둥근 카드(이모지 아이콘 + 제목 + 가는 줄 + 내용) — 본문 표의 한 줄(<tr>) */
export function mailCard(icon: string, heading: string, body: string) {
  return `<tr><td class="dg-px" style="padding:16px 32px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLOR.card};border-radius:18px">
<tr><td class="dg-card" style="padding:22px 24px 0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="width:38px;font-size:24px;line-height:30px;vertical-align:middle">${icon}</td>
<td style="font-size:19px;line-height:30px;font-weight:800;color:${COLOR.ink};vertical-align:middle;word-break:keep-all">${h(heading)}</td>
</tr></table>
<div style="height:1px;line-height:1px;font-size:1px;background:${COLOR.line};margin-top:16px">&nbsp;</div>
</td></tr>
<tr><td class="dg-card" style="padding:18px 24px 22px">${body}</td></tr>
</table></td></tr>`;
}

/** 카드 안 표의 이름 · 값 한 줄(strong = 굵은 초록 금액, note = 값 아래 작은 글) */
export function mailRow(label: string, value: string, options: { strong?: boolean; note?: string | null; first?: boolean } = {}) {
  return `<tr>
<td style="padding:${options.first ? "0" : "9px"} 12px 0 0;color:${options.strong ? COLOR.ink : COLOR.mute};font-size:15px;line-height:1.5;font-weight:${options.strong ? 800 : 600};vertical-align:top;word-break:keep-all;white-space:nowrap">${h(label)}</td>
<td align="right" style="padding:${options.first ? "0" : "9px"} 0 0;color:${options.strong ? COLOR.money : COLOR.body};font-size:${options.strong ? "17px" : "15px"};line-height:1.5;font-weight:${options.strong ? 800 : 600};vertical-align:top;word-break:keep-all;overflow-wrap:anywhere">${h(value)}${options.note ? `<div style="margin-top:3px;color:${COLOR.faint};font-size:13px;font-weight:500;line-height:1.5;text-align:right">${h(options.note)}</div>` : ""}</td>
</tr>`;
}

/**
 * 빗금 칸 줄(2026-12-01 판매 수수료 — 관리자 요청 "판매 수수료 10%(물품대금만)는 빗금을 쳐서"): 이번 입금에 들어가지 않고 따로 청구하는
 * 금액을 점선 테두리 · 빗금 배경 칸으로 보여 줍니다. 빗금(repeating-linear-gradient)을 그리지 못하는 메일 앱은 연한 배경 + 점선 테두리만 보여요.
 */
export function mailHatchRow(label: string, value: string, note?: string | null) {
  return `<tr><td colspan="2" style="padding:10px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffaf0" style="border:1px dashed #c98f22;border-radius:10px;background-color:#fffaf0;background-image:repeating-linear-gradient(135deg,rgba(201,143,34,0.22) 0px,rgba(201,143,34,0.22) 2px,rgba(255,250,240,0) 2px,rgba(255,250,240,0) 9px)">
<tr><td style="padding:10px 8px 0 12px;color:#5f3d00;font-size:14.5px;line-height:1.5;font-weight:800;vertical-align:top;word-break:keep-all">${h(label)}</td>
<td align="right" style="padding:10px 12px 0 0;color:#5f3d00;font-size:16px;line-height:1.5;font-weight:800;vertical-align:top;white-space:nowrap">${h(value)}</td></tr>
<tr><td colspan="2" style="padding:${note ? "3px 12px 10px" : "0 0 10px"};color:#7a5513;font-size:13px;line-height:1.55;font-weight:600;word-break:keep-all">${note ? h(note) : ""}</td></tr>
</table></td></tr>`;
}

export const MAIL_DIVIDER = `<tr><td colspan="2" style="padding:14px 0 4px"><div style="height:1px;line-height:1px;font-size:1px;background:${COLOR.line}">&nbsp;</div></td></tr>`;

/** 메일 앱마다 버튼 모양이 같게 표 칸에 색을 칠한 버튼(Outlook은 a의 padding을 무시) */
export function mailButton(href: string, label: string, color: string, size: "big" | "small" = "small") {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${color}" style="background:${color};border-radius:${size === "big" ? 14 : 12}px">
<a href="${h(href)}" style="display:block;padding:${size === "big" ? "16px 18px" : "13px 10px"};color:#ffffff;font-size:${size === "big" ? 17 : 15.5}px;line-height:22px;font-weight:800;text-align:center;text-decoration:none;word-break:keep-all;font-family:${MAIL_FONT}">${h(label)}</a>
</td></tr></table>`;
}

export type MailDocumentInput = {
  subject: string;
  /** 받은편지함 미리보기 글 */
  preheader: string;
  title: string;
  periodLine: string;
  greeting: string;
  lead: string;
  /** 인사말 아래 · 카드 위(큰 버튼 등, <tr> 줄) */
  top?: string;
  /** 카드들(mailCard) — 빈 글자도 그대로 한 줄씩 */
  cards: string[];
  /** 카드 아래 안내 칸(<tr> 줄) */
  notes: string;
  /** 가운데 버튼 칸 안쪽 */
  cta: string;
  /** 아래 안내의 가운데 줄(자동으로 보내는 메일이라는 안내) */
  autoLine: string;
  /** 아래 안내의 마지막 줄(없으면 정산 메일 문구 '금액이 다르거나 궁금한 점이 있으면 …', 2026-12-24 비밀번호 재설정 메일은 따로) */
  replyLine?: string;
};

/** 메일 전체(머리 · 로고 · 제목 · 기간 · 인사말 · 카드 · 안내 · 버튼 · 아래 안내) */
export function mailDocument(input: MailDocumentInput) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${h(input.subject)}</title>
<style>@media (max-width:520px){.dg-px{padding-left:16px!important;padding-right:16px!important}.dg-card{padding-left:18px!important;padding-right:18px!important}.dg-h1{font-size:26px!important}.dg-big{font-size:30px!important}}</style></head>
<body style="margin:0;padding:0;background:${COLOR.page};-webkit-text-size-adjust:100%;font-family:${MAIL_FONT};color:${COLOR.ink}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${h(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLOR.page}"><tr><td align="center" style="padding:20px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border-radius:16px;font-family:${MAIL_FONT}">
<tr><td class="dg-px" style="padding:26px 32px 18px;border-bottom:1px solid #d9dde2">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle;padding-right:8px"><img src="${MAIL_LOGO_URL}" width="30" height="30" alt="" style="display:block;width:30px;height:30px;border:0;border-radius:8px"></td>
<td style="vertical-align:middle;font-size:22px;line-height:30px;font-weight:800;color:${COLOR.brand};letter-spacing:-0.4px">두고푸드</td>
<td style="vertical-align:middle;padding-left:8px;font-size:12px;line-height:30px;font-weight:700;color:${COLOR.faint};letter-spacing:0.4px">DOOGO FOOD</td>
</tr></table></td></tr>
<tr><td class="dg-px" style="padding:30px 32px 6px">
<h1 class="dg-h1" style="margin:0;font-size:30px;line-height:1.3;font-weight:800;color:${COLOR.ink};letter-spacing:-0.6px;word-break:keep-all">${h(input.title)}</h1>
<p style="margin:12px 0 0;font-size:17px;line-height:1.5;font-weight:600;color:${COLOR.mute};word-break:keep-all">${h(input.periodLine)}</p>
<p style="margin:18px 0 0;font-size:16px;line-height:1.65;color:${COLOR.body};word-break:keep-all">${h(input.greeting)}<br>${h(input.lead)}</p>
</td></tr>
${[input.top ?? "", ...input.cards].join("\n")}
${input.notes}
<tr><td align="center" class="dg-px" style="padding:30px 32px 6px">
${input.cta}
</td></tr>
<tr><td class="dg-px" style="padding:26px 32px 30px">
<div style="height:1px;line-height:1px;font-size:1px;background:#d9dde2;margin-bottom:18px">&nbsp;</div>
<p style="margin:0;font-size:13px;line-height:1.75;color:${COLOR.faint};word-break:keep-all">· 두고푸드에서 보내는 메일은 <a href="mailto:${DEFAULT_PARTNER_NOTIFY_TO}" style="color:#3182f6;text-decoration:underline">${DEFAULT_PARTNER_NOTIFY_TO}</a> 주소를 사용해요. 비슷한 주소로 온 메일은 주의해 주세요.</p>
<p style="margin:4px 0 0;font-size:13px;line-height:1.75;color:${COLOR.faint};word-break:keep-all">· ${h(input.autoLine)}</p>
<p style="margin:4px 0 0;font-size:13px;line-height:1.75;color:${COLOR.faint};word-break:keep-all">· ${input.replyLine ? h(input.replyLine) : `금액이 다르거나 궁금한 점이 있으면 <b style="color:${COLOR.mute}">이 메일에 답장</b>해 주세요.`}</p>
<p style="margin:14px 0 0;font-size:12.5px;line-height:1.6;color:${COLOR.pale}">(주) 두고홀딩스 · DOOGO FOOD · <a href="${SITE_URL}" style="color:${COLOR.pale};text-decoration:underline">doogofood.site</a></p>
</td></tr>
</table></td></tr></table></body></html>`;
}
