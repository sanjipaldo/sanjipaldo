/** 관리자 화면 공용 표시 문구 */

export const BOOKING_STATUS: Record<string, string> = {
  requested: "예약 요청",
  tentative: "가예약",
  confirmed: "확정",
  done: "촬영 완료",
  cancelled: "취소",
};

export const INQUIRY_STATUS: Record<string, string> = {
  new: "신규",
  in_progress: "확인 중",
  replied: "답변 완료",
  closed: "종료",
};

export const INQUIRY_TYPE: Record<string, string> = {
  quote: "1분 견적",
  guide: "견적표 받기",
  price: "견적 계산기",
  contact: "1:1 문의",
};

export const MAIL_KIND: Record<string, string> = {
  auto_reply: "고객 자동 회신",
  admin_notify: "관리자 알림",
  admin_reply: "관리자 답변",
  status_notice: "예약 상태 안내",
  test: "테스트",
};

export const MAIL_STATUS: Record<string, string> = { sent: "발송", failed: "실패", skipped: "미발송(설정 없음)" };

export const BLOCK_KIND: Record<string, string> = { shoot: "촬영", tent: "가부킹", meet: "미팅", closed: "휴무" };
export const BLOCK_TEAM: Record<string, string> = { photo: "사진팀", video: "영상팀", both: "사진+영상" };

/** DB의 UTC 'YYYY-MM-DD HH:MM:SS' → 한국 시간 'MM.DD HH:MM' */
export function kst(dt: string | null | undefined, withYear = false): string {
  if (!dt) return "";
  const d = new Date(dt.replace(" ", "T") + (dt.endsWith("Z") ? "" : "Z"));
  if (Number.isNaN(d.getTime())) return dt;
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  const ymd = `${withYear ? `${k.getUTCFullYear()}.` : ""}${p(k.getUTCMonth() + 1)}.${p(k.getUTCDate())}`;
  return `${ymd} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`;
}

const WD = ["일", "월", "화", "수", "목", "금", "토"];
/** 'YYYY-MM-DD' → '12.18(금)' */
export function dayLabel(date: string | null | undefined): string {
  if (!date) return "";
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")}(${WD[wd]})`;
}

export function telHref(phone: string | null | undefined): string {
  return `tel:${String(phone || "").replace(/[^\d+]/g, "")}`;
}
