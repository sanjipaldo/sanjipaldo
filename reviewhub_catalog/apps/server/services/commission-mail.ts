// 매월 1일 판매 수수료 청구서 메일(2026-12-01 관리자 요청 "10% 판매수수료로 계약된 곳은 매월 1일에, 예를 들어 11월 1일~30일 총 판매 매출
// 1,000만원(배송비 제외)이면 100만원을 영업대행 판매 수수료로 (주) 두고홀딩스에 입금해 달라고 — 그때에 맞춰 자동으로").
// - 보내는 때·대상·한 번만은 settlement-mail.ts(planFeeMail · runSettlementMail)가 정하고, 여기서는 메일 내용만 만듭니다.
// - 금액은 관리자 공급사 정산 '판매 수수료 청구' 탭과 같습니다: 지난달 판매 대금(반품 뺀 금액, 배송비 제외) × 수수료율,
//   입금할 금액 = 세금계산서 신고 화면의 '수수료 부가세 포함' 설정대로(포함이면 그대로, 별도면 + 부가세 10%).
// - 입금 계좌는 관리자가 '정산일 자동 메일' 창에 넣은 (주) 두고홀딩스 계좌(코드·문서에 계좌번호를 넣지 않음).
// - 공급사에게 보이는 글이라 "발주오라"를 쓰지 않습니다.
// - 2026-12-01 이름 '판매 수수료(영업 대행) 정산서'(관리자 요청 "판매 수수료는 월초에 한 번에 받기 때문에 정산서에는 그렇게 나오고, 주 정산이면
//   판매 수수료가 합산해서 익월 초에 10% 판매 수수료(영업 대행) 정산서를 보낸다") — 주 정산·매일 정산 공급사는 주별 판매 수수료(정산서 빗금 칸) 합산 내역.
import { COMMISSION_INVOICE_ITEM, COMMISSION_STATEMENT_NAME, addDays, formatPayoutLabel, formatPeriodLabel, monthRange, weekStartOf, type SupplierSettlementCycle } from "@repo/shared/supplier-portal";
import { COLOR, MAIL_DIVIDER, SITE_URL, escapeHtml, mailCard, mailDocument, mailRow, num, won } from "./mail-design";
import { DEFAULT_PARTNER_NOTIFY_TO } from "./partner-mail";

export type CommissionMailAccount = { bankName: string; accountNumber: string; accountHolder: string };

export type CommissionMailInput = {
  supplierName: string;
  /** 판매 달 "2026-11" */
  month: string;
  /** 입금 기간(다음 달 1~3일) */
  dueFrom: string;
  dueTo: string;
  /** 판매 금액(반품 전) · 반품·취소 · 판매 대금(배송비 제외 = 수수료 기준) */
  saleAmount: number;
  returnAmount: number;
  netAmount: number;
  commissionRate: number;
  /** 판매 수수료(판매 대금 × 수수료율) */
  commission: number;
  /** 세금계산서 금액: 공급가액 · 부가세 · 입금할 금액 */
  amounts: { supply: number; tax: number; total: number };
  vatIncluded: boolean;
  orders: number;
  quantity: number;
  /** 지급 주기 · 주별 판매 수수료(주 정산·매일 정산 — 정산서 빗금 칸의 판매 수수료를 합산). 없으면 한 달 계산만 */
  cycle?: SupplierSettlementCycle;
  periods?: Array<{ label: string; goodsAmount: number; commission: number }>;
  /** 입금받을 계좌(없으면 미리보기용 안내 글) */
  account: CommissionMailAccount | null;
  supplierCenterUrl: string;
};

const monthNumber = (month: string) => Number(month.slice(5, 7));

/** "2026년 11월 01일" */
function fullDate(key: string) {
  const [year, month, day] = key.split("-");
  return `${year}년 ${month}월 ${day}일`;
}

/** "11월 1일 ~ 11월 30일" */
function monthPeriodText(month: string) {
  const range = monthRange(month);
  const day = (key: string) => `${Number(key.slice(5, 7))}월 ${Number(key.slice(8, 10))}일`;
  return `${day(range.start)} ~ ${day(range.end)}`;
}

export function commissionMailSubject(input: Pick<CommissionMailInput, "month" | "dueFrom" | "dueTo" | "amounts" | "commissionRate">) {
  return `[두고푸드] ${monthNumber(input.month)}월 ${input.commissionRate}% ${COMMISSION_STATEMENT_NAME} · ${won(input.amounts.total)} 입금 요청 · ${formatPayoutLabel({ payoutStart: input.dueFrom, payoutEnd: input.dueTo })}`;
}

export function buildCommissionMail(input: CommissionMailInput) {
  const h = escapeHtml;
  const m = monthNumber(input.month);
  const range = monthRange(input.month);
  const due = formatPayoutLabel({ payoutStart: input.dueFrom, payoutEnd: input.dueTo });
  const subject = commissionMailSubject(input);
  const title = `${m}월 ${COMMISSION_STATEMENT_NAME}`;
  // 주 정산·매일 정산: 정산서마다 빗금 칸으로 안내한 판매 수수료를 주별로 합산해 보여 줌
  const periods = (input.periods ?? []).filter((period) => period.goodsAmount !== 0 || period.commission !== 0);
  const periodSum = periods.reduce((sum, period) => sum + period.commission, 0);
  const rounding = periods.length > 0 ? input.commission - periodSum : 0;
  const cycleWord = input.cycle === "daily" ? "날마다" : "주마다";
  const periodLine = `${fullDate(range.start)} ~ ${fullDate(range.end)}`;
  // "(주) 두고홀딩스"가 줄 끝에서 "(주)"와 이름으로 나뉘지 않게(붙는 띄어쓰기)
  const holder = (input.account?.accountHolder || "(주) 두고홀딩스").replace(/^\((주|유)\) /, "($1)\u00a0");
  const greeting = `${input.supplierName} 담당자님, 안녕하세요. 두고푸드입니다.`;
  const lead = `${m}월 물품 대금(판매 금액 100%, 배송비 제외)에 대한 ${input.commissionRate}% ${COMMISSION_STATEMENT_NAME}예요.${periods.length > 0 ? ` ${cycleWord} 보내 드린 정산서에 빗금 칸으로 안내한 판매 수수료를 합산했어요.` : ""} ${due} 사이에 아래 ${holder} 계좌로 입금해 주세요.`;
  const vatText = input.vatIncluded
    ? `부가세 포함 · 공급가액 ${won(input.amounts.supply)} + 부가세 ${won(input.amounts.tax)}`
    : `판매 수수료 ${won(input.commission)} + 부가세 ${won(input.amounts.tax)}`;
  const accountRows: Array<[string, string]> = input.account
    ? [["은행", input.account.bankName], ["계좌번호", input.account.accountNumber], ["예금주", input.account.accountHolder], ["보내는 분", input.supplierName]]
    : [["입금 계좌", "아직 등록되지 않았어요(관리자 '정산일 자동 메일' 창에서 넣어 주세요)"]];

  // ── 글자 본문(그림을 못 보는 메일 앱) ──
  const text = [
    greeting,
    `${title} (${periodLine})`,
    lead,
    "",
    `■ 입금하실 금액: ${won(input.amounts.total)} (${vatText})`,
    `입금 기간: ${due}`,
    ...accountRows.map(([label, value]) => `${label}: ${value}`),
    "보내는 분(입금자명)을 공급사 이름으로 해 주시면 바로 확인할 수 있어요.",
    "",
    ...(periods.length > 0
      ? [`■ 주별 판매 수수료(정산서 빗금 칸 합산)`, ...periods.map((period) => `${period.label}: 물품 대금 ${won(period.goodsAmount)} → 판매 수수료 ${won(period.commission)}`), `합계: ${won(periodSum)}${rounding ? ` (원 단위 반올림 차이 ${won(rounding)} — 한 달 물품 대금 × ${input.commissionRate}%로 청구)` : ""}`, ""]
      : []),
    "■ 판매 수수료 계산",
    `판매 기간: ${monthPeriodText(input.month)}`,
    `판매 금액: ${won(input.saleAmount)}`,
    ...(input.returnAmount > 0 ? [`반품·취소: −${won(input.returnAmount)}`] : []),
    `물품 대금(배송비 제외): ${won(input.netAmount)}`,
    `수수료율: ${input.commissionRate}%`,
    `판매 수수료: ${won(input.commission)}`,
    ...(input.vatIncluded ? [] : [`부가세(10%): ${won(input.amounts.tax)}`]),
    `입금하실 금액: ${won(input.amounts.total)}`,
    ...(input.orders > 0 ? [`주문 ${num(input.orders)}건 · 판매 ${num(input.quantity)}개`] : []),
    "",
    "판매 수수료는 쿠팡·스마트스토어의 판매자 수수료처럼 두고푸드가 판매·마케팅·CS를 대신하는 영업대행 수수료예요. 배송비에는 붙지 않아요.",
    `입금을 확인하면 두고푸드가 판매 수수료 세금계산서(품목 '${COMMISSION_INVOICE_ITEM}')를 발행해 드려요.`,
    "이미 입금하셨다면 이 메일은 넘어가 주세요.",
    "",
    `공급사 센터에서 자세히 보기: ${input.supplierCenterUrl}`,
    "",
    `두고푸드에서 보내는 메일은 ${DEFAULT_PARTNER_NOTIFY_TO} 주소를 사용해요.`,
    `이 메일은 매월 1일 아침 8시에 자동으로 보내 드리는 ${COMMISSION_STATEMENT_NAME}예요.`,
    "금액이 다르거나 궁금한 점이 있으면 이 메일에 답장해 주세요.",
    "(주) 두고홀딩스 · DOOGO FOOD · doogofood.site"
  ].join("\n");

  // ── HTML 본문 ──
  const accountBox = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;background:#ffffff;border:1px solid ${COLOR.line};border-radius:14px">
<tr><td style="padding:14px 16px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${accountRows.map(([label, value], index) => `<tr>
<td style="padding:${index === 0 ? "0" : "8px"} 12px 0 0;color:${COLOR.mute};font-size:14.5px;line-height:1.5;font-weight:600;vertical-align:top;white-space:nowrap">${h(label)}</td>
<td align="right" style="padding:${index === 0 ? "0" : "8px"} 0 0;color:${label === "계좌번호" ? COLOR.ink : COLOR.body};font-size:${label === "계좌번호" ? "17px" : "15px"};line-height:1.5;font-weight:${label === "계좌번호" ? 800 : 700};vertical-align:top;word-break:keep-all;overflow-wrap:anywhere;letter-spacing:${label === "계좌번호" ? "0.2px" : "0"}">${h(value)}</td>
</tr>`).join("")}</table></td></tr></table>`;
  const amountCard = mailCard("💳", "입금하실 금액", `<div><span class="dg-big" style="font-size:34px;line-height:42px;font-weight:800;color:${COLOR.ink};letter-spacing:-0.6px">${h(num(input.amounts.total))}</span><span style="font-size:17px;font-weight:700;color:${COLOR.pale};margin-left:6px">원</span></div>
<div style="margin-top:8px"><span style="display:inline-block;vertical-align:middle;padding:4px 10px;border-radius:8px;color:#0b7a43;background:#e3f6ec;font-size:14px;line-height:20px;font-weight:700">${h(input.vatIncluded ? "부가세 포함" : "부가세 10% 포함한 금액")}</span></div>
<p style="margin:14px 0 0;font-size:15px;line-height:1.6;color:${COLOR.mute};word-break:keep-all"><b style="color:${COLOR.sub}">${h(due)}</b> 사이에 아래 계좌로 입금해 주세요.</p>
${accountBox}
<p style="margin:12px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};word-break:keep-all">보내는 분(입금자명)을 공급사 이름으로 해 주시면 바로 확인할 수 있어요.</p>`);

  const calcRows = [
    mailRow("판매 기간", monthPeriodText(input.month), { first: true }),
    mailRow("판매 금액", won(input.saleAmount)),
    input.returnAmount > 0 ? mailRow("반품·취소", `−${won(input.returnAmount)}`) : "",
    mailRow("물품 대금(배송비 제외)", won(input.netAmount)),
    mailRow("수수료율", `${input.commissionRate}%`),
    MAIL_DIVIDER,
    input.vatIncluded
      ? mailRow("판매 수수료", won(input.commission), { strong: true, note: `공급가액 ${won(input.amounts.supply)} + 부가세 ${won(input.amounts.tax)}` })
      : `${mailRow("판매 수수료", won(input.commission))}${mailRow("부가세(10%)", won(input.amounts.tax))}${mailRow("입금하실 금액", won(input.amounts.total), { strong: true })}`
  ].join("");
  const calcCard = mailCard("🧾", "판매 수수료 계산", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${calcRows}</table>
${input.orders > 0 ? `<p style="margin:14px 0 0;font-size:14px;line-height:1.6;color:${COLOR.mute};word-break:keep-all">${m}월 주문 <b style="color:${COLOR.sub}">${h(num(input.orders))}건</b> · 판매 <b style="color:${COLOR.sub}">${h(num(input.quantity))}개</b></p>` : ""}
<p style="margin:10px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};word-break:keep-all">판매 수수료는 쿠팡·스마트스토어의 판매자 수수료처럼 두고푸드가 판매·마케팅·CS를 대신하는 영업대행 수수료예요. 배송비에는 붙지 않아요.</p>`);

  const periodCard = periods.length > 0
    ? mailCard("🗓️", "주별 판매 수수료 (정산서 빗금 칸 합산)", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${periods.map((period, index) => mailRow(period.label, won(period.commission), { first: index === 0, note: `물품 대금 ${won(period.goodsAmount)} × ${input.commissionRate}%` })).join("")}
${MAIL_DIVIDER}
${mailRow("합계", won(periodSum), { strong: true, note: rounding ? `원 단위 반올림 차이 ${won(rounding)} — 한 달 물품 대금 × ${input.commissionRate}%로 청구해요` : null })}</table>
<p style="margin:14px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};word-break:keep-all">${h(cycleWord)} 보내 드린 정산서의 빗금 칸(판매 수수료 · 물품 대금만)을 이번 정산서에서 한 번에 받아요. 취소·반품만 있던 주는 마이너스로 빠져요.</p>`)
    : "";

  const invoiceCard = mailCard("📄", "세금계산서", `<p style="margin:0;font-size:14.5px;line-height:1.65;color:${COLOR.body};word-break:keep-all">입금을 확인하면 두고푸드가 판매 수수료 세금계산서를 발행해 드려요.</p>
<p style="margin:8px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};word-break:keep-all">품목 '${h(COMMISSION_INVOICE_ITEM)}(${m}월분)' · 공급사 관리에 등록된 사업자등록번호로 발행해요.</p>`);

  const html = mailDocument({
    subject,
    preheader: `${won(input.amounts.total)} 입금 요청 · ${due} · ${holder} 계좌`,
    title,
    periodLine,
    greeting,
    lead,
    cards: [amountCard, periodCard, calcCard, invoiceCard].filter(Boolean),
    notes: `<tr><td class="dg-px" style="padding:22px 36px 0">
<p style="margin:0;font-size:14.5px;line-height:1.7;color:${COLOR.mute};word-break:keep-all">이미 입금하셨다면 이 메일은 넘어가 주세요.</p>
</td></tr>`,
    cta: `<a href="${h(input.supplierCenterUrl)}" style="display:inline-block;padding:15px 30px;border-radius:999px;background:${COLOR.button};color:#ffffff;font-size:16px;line-height:22px;font-weight:700;text-decoration:none;word-break:keep-all">공급사 센터에서 자세히 보기 →</a>`,
    autoLine: `이 메일은 매월 1일 아침 8시에 자동으로 보내 드리는 ${COMMISSION_STATEMENT_NAME}예요.`
  });
  return { subject, html, text };
}

/** 관리자 '예시 청구 메일 미리보기'(오늘 보낼 곳이 없을 때) — 가짜 공급사(주 정산) · 지난달 물품 대금 1,000만원 × 10%, 주별 합산 내역 포함 */
export function sampleCommissionMail(today: string, account: CommissionMailAccount | null, vatIncluded = true) {
  const thisMonth = today.slice(0, 7);
  const [year, month] = thisMonth.split("-").map(Number);
  const previous = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
  const commission = 1_000_000;
  // 주(월~일)마다 나눈 예시 물품 대금(합계 1,000만원)
  const range = monthRange(previous);
  const weeks: Array<{ start: string; end: string }> = [];
  for (let weekStart = weekStartOf(range.start); weekStart <= range.end; weekStart = addDays(weekStart, 7)) {
    weeks.push({ start: weekStart < range.start ? range.start : weekStart, end: addDays(weekStart, 6) > range.end ? range.end : addDays(weekStart, 6) });
  }
  const weights = weeks.map((week) => (Date.parse(`${week.end}T00:00:00Z`) - Date.parse(`${week.start}T00:00:00Z`)) / 86_400_000 + 1);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let left = 10_000_000;
  const periods = weeks.map((week, index) => {
    const goodsAmount = index === weeks.length - 1 ? left : Math.round((10_000_000 * weights[index]) / totalWeight / 1000) * 1000;
    left -= goodsAmount;
    return { label: formatPeriodLabel(week), goodsAmount, commission: Math.round(goodsAmount / 10) };
  });
  const amounts = vatIncluded ? { supply: 909_091, tax: 90_909, total: commission } : { supply: commission, tax: 100_000, total: 1_100_000 };
  return buildCommissionMail({
    supplierName: "예시 공급사(봄날농원)",
    month: previous,
    dueFrom: `${thisMonth}-01`,
    dueTo: `${thisMonth}-03`,
    saleAmount: 10_480_000,
    returnAmount: 480_000,
    netAmount: 10_000_000,
    commissionRate: 10,
    commission,
    amounts,
    vatIncluded,
    orders: 412,
    quantity: 455,
    cycle: "weekly",
    periods,
    account,
    supplierCenterUrl: `${SITE_URL}/supplier/sales`
  });
}
