import { after } from "next/server";
import { run } from "@/lib/db";
import { EMAIL_RE, clean, isDate, json, limitOrError, looksLikeBot } from "@/lib/forms";
import { notifyBooking } from "@/lib/notify";
import { addDays, BOOKING_HORIZON_DAYS, todayKST } from "@/lib/calendar";
import { fmtDateKo } from "@/lib/templates";

const TEAMS = ["사진", "영상", "사진+영상"];
const DURATIONS = ["원데이", "하프", "미정"];

export async function POST(req: Request) {
  const limited = limitOrError(req, "booking");
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ ok: false, error: "요청 형식이 올바르지 않아요." }, 400);
  if (looksLikeBot(body.website, body.startedAt)) return json({ ok: true, dateLabel: "" });

  const date = clean(body.date, 10);
  const today = todayKST();
  if (!isDate(date) || date < today || date > addDays(today, BOOKING_HORIZON_DAYS)) {
    return json({ ok: false, error: "예약 가능한 날짜를 골라 주세요." }, 400);
  }
  const team = TEAMS.includes(String(body.team)) ? String(body.team) : "";
  if (!team) return json({ ok: false, error: "촬영 종류를 골라 주세요." }, 400);
  const company = clean(body.company, 120);
  const name = clean(body.name, 60);
  const email = clean(body.email, 200).toLowerCase();
  if (!company) return json({ ok: false, error: "회사·브랜드명을 입력해 주세요." }, 400);
  if (!name) return json({ ok: false, error: "담당자 성함을 입력해 주세요." }, 400);
  if (!EMAIL_RE.test(email)) return json({ ok: false, error: "이메일 주소를 확인해 주세요." }, 400);

  const id = await run(
    `INSERT INTO bookings (date, team, duration, company, name, phone, email, memo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      date,
      team,
      DURATIONS.includes(String(body.duration)) ? String(body.duration) : "미정",
      company,
      name,
      clean(body.phone, 40) || null,
      email,
      clean(body.memo, 1000) || null,
    ],
  );
  after(() => notifyBooking(id).catch((e) => console.error("[notify:booking]", e)));
  return json({ ok: true, id, dateLabel: fmtDateKo(date) });
}
