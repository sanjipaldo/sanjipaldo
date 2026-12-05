import "server-only";
import type { SiteSettings } from "./settings-shared";
import { won, type QuoteLine, PHOTO_PACKAGES, VIDEO_PACKAGES, COMBO_HALF, COMBO_ONE, POLICIES } from "./pricing";

export function siteUrl(): string {
  return (process.env.SITE_URL || "http://localhost:3000").replace(/\/$/, "");
}

/** 메일 상단 로고: 공개 주소(https)가 있으면 로고 이미지, 아니면 글자 로고 */
function brandMark(): string {
  const base = siteUrl();
  if (/^https:\/\//.test(base)) {
    return `<img src="${base}/brand/logo.png" alt="DOOGO MEDIA" height="26" style="height:26px;width:auto;border:0;vertical-align:middle">`;
  }
  return '<span style="font-size:20px;font-weight:900;letter-spacing:.02em;color:#141A24;vertical-align:middle">DOOGO <span style="color:#0078FF">MEDIA</span></span>';
}

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function nl2br(v: string) {
  return esc(v).replace(/\n/g, "<br>");
}

type Block =
  | { type: "p"; text: string }
  | { type: "rows"; title?: string; rows: Array<[string, string | undefined | null]> }
  | { type: "lines"; title?: string; lines: QuoteLine[]; total?: number }
  | { type: "button"; label: string; url: string }
  | { type: "note"; text: string }
  | { type: "html"; html: string; text: string };

export function buildMail(opts: { s: SiteSettings; heading: string; blocks: Block[]; footerNote?: string }) {
  const { s } = opts;
  const parts: string[] = [];
  const texts: string[] = [opts.heading, ""];
  for (const b of opts.blocks) {
    if (b.type === "p") {
      parts.push(`<p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#333">${nl2br(b.text)}</p>`);
      texts.push(b.text, "");
    } else if (b.type === "note") {
      parts.push(`<p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:#888">${nl2br(b.text)}</p>`);
      texts.push(b.text, "");
    } else if (b.type === "rows") {
      const rows = b.rows.filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== "");
      if (b.title) {
        parts.push(`<p style="margin:18px 0 8px;font-size:13px;font-weight:700;color:#111">${esc(b.title)}</p>`);
        texts.push(`■ ${b.title}`);
      }
      parts.push(
        `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 16px;font-size:14px">${rows
          .map(
            ([k, v]) =>
              `<tr><td style="padding:9px 12px;background:#f6f6f4;border-bottom:1px solid #ececec;width:120px;color:#666;vertical-align:top;white-space:nowrap">${esc(
                k,
              )}</td><td style="padding:9px 12px;border-bottom:1px solid #ececec;color:#111;word-break:break-all">${nl2br(String(v))}</td></tr>`,
          )
          .join("")}</table>`,
      );
      for (const [k, v] of rows) texts.push(`- ${k}: ${v}`);
      texts.push("");
    } else if (b.type === "lines") {
      if (b.title) {
        parts.push(`<p style="margin:18px 0 8px;font-size:13px;font-weight:700;color:#111">${esc(b.title)}</p>`);
        texts.push(`■ ${b.title}`);
      }
      parts.push(
        `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 16px;font-size:14px">${b.lines
          .map(
            (l) =>
              `<tr><td style="padding:8px 0;border-bottom:1px solid #ececec;color:#333">${esc(l.label)}${
                l.qty ? ` <span style="color:#888">× ${l.qty}${esc(l.unit || "")}</span>` : ""
              }</td><td style="padding:8px 0;border-bottom:1px solid #ececec;text-align:right;color:#111;white-space:nowrap">${won(l.amount)}</td></tr>`,
          )
          .join("")}${
          b.total !== undefined
            ? `<tr><td style="padding:12px 0;font-weight:700;color:#111">예상 견적 합계 (VAT 별도)</td><td style="padding:12px 0;text-align:right;font-weight:900;font-size:18px;color:#e5195e;white-space:nowrap">${won(
                b.total,
              )}</td></tr>`
            : ""
        }</table>`,
      );
      for (const l of b.lines) texts.push(`- ${l.label}${l.qty ? ` × ${l.qty}${l.unit || ""}` : ""}: ${won(l.amount)}`);
      if (b.total !== undefined) texts.push(`= 예상 견적 합계 (VAT 별도): ${won(b.total)}`);
      texts.push("");
    } else if (b.type === "button") {
      parts.push(
        `<p style="margin:22px 0"><a href="${esc(b.url)}" style="display:inline-block;padding:14px 26px;border-radius:999px;background:#0078FF;color:#fff;font-weight:700;font-size:15px;text-decoration:none">${esc(
          b.label,
        )} →</a></p>`,
      );
      texts.push(`${b.label}: ${b.url}`, "");
    } else if (b.type === "html") {
      parts.push(b.html);
      texts.push(b.text, "");
    }
  }

  const company = [s.company_name, s.address, s.contact_email, s.contact_phone].filter(Boolean).join(" · ");
  const html = `<!doctype html><html lang="ko"><body style="margin:0;padding:0;background:#f3f3f1">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f3f1;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border-radius:16px;overflow:hidden;font-family:'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif">
<tr><td style="height:6px;background:#0078FF"></td></tr>
<tr><td style="padding:26px 32px 6px">${brandMark()}<span style="font-size:12px;color:#99A1B1;margin-left:8px;vertical-align:middle">${esc(
    s.company_name,
  )}</span></td></tr>
<tr><td style="padding:16px 32px 8px"><h1 style="margin:0 0 18px;font-size:22px;line-height:1.4;color:#111">${esc(opts.heading)}</h1>${parts.join("")}</td></tr>
<tr><td style="padding:18px 32px 28px;border-top:1px solid #ececec;font-size:12px;line-height:1.7;color:#999">${
    opts.footerNote ? `${esc(opts.footerNote)}<br>` : ""
  }${esc(company)}</td></tr>
</table></td></tr></table></body></html>`;
  texts.push("—", company);
  if (opts.footerNote) texts.push(opts.footerNote);
  return { html, text: texts.join("\n") };
}

/** 견적표(단가표) 요약 — 메일 본문에 바로 넣는 용도 */
export function priceSummaryBlock(): Block {
  const groups: Array<[string, Array<{ label: string; price: number; desc: string }>]> = [
    ["사진 촬영 패키지", PHOTO_PACKAGES.map((p) => ({ label: p.name, price: p.price, desc: p.desc }))],
    ["영상 촬영 패키지", VIDEO_PACKAGES.map((p) => ({ label: `${p.name} ${p.desc}`, price: p.price, desc: p.sub || "" }))],
    [
      "사진 + 영상 패키지 (동시 촬영 할인)",
      [...COMBO_HALF, ...COMBO_ONE].map((p) => ({ label: `${p.group === "combo" && COMBO_ONE.includes(p) ? "One-day" : "Half-day"} ${p.name}`, price: p.price, desc: p.desc })),
    ],
  ];
  const html = groups
    .map(
      ([title, items]) =>
        `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;color:#111">${esc(title)}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:14px">${items
          .map(
            (i) =>
              `<tr><td style="padding:8px 0;border-bottom:1px solid #ececec;color:#333">${esc(i.label)}<br><span style="font-size:12px;color:#999">${esc(
                i.desc,
              )}</span></td><td style="padding:8px 0;border-bottom:1px solid #ececec;text-align:right;font-weight:700;white-space:nowrap">${won(i.price)}</td></tr>`,
          )
          .join("")}</table>`,
    )
    .join("");
  const policy = `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;color:#111">진행 규정</p><p style="margin:0;font-size:13px;line-height:1.8;color:#555">${POLICIES.map(
    (p) => `${esc(p.title)}: ${esc(p.lines.join(" / "))}`,
  ).join("<br>")}</p>`;
  const text = groups.map(([t, items]) => `■ ${t}\n${items.map((i) => `- ${i.label}: ${won(i.price)}`).join("\n")}`).join("\n\n");
  return {
    type: "html",
    html: `<div style="margin:6px 0 18px;padding:4px 18px 16px;border:1px solid #ececec;border-radius:12px">${html}${policy}<p style="margin:12px 0 0;font-size:12px;color:#999">* 금액은 모두 VAT 별도예요.</p></div>`,
    text,
  };
}

export function fmtDateKo(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || "");
  if (!m) return d || "";
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const wd = ["일", "월", "화", "수", "목", "금", "토"][dt.getDay()];
  return `${Number(m[2])}월 ${Number(m[3])}일(${wd})`;
}
