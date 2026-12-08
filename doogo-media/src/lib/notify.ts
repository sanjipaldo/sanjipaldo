import "server-only";
import { pageLabel } from "./inquiry";
import { SPECIAL_CATEGORY } from "./special";
import { all, one, parseJSON } from "./db";
import { loadInquiryAttachments } from "./files";
import { mailConfig, sendMail } from "./mail";
import { getSettings } from "./settings";
import { buildMail, fmtDateKo, priceSummaryBlock, siteUrl } from "./templates";
import type { QuoteLine } from "./pricing";

export type InquiryRow = {
  id: number;
  type: "quote" | "guide" | "price" | "contact";
  status: string;
  brand: string | null;
  name: string | null;
  email: string;
  phone: string | null;
  link: string | null;
  services: string | null;
  scale: string | null;
  when_text: string | null;
  category: string | null;
  message: string | null;
  ref_work: string | null;
  estimate_total: number | null;
  estimate_items: string | null;
  preferred_date: string | null;
  consent_marketing: number;
  page: string | null;
  admin_memo: string | null;
  created_at: string;
  updated_at: string;
};

export type BookingRow = {
  id: number;
  status: string;
  date: string;
  team: string | null;
  duration: string | null;
  start_time: string | null;
  end_time: string | null;
  company: string | null;
  name: string | null;
  phone: string | null;
  email: string;
  memo: string | null;
  admin_memo: string | null;
  created_at: string;
  updated_at: string;
};

export const INQUIRY_TYPE_LABEL: Record<string, string> = {
  quote: "1분 견적 요청",
  guide: "견적표 받기",
  price: "견적 계산기 요청",
  contact: "1:1 문의",
};

function adminLink(path: string) {
  return `${siteUrl()}${path}`;
}

/** 문의 접수 → 고객 자동 회신 + 관리자 알림 */
export async function notifyInquiry(id: number) {
  const inq = await one<InquiryRow>("SELECT * FROM inquiries WHERE id = ?", [id]);
  if (!inq) return;
  const s = await getSettings();
  const cfg = mailConfig();
  const services = parseJSON<string[]>(inq.services, []);
  const ref = parseJSON<{ title?: string } | null>(inq.ref_work, null);
  const lines = parseJSON<QuoteLine[]>(inq.estimate_items, []);
  const who = inq.brand || inq.name || inq.email;
  const priceUrl = `${siteUrl()}/price`;

  // ── 고객에게 ──
  let cSubject = "";
  let cMail: { html: string; text: string };
  if (inq.type === "quote") {
    cSubject = `[두고미디어] 견적 요청이 접수됐어요 — 단가표를 보내드려요`;
    cMail = buildMail({
      s,
      heading: `${who}님, 견적 요청이 접수됐어요`,
      blocks: [
        { type: "p", text: "두고미디어에 견적을 요청해 주셔서 감사합니다.\n아래에서 패키지 단가표와 예상 견적 계산기를 바로 확인하실 수 있어요." },
        { type: "button", label: "단가표·견적 계산기 보기", url: priceUrl },
        priceSummaryBlock(),
        {
          type: "rows",
          title: "접수 내용",
          rows: [
            ["필요한 작업", services.join(", ")],
            ["작업 규모", inq.scale],
            ["필요 시기", inq.when_text],
            ["참고한 작업", ref?.title],
            ["참고 링크", inq.link],
          ],
        },
        { type: "p", text: "촬영팀이 내용을 확인한 뒤, 맞춤 구성과 견적을 이 메일로 회신드릴게요. (영업일 기준 1일 이내)\n추가로 전달할 자료가 있으면 이 메일에 바로 답장해 주세요." },
      ],
      footerNote: "본 메일은 발신 전용이 아니에요. 답장하시면 촬영팀에게 바로 전달돼요.",
    });
  } else if (inq.type === "guide") {
    cSubject = `[두고미디어] 요청하신 견적표·단가표입니다`;
    cMail = buildMail({
      s,
      heading: `${who}님, 요청하신 견적표를 보내드려요`,
      blocks: [
        { type: "p", text: "두고미디어 패키지 단가표예요. 회사에서 천천히 보시고, 궁금한 점은 이 메일에 답장해 주세요." },
        priceSummaryBlock(),
        { type: "button", label: "견적 계산기로 예상 금액 확인하기", url: priceUrl },
        { type: "p", text: "원하시는 작업과 일정을 알려주시면 촬영팀이 맞춤 구성을 제안드릴게요." },
      ],
      footerNote: "본 메일에 답장하시면 촬영팀에게 바로 전달돼요.",
    });
  } else if (inq.type === "price") {
    cSubject = `[두고미디어] 견적 요청 접수 — 예상 견적 ${Number(inq.estimate_total || 0).toLocaleString("ko-KR")}원`;
    cMail = buildMail({
      s,
      heading: `${who}님, 견적 요청이 접수됐어요`,
      blocks: [
        { type: "p", text: "견적 계산기에서 선택하신 내역이에요. 촬영팀이 확인 후 실제 견적과 일정을 회신드릴게요." },
        lines.length ? { type: "lines", title: "선택하신 항목", lines, total: inq.estimate_total || 0 } : { type: "p", text: "선택하신 패키지가 없어요. 상담을 통해 맞는 구성을 제안드릴게요." },
        { type: "rows", title: "요청 정보", rows: [["희망 촬영일", inq.preferred_date ? fmtDateKo(inq.preferred_date) : ""], ["요청사항", inq.message]] },
        { type: "note", text: "본 견적은 예상 견적이며, 실제 상담 시 촬영 내용과 요구사항에 따라 달라질 수 있어요. 금액은 VAT 별도예요." },
      ],
      footerNote: "본 메일에 답장하시면 촬영팀에게 바로 전달돼요.",
    });
  } else if (inq.category === SPECIAL_CATEGORY) {
    cSubject = `[두고미디어] 다해줘! 자사몰! 사연 신청이 접수됐어요`;
    cMail = buildMail({
      s,
      heading: `${inq.name || who}님, 브랜드 이야기를 잘 받았어요`,
      blocks: [
        { type: "p", text: "다해줘! 자사몰! 프로젝트에 사연을 보내주셔서 감사해요.\n담당자가 브랜드와 제품, 지금의 고민을 꼼꼼히 읽고 검토한 뒤 이 메일 주소로 결과를 안내드릴게요." },
        { type: "rows", title: "신청 내용", rows: [["브랜드", inq.brand], ["내용", inq.message]] },
        { type: "note", text: "신청이 선정이나 무료 제작을 보장하지 않으며, 제작 범위·비용·광고비·일정·영상 공개 여부는 선정 후 별도로 협의해요." },
      ],
      footerNote: "제품 사진이나 소개서가 있다면 이 메일에 답장으로 보내 주세요. 검토에 큰 도움이 돼요.",
    });
  } else {
    cSubject = `[두고미디어] 1:1 문의가 접수됐어요`;
    cMail = buildMail({
      s,
      heading: `${inq.name || who}님, 문의가 접수됐어요`,
      blocks: [
        { type: "p", text: "남겨주신 문의를 잘 받았어요.\n촬영팀이 내용을 확인한 뒤 이 메일 주소로 답변드릴게요. (영업일 기준 1일 이내)" },
        { type: "rows", title: "문의 내용", rows: [["문의 유형", inq.category], ["회사·브랜드", inq.brand], ["내용", inq.message]] },
      ],
      footerNote: "추가 자료가 있으면 이 메일에 답장으로 보내 주세요.",
    });
  }
  await sendMail({
    to: inq.email,
    subject: cSubject,
    ...cMail,
    log: { targetType: "inquiry", targetId: inq.id, kind: "auto_reply" },
  });

  // ── 관리자에게 ──
  const atts = await loadInquiryAttachments(inq.id);
  const label = INQUIRY_TYPE_LABEL[inq.type] || inq.type;
  const aSubject =
    inq.type === "price"
      ? `[${label}] ${who} — ${Number(inq.estimate_total || 0).toLocaleString("ko-KR")}원`
      : `[${label}] ${who}${services.length ? ` — ${services.join(", ")}` : inq.category ? ` — ${inq.category}` : ""}`;
  const aMail = buildMail({
    s,
    heading: `새 ${label}이(가) 들어왔어요`,
    blocks: [
      {
        type: "rows",
        rows: [
          ["유형", label],
          ["회사·브랜드", inq.brand],
          ["이름", inq.name],
          ["이메일", inq.email],
          ["연락처", inq.phone],
          ["필요한 작업", services.join(", ")],
          ["작업 규모", inq.scale],
          ["필요 시기", inq.when_text],
          ["문의 유형", inq.category],
          ["희망 촬영일", inq.preferred_date ? fmtDateKo(inq.preferred_date) : ""],
          ["참고한 작업", ref?.title],
          ["참고 링크", inq.link],
          ["내용", inq.message],
          ["첨부 파일", atts.length ? atts.map((a) => a.filename).join(", ") : ""],
          ["광고 수신 동의", inq.consent_marketing ? "동의" : ""],
          ["접수 화면", pageLabel(inq.page)],
        ],
      },
      ...(lines.length ? [{ type: "lines" as const, title: "견적 계산기 선택 내역", lines, total: inq.estimate_total || 0 }] : []),
      { type: "button", label: "관리자 화면에서 답변하기", url: adminLink(`/admin/inquiries/${inq.id}`) },
      { type: "note", text: "이 메일에 바로 '답장'하면 고객에게 회신돼요. (보낸 내용은 관리자 화면 기록에는 남지 않아요)" },
    ],
  });
  await sendMail({
    to: cfg.notify,
    subject: aSubject,
    ...aMail,
    replyTo: inq.email,
    attachments: atts.map((a) => ({ filename: a.filename, content: Buffer.from(a.bytes), contentType: a.mime })),
    log: { targetType: "inquiry", targetId: inq.id, kind: "admin_notify" },
  });
}

/** 예약 요청 → 고객 접수 안내 + 관리자 알림 */
export async function notifyBooking(id: number) {
  const b = await one<BookingRow>("SELECT * FROM bookings WHERE id = ?", [id]);
  if (!b) return;
  const s = await getSettings();
  const cfg = mailConfig();
  const d = fmtDateKo(b.date);
  const rows: Array<[string, string | null]> = [
    ["희망 날짜", d],
    ["촬영", b.team],
    ["길이", b.duration],
    ["회사·브랜드", b.company],
    ["담당자", b.name],
    ["이메일", b.email],
    ["휴대폰", b.phone],
    ["요청 내용", b.memo],
  ];
  const c = buildMail({
    s,
    heading: `${d} 촬영 예약 요청이 접수됐어요`,
    blocks: [
      { type: "p", text: `${b.company || b.name || ""}님, 촬영 예약 요청을 보내주셔서 감사합니다.\n촬영팀이 일정을 확인한 뒤 확정 연락을 드릴게요.` },
      { type: "rows", title: "요청 내용", rows },
      { type: "p", text: "· 예약금 50% 입금 시 일정이 확정돼요.\n· 확정 전까지는 다른 요청과 일정이 겹칠 수 있어요." },
      { type: "button", label: "견적표 보기", url: `${siteUrl()}/price` },
    ],
    footerNote: "일정 변경이나 추가 요청은 이 메일에 답장해 주세요.",
  });
  await sendMail({
    to: b.email,
    subject: `[두고미디어] ${d} 촬영 예약 요청이 접수됐어요`,
    ...c,
    log: { targetType: "booking", targetId: b.id, kind: "auto_reply" },
  });
  const a = buildMail({
    s,
    heading: `새 촬영 예약 요청 — ${d}`,
    blocks: [
      { type: "rows", rows },
      { type: "button", label: "관리자 화면에서 확정하기", url: adminLink(`/admin/bookings/${b.id}`) },
    ],
  });
  await sendMail({
    to: cfg.notify,
    subject: `[촬영 예약 요청] ${d} · ${b.team || ""} · ${b.company || b.name || b.email}`,
    ...a,
    replyTo: b.email,
    log: { targetType: "booking", targetId: b.id, kind: "admin_notify" },
  });
}
