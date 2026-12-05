"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertAdmin, checkCredentials, createSession, destroySession } from "@/lib/auth";
import { one, run, runBatch } from "@/lib/db";
import { deleteInquiryAttachments } from "@/lib/files";
import { mailConfig, sendMail } from "@/lib/mail";
import { getSettings, saveSettings, DEFAULT_SETTINGS } from "@/lib/settings";
import { buildMail, fmtDateKo, siteUrl } from "@/lib/templates";
import { rateLimit } from "@/lib/ratelimit";
import { clean, EMAIL_RE, isDate } from "@/lib/forms";
import type { BookingRow, InquiryRow } from "@/lib/notify";
import { detectMediaType } from "@/lib/portfolio-shared";

export type ActionState = { ok?: boolean; message?: string } | null;

const TIME_RE = /^([01]\d|2[0-4]):[0-5]\d$/;

/* ───────── 로그인 ───────── */

export async function loginAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") || "local").split(",")[0].trim();
  if (!rateLimit(`login:${ip}`, 8, 15 * 60 * 1000)) {
    return { ok: false, message: "로그인 시도가 너무 많아요. 15분 뒤 다시 시도해 주세요." };
  }
  const username = clean(fd.get("username"), 100);
  const password = String(fd.get("password") || "").slice(0, 200);
  if (!checkCredentials(username, password)) {
    await new Promise((r) => setTimeout(r, 400));
    return { ok: false, message: "아이디 또는 비밀번호가 맞지 않아요." };
  }
  await createSession(username);
  redirect("/admin");
}

export async function logoutAction() {
  await destroySession();
  redirect("/admin/login");
}

/* ───────── 예약 ───────── */

const BOOKING_STATUSES = ["requested", "confirmed", "tentative", "cancelled", "done"] as const;

function teamToBlock(team: string | null): "photo" | "video" | "both" {
  if (team === "영상") return "video";
  if (team === "사진+영상") return "both";
  return "photo";
}

export async function updateBookingStatus(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const id = Number(fd.get("id"));
  const status = String(fd.get("status")) as (typeof BOOKING_STATUSES)[number];
  if (!BOOKING_STATUSES.includes(status)) return { ok: false, message: "상태 값이 올바르지 않아요." };
  const b = await one<BookingRow>("SELECT * FROM bookings WHERE id = ?", [id]);
  if (!b) return { ok: false, message: "예약을 찾을 수 없어요." };

  const date = clean(fd.get("date"), 10) || b.date;
  if (!isDate(date)) return { ok: false, message: "날짜 형식이 올바르지 않아요." };
  const start = clean(fd.get("start_time"), 5);
  const end = clean(fd.get("end_time"), 5);
  if ((start && !TIME_RE.test(start)) || (end && !TIME_RE.test(end))) return { ok: false, message: "시간은 10:00 형식으로 입력해 주세요." };
  const team = ["사진", "영상", "사진+영상"].includes(String(fd.get("team"))) ? String(fd.get("team")) : b.team;

  await run(
    "UPDATE bookings SET status = ?, date = ?, team = ?, start_time = ?, end_time = ?, updated_at = datetime('now') WHERE id = ?",
    [status, date, team, start || null, end || null, id],
  );

  // 일정표 반영: 확정 → 촬영, 가부킹 → 가부킹, 취소·대기 → 일정에서 제거
  await run("DELETE FROM schedule_blocks WHERE booking_id = ?", [id]);
  if (status === "confirmed" || status === "tentative" || status === "done") {
    await run(
      "INSERT INTO schedule_blocks (date, kind, team, start_time, end_time, note, booking_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [date, status === "tentative" ? "tent" : "shoot", teamToBlock(team), start || null, end || null, b.company || b.name || "", id],
    );
  }

  let mailMsg = "";
  if (fd.get("notify") === "1" && ["confirmed", "tentative", "cancelled"].includes(status)) {
    const s = await getSettings();
    const extra = clean(fd.get("message"), 3000);
    const d = fmtDateKo(date);
    const time = start && end ? `${start}~${end}` : start ? `${start}~` : "협의";
    const heading =
      status === "confirmed"
        ? `${d} 촬영 일정이 확정됐어요`
        : status === "tentative"
          ? `${d} 일정을 가예약(가부킹)으로 잡아두었어요`
          : `${d} 촬영 예약 관련 안내드려요`;
    const intro =
      status === "confirmed"
        ? "요청하신 촬영 일정이 확정됐어요. 아래 내용을 확인해 주세요."
        : status === "tentative"
          ? "요청하신 날짜를 먼저 잡아두었어요. 예약금(50%) 입금이 확인되면 일정이 확정돼요."
          : "아쉽게도 요청하신 날짜는 촬영이 어려워요. 다른 날짜로 다시 요청해 주시면 빠르게 확인해 드릴게요.";
    const mail = buildMail({
      s,
      heading,
      blocks: [
        { type: "p", text: `${b.company || b.name || ""}님, 안녕하세요. 두고미디어 촬영팀입니다.\n${intro}` },
        ...(status !== "cancelled"
          ? [{ type: "rows" as const, rows: [["날짜", d], ["시간", time], ["촬영", team || ""], ["길이", b.duration || ""]] as Array<[string, string]> }]
          : []),
        ...(extra ? [{ type: "p" as const, text: extra }] : []),
        ...(status !== "cancelled" ? [{ type: "note" as const, text: "결제: 예약금 50% 입금 시 일정 확정 · 잔금 50%는 납품 후 정산 · VAT 별도\n취소: 7일 전 100% / 3일 전 50% / 전일·당일 환불 불가" }] : []),
        ...(status === "cancelled" ? [{ type: "button" as const, label: "다른 날짜 보기", url: `${siteUrl()}/schedule` }] : []),
      ],
      footerNote: "문의 사항은 이 메일에 답장해 주세요.",
    });
    const r = await sendMail({
      to: b.email,
      subject: `[두고미디어] ${heading}`,
      ...mail,
      log: { targetType: "booking", targetId: id, kind: "status_notice" },
    });
    mailMsg = r.status === "sent" ? " · 고객에게 메일을 보냈어요" : r.status === "skipped" ? " · (메일 미설정: 발송 기록만 저장)" : ` · 메일 발송 실패: ${r.error}`;
  }
  revalidatePath("/admin", "layout");
  revalidatePath("/schedule");
  return { ok: true, message: `저장했어요${mailMsg}` };
}

export async function saveBookingMemo(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  await run("UPDATE bookings SET admin_memo = ?, updated_at = datetime('now') WHERE id = ?", [clean(fd.get("admin_memo"), 5000), Number(fd.get("id"))]);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "메모를 저장했어요" };
}

export async function deleteBooking(fd: FormData) {
  await assertAdmin();
  const id = Number(fd.get("id"));
  await run("DELETE FROM schedule_blocks WHERE booking_id = ?", [id]);
  await run("DELETE FROM messages WHERE target_type = 'booking' AND target_id = ?", [id]);
  await run("DELETE FROM bookings WHERE id = ?", [id]);
  revalidatePath("/admin", "layout");
  revalidatePath("/schedule");
  redirect("/admin/bookings");
}

/* ───────── 문의 ───────── */

const INQUIRY_STATUSES = ["new", "in_progress", "replied", "closed"];

export async function updateInquiryStatus(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const status = String(fd.get("status"));
  if (!INQUIRY_STATUSES.includes(status)) return { ok: false, message: "상태 값이 올바르지 않아요." };
  await run("UPDATE inquiries SET status = ?, updated_at = datetime('now') WHERE id = ?", [status, Number(fd.get("id"))]);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "상태를 바꿨어요" };
}

export async function saveInquiryMemo(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  await run("UPDATE inquiries SET admin_memo = ?, updated_at = datetime('now') WHERE id = ?", [clean(fd.get("admin_memo"), 5000), Number(fd.get("id"))]);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "메모를 저장했어요" };
}

export async function deleteInquiry(fd: FormData) {
  await assertAdmin();
  const id = Number(fd.get("id"));
  await deleteInquiryAttachments(id);
  await run("DELETE FROM messages WHERE target_type = 'inquiry' AND target_id = ?", [id]);
  await run("DELETE FROM inquiries WHERE id = ?", [id]);
  revalidatePath("/admin", "layout");
  redirect("/admin/inquiries");
}

/** 관리자 화면에서 고객에게 메일 답변 보내기 (문의·예약 공통) */
export async function sendReply(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const target = fd.get("target") === "booking" ? "booking" : "inquiry";
  const id = Number(fd.get("id"));
  const subject = clean(fd.get("subject"), 200);
  const body = clean(fd.get("body"), 10000);
  if (!subject || body.length < 2) return { ok: false, message: "제목과 내용을 입력해 주세요." };

  let to = "";
  if (target === "inquiry") {
    const inq = await one<InquiryRow>("SELECT * FROM inquiries WHERE id = ?", [id]);
    if (!inq) return { ok: false, message: "문의를 찾을 수 없어요." };
    to = inq.email;
  } else {
    const b = await one<BookingRow>("SELECT * FROM bookings WHERE id = ?", [id]);
    if (!b) return { ok: false, message: "예약을 찾을 수 없어요." };
    to = b.email;
  }
  if (!EMAIL_RE.test(to)) return { ok: false, message: "고객 이메일이 올바르지 않아요." };
  const s = await getSettings();
  const mail = buildMail({
    s,
    heading: subject.replace(/^\[두고미디어\]\s*/, ""),
    blocks: body.split(/\n\s*\n/).map((p) => ({ type: "p" as const, text: p })),
    footerNote: "이 메일에 답장하시면 촬영팀에게 바로 전달돼요.",
  });
  const r = await sendMail({ to, subject, ...mail, log: { targetType: target, targetId: id, kind: "admin_reply" } });
  if (r.status === "failed") return { ok: false, message: `발송 실패: ${r.error}` };
  if (target === "inquiry" && fd.get("markReplied") === "1") {
    await run("UPDATE inquiries SET status = 'replied', updated_at = datetime('now') WHERE id = ?", [id]);
  }
  revalidatePath("/admin", "layout");
  return {
    ok: true,
    message: r.status === "sent" ? `${to} 로 답변을 보냈어요` : "메일 설정(SMTP)이 없어 실제 발송은 안 됐고, 기록만 저장했어요",
  };
}

/* ───────── 일정 ───────── */

export async function addScheduleBlock(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const date = clean(fd.get("date"), 10);
  const kind = String(fd.get("kind"));
  const team = String(fd.get("team"));
  const start = clean(fd.get("start_time"), 5);
  const end = clean(fd.get("end_time"), 5);
  const until = clean(fd.get("until"), 10);
  if (!isDate(date)) return { ok: false, message: "날짜를 골라 주세요." };
  if (!["shoot", "tent", "meet", "closed"].includes(kind)) return { ok: false, message: "종류를 골라 주세요." };
  if (!["photo", "video", "both"].includes(team)) return { ok: false, message: "팀을 골라 주세요." };
  if ((start && !TIME_RE.test(start)) || (end && !TIME_RE.test(end))) return { ok: false, message: "시간은 10:00 형식으로 입력해 주세요." };
  // 기간 입력 시 여러 날 한 번에 (최대 31일)
  const dates: string[] = [date];
  if (isDate(until) && until > date) {
    let cur = date;
    for (let i = 0; i < 31 && cur < until; i++) {
      const [y, m, d] = cur.split("-").map(Number);
      cur = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
      dates.push(cur);
    }
  }
  const note = clean(fd.get("note"), 200) || null;
  await runBatch(
    dates.map((d) => ({
      sql: "INSERT INTO schedule_blocks (date, kind, team, start_time, end_time, note) VALUES (?, ?, ?, ?, ?, ?)",
      args: [d, kind, team, start || null, end || null, note],
    })),
  );
  revalidatePath("/admin/schedule");
  revalidatePath("/schedule");
  return { ok: true, message: `${dates.length}일 일정을 추가했어요` };
}

export async function deleteScheduleBlock(fd: FormData) {
  await assertAdmin();
  await run("DELETE FROM schedule_blocks WHERE id = ? AND booking_id IS NULL", [Number(fd.get("id"))]);
  revalidatePath("/admin/schedule");
  revalidatePath("/schedule");
}

/* ───────── 포트폴리오 ───────── */

export async function savePortfolioItem(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const id = Number(fd.get("id"));
  const mediaUrl = clean(fd.get("media_url"), 1000);
  const typeIn = String(fd.get("media_type") || "auto");
  const mediaType = typeIn === "auto" ? detectMediaType(mediaUrl) : ["youtube", "video", "image"].includes(typeIn) ? typeIn : "";
  await run(
    `UPDATE portfolio_items SET title = ?, brand = ?, category = ?, media_type = ?, media_url = ?, thumb_url = ?, vertical = ?, featured = ?, sort_order = ? WHERE id = ?`,
    [
      clean(fd.get("title"), 200),
      clean(fd.get("brand"), 100),
      clean(fd.get("category"), 40),
      mediaUrl ? mediaType : "",
      mediaUrl,
      clean(fd.get("thumb_url"), 1000),
      fd.get("vertical") === "1" ? 1 : 0,
      fd.get("featured") === "1" ? 1 : 0,
      Number(fd.get("sort_order")) || 0,
      id,
    ],
  );
  revalidatePath("/", "layout");
  return { ok: true, message: "저장했어요" };
}

export async function addPortfolioItem(fd: FormData) {
  await assertAdmin();
  const kind = fd.get("kind") === "photo" ? "photo" : "film";
  const max = await one<{ m: number | null }>("SELECT MAX(sort_order) AS m FROM portfolio_items WHERE kind = ?", [kind]);
  await run(
    "INSERT INTO portfolio_items (kind, title, brand, category, media_type, media_url, thumb_url, vertical, featured, sort_order) VALUES (?, ?, '', ?, '', '', '', 0, 0, ?)",
    [kind, kind === "film" ? "새 영상" : "새 사진", kind === "film" ? "브랜드필름" : "제품", (max?.m || 0) + 1],
  );
  revalidatePath("/", "layout");
}

export async function deletePortfolioItem(fd: FormData) {
  await assertAdmin();
  await run("DELETE FROM portfolio_items WHERE id = ?", [Number(fd.get("id"))]);
  revalidatePath("/", "layout");
}

/* ───────── 설정 ───────── */

export async function saveSettingsAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const values: Record<string, string> = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const v = fd.get(key);
    if (v !== null) values[key] = clean(v, 5000);
  }
  await saveSettings(values);
  revalidatePath("/", "layout");
  return { ok: true, message: "설정을 저장했어요. 사이트에 바로 반영돼요." };
}

export async function sendTestMail(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const cfg = mailConfig();
  if (!cfg.smtpReady) return { ok: false, message: "SMTP 설정이 없어요. 환경 변수(SMTP_HOST·SMTP_USER·SMTP_PASS)를 먼저 넣어 주세요." };
  const to = clean(fd.get("to"), 200) || cfg.notify[0] || "";
  if (!EMAIL_RE.test(to)) return { ok: false, message: "받을 이메일 주소를 입력해 주세요." };
  const s = await getSettings();
  const mail = buildMail({ s, heading: "메일 설정 테스트", blocks: [{ type: "p", text: "이 메일이 보이면 문의·예약 알림 메일이 정상적으로 발송돼요." }] });
  const r = await sendMail({ to, subject: "[두고미디어] 메일 발송 테스트", ...mail, log: { targetType: "system", targetId: 0, kind: "test" } });
  return r.status === "sent" ? { ok: true, message: `${to} 로 테스트 메일을 보냈어요` } : { ok: false, message: `발송 실패: ${r.error}` };
}
