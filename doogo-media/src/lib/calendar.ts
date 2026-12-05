import "server-only";
import { all } from "./db";

export type Block = {
  id: number;
  date: string;
  kind: "shoot" | "tent" | "meet" | "closed";
  team: "photo" | "video" | "both";
  start_time: string | null;
  end_time: string | null;
  note: string | null;
  booking_id: number | null;
};

export type DayState = "past" | "free" | "half" | "full" | "tent" | "meet" | "out";

export type DayCell = {
  date: string;
  day: number;
  state: DayState;
  isToday: boolean;
  openTeam?: "사진" | "영상";
  slots: Array<{ kind: Block["kind"]; team: Block["team"]; label: string; time: string; id: number; note: string | null; booking_id: number | null }>;
  weekday: number;
};

/** 예약을 받을 수 있는 기간 (오늘부터 N일) */
export const BOOKING_HORIZON_DAYS = 70;

export function todayKST(): string {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
  return f.format(new Date());
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function teamLabel(t: Block["team"]): string {
  return t === "photo" ? "사진" : t === "video" ? "영상" : "사진·영상";
}

function slotTime(b: Block): string {
  if (b.start_time && b.end_time) return `${b.start_time}~${b.end_time}`;
  if (b.start_time) return `${b.start_time}~`;
  return "종일";
}

export function computeDay(date: string, blocks: Block[], today: string): Omit<DayCell, "day" | "weekday"> {
  const horizon = addDays(today, BOOKING_HORIZON_DAYS);
  const slots = blocks.map((b) => ({
    kind: b.kind,
    team: b.team,
    id: b.id,
    note: b.note,
    booking_id: b.booking_id,
    label:
      b.kind === "tent" ? `가부킹·${teamLabel(b.team)}` : b.kind === "meet" ? "미팅" : b.kind === "closed" ? "휴무·마감" : teamLabel(b.team),
    time: slotTime(b),
  }));
  const isToday = date === today;
  if (date < today) return { date, state: "past", isToday, slots };
  const closed = blocks.some((b) => b.kind === "closed");
  const shoot = blocks.filter((b) => b.kind === "shoot");
  const photoBusy = shoot.some((b) => b.team === "photo" || b.team === "both");
  const videoBusy = shoot.some((b) => b.team === "video" || b.team === "both");
  let state: DayState;
  let openTeam: DayCell["openTeam"];
  if (closed || (photoBusy && videoBusy)) state = "full";
  else if (photoBusy || videoBusy) {
    state = "half";
    openTeam = photoBusy ? "영상" : "사진";
  } else if (blocks.some((b) => b.kind === "tent")) state = "tent";
  else if (blocks.some((b) => b.kind === "meet")) state = "meet";
  else state = "free";
  if (date > horizon && state !== "full") state = "out";
  return { date, state, isToday, openTeam, slots };
}

export async function blocksBetween(from: string, to: string): Promise<Block[]> {
  return all<Block>(
    "SELECT id, date, kind, team, start_time, end_time, note, booking_id FROM schedule_blocks WHERE date >= ? AND date <= ? ORDER BY date, start_time",
    [from, to],
  );
}

export type MonthView = {
  year: number;
  month: number; // 1-12
  leading: number; // 앞쪽 빈칸 수
  cells: DayCell[];
};

export async function getMonthView(year: number, month: number): Promise<MonthView> {
  const today = todayKST();
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
  const blocks = await blocksBetween(first, last);
  const byDate = new Map<string, Block[]>();
  for (const b of blocks) byDate.set(b.date, [...(byDate.get(b.date) || []), b]);
  const leading = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const cells: DayCell[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const weekday = (leading + d - 1) % 7;
    cells.push({ ...computeDay(date, byDate.get(date) || [], today), day: d, weekday });
  }
  return { year, month, leading, cells };
}

/** 앞으로 3주 동안 비어 있는 평일 수 */
export async function freeWeekdaysNext3Weeks(): Promise<number> {
  const today = todayKST();
  const end = addDays(today, 20);
  const blocks = await blocksBetween(today, end);
  let n = 0;
  for (let i = 0; i <= 20; i++) {
    const date = addDays(today, i);
    const [y, m, d] = date.split("-").map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const st = computeDay(date, blocks.filter((b) => b.date === date), today).state;
    if (st === "free") n++;
  }
  return n;
}

export function monthFromOffset(offset: number): { year: number; month: number } {
  const [y, m] = todayKST().split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + offset, 1));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
}
