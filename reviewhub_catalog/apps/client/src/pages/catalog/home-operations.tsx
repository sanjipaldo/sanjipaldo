// 메인 홈 위 카드 두 개(2026-12-19 네 번째 요청 — PublicCatalog.tsx OperationsBoard가 씀):
// ① 날씨 카드: "날씨가 2D라 아무 느낌이 없고, 시간·날짜가 더 중요한데 강조가 안 된다"
//    → 한국 날짜·시각을 크게(시:분 큰 숫자 + 초는 작게) · 지금 날씨는 3D 그림(Fluent Emoji 3D, Public3D) · 지역 고르기는 그대로
// ② '오늘 두고푸드 운영': "선과장 휴무라고만 나오면 '그래서 어쩌라고' 같다 — 토·일은 일을 안 하니 카카오톡·전화 상담도 쉬는 날이라는 뜻이 보이게"
//    → 쉬는 날(토·일·공휴일, 서버 services/catalog-operations.ts)이면 상담도 쉬고, 주문은 도매몰에서 받아 다음 운영일 발주 마감 전 주문과
//      함께 처리된다는 것(공지사항 자주 묻는 질문 "주말 주문은 다음 영업일 마감 전 주문과 함께 순차 처리")과 다음 운영일,
//      운영일이면 상담·발주·출고를 하고 다음 쉬는 날을 미리 알립니다. 상담 시간처럼 정해 두지 않은 것은 적지 않습니다.
// ③ 주간 추천 TOP 10 배너(2026-12-26 세 번째 요청 "메인 화면 빨간 부분(오늘 두고푸드 운영 ↔ 이번 달 상품 현황 사이)에
//    '두고푸드에서 가장 잘 팔리는 TOP 10' — 회원 가입을 하는 사람에게만 보여 주는 형태로 홍보") → /pick 으로 가는 배너.
//    회원이 아니면(서버 /me canSeePicks false) '회원 전용'과 '로그인·회원가입하고 보기'. 휴대폰은 두 카드 사이, PC·태블릿은
//    위 카드 줄 바로 아래 한 줄 전체(home-operations.css — 세 카드가 한 줄이라 그 사이에 넣을 자리가 없어서).
//    2026-12-30부터 '격주' → '주간'(매주 월요일 새로 고름).
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CloudSun, ExternalLink, Lock, ThermometerSun } from "lucide-react";
import { PICK_GROUPS, PICK_GROUP_KEYS, pickPagePath } from "@repo/shared/monthly-picks";
import { Public3D, type Public3DName } from "@/components/public-nav/Public3D";
import { PUBLIC_TALK_URL } from "@/lib/public-menu";
import { useSellerStatus } from "@/lib/seller-session";
import type { OperationsOverview } from "./types";
import "./home-operations.css";

type WeatherValue = OperationsOverview["weather"][number];
type TimePeriod = "morning" | "day" | "night";
type WeatherTheme = "clear" | "cloud" | "rain" | "snow" | "thunder";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 한국 시각 나누기(시는 0~23 — hour12:false 는 브라우저에 따라 자정을 24로 씀) */
export function seoulClockParts(value: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  const weekdayIndex = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  const hour = Number(get("hour")) % 24;
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: weekdayIndex >= 0 ? WEEKDAYS[weekdayIndex] : "",
    hour,
    minute: get("minute").padStart(2, "0"),
    second: get("second").padStart(2, "0")
  };
}

export function timePeriodOf(hour: number): TimePeriod {
  return hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "day" : "night";
}

/** 날씨 코드(WMO) → 3D 그림 · 색 묶음. 밤(18시~5시)에는 맑음·대체로 맑음이 달 */
export function weatherArt(code: number | null | undefined, condition: string, period: TimePeriod): { name: Public3DName; theme: WeatherTheme } {
  const night = period === "night";
  if (code !== null && code !== undefined) {
    if (code >= 95) return { name: "weather-thunder", theme: "thunder" };
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { name: "weather-snow", theme: "snow" };
    if (code >= 80 && code <= 82) return { name: night ? "weather-rain" : "weather-sun-rain", theme: "rain" };
    if (code >= 51 && code <= 67) return { name: "weather-rain", theme: "rain" };
    if (code === 45 || code === 48) return { name: "weather-fog", theme: "cloud" };
    if (code === 3) return { name: "weather-cloud", theme: "cloud" };
    if (code === 1 || code === 2) return { name: night ? "weather-moon" : "weather-sun-cloud", theme: "clear" };
    return { name: night ? "weather-moon" : "weather-sun", theme: "clear" };
  }
  if (/천둥|번개|뇌우/.test(condition)) return { name: "weather-thunder", theme: "thunder" };
  if (/눈/.test(condition)) return { name: "weather-snow", theme: "snow" };
  if (/비|소나기|이슬비/.test(condition)) return { name: "weather-rain", theme: "rain" };
  if (/안개/.test(condition)) return { name: "weather-fog", theme: "cloud" };
  if (/흐림|구름/.test(condition)) return { name: "weather-cloud", theme: "cloud" };
  return { name: night ? "weather-moon" : "weather-sun", theme: "clear" };
}

/** "12월 21일 (월)" — YYYY-MM-DD */
export function dayLabel(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(value.getTime())) return date;
  return `${value.getUTCMonth() + 1}월 ${value.getUTCDate()}일 (${WEEKDAYS[value.getUTCDay()]})`;
}

/** 이어지는 날 묶음: "12월 25일 (금) ~ 27일 (일)" · 달이 바뀌면 "12월 31일 (목) ~ 1월 1일 (금)" · 하루면 "12월 25일 (금)" */
export function dayRangeLabel(from: string, to: string) {
  if (from === to) return dayLabel(from);
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const tail = start.getUTCMonth() === end.getUTCMonth() ? `${end.getUTCDate()}일 (${WEEKDAYS[end.getUTCDay()]})` : dayLabel(to);
  return `${dayLabel(from)} ~ ${tail}`;
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** 오늘 다음 날이면 "내일 " 붙이기 */
function withTomorrow(today: string | undefined, date: string) {
  return today && addDays(today, 1) === date ? `내일 ${dayLabel(date)}` : dayLabel(date);
}

// ─── ① 날씨 · 날짜 · 시간 ───────────────────────────────────

const REGION_KEY = "doogo-weather-region";

export function WeatherClockCard({ operations, clock }: { operations: OperationsOverview | null; clock: Date | null }) {
  // 사용자가 고른 지역을 기억합니다(우선순위: 직접 고른 지역 > 접속 IP 위치 > 서울).
  const [selectedRegion, setSelectedRegionState] = useState<string | null>(null);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REGION_KEY);
      if (saved) setSelectedRegionState(saved);
    } catch {
      // 저장소를 쓸 수 없는 환경에서는 기본 위치를 사용합니다.
    }
  }, []);
  const setSelectedRegion = (region: string) => {
    setSelectedRegionState(region);
    try {
      window.localStorage.setItem(REGION_KEY, region);
    } catch {
      // 저장 실패는 무시합니다.
    }
  };
  const selected: WeatherValue | undefined = selectedRegion && operations?.weather.some((item) => item.region === selectedRegion)
    ? operations?.weather.find((item) => item.region === selectedRegion)
    : operations?.currentWeather ?? operations?.weather.find((item) => item.region === "서울") ?? operations?.weather[0];
  const time = clock ? seoulClockParts(clock) : null;
  const period = timePeriodOf(time?.hour ?? 12);
  const art = weatherArt(selected?.weatherCode, selected?.condition ?? "", period);
  const temperature = selected?.temperature === null || selected?.temperature === undefined ? "--" : `${Math.round(selected.temperature)}°`;
  const placeLabel = selectedRegion ? "선택한 대표도시" : operations?.currentWeather ? "접속 위치 기준" : "서울 기본 위치";
  return (
    <article className="operations-card weather-card wx-card">
      <div className="operations-card-heading"><CloudSun size={18} /><div><span>오늘의 날씨 · {selected?.region ?? "서울"} 기준</span></div></div>
      <div className={`wx-main wx-theme-${art.theme} wx-time-${period}`}>
        <div className="wx-clock" aria-live="off">
          <p className="wx-date">{time ? <><b>{time.month}월 {time.day}일</b> {time.weekday}요일</> : "한국 시간 확인 중"}</p>
          <p className="wx-time" aria-label={time ? `한국 시간 ${time.hour}시 ${Number(time.minute)}분` : undefined}>
            {time ? <><span className="wx-hm">{String(time.hour).padStart(2, "0")}:{time.minute}</span><span className="wx-sec">{time.second}</span></> : <span className="wx-hm">--:--</span>}
          </p>
          <small className="wx-zone">{time ? `${time.year}년 · 한국 시간` : "한국 시간"}</small>
        </div>
        <div className="wx-now">
          <Public3D name={art.name} size={84} className="wx-art" />
          <div className="wx-now-copy">
            <strong>{temperature}</strong>
            <span>{selected?.condition ?? "날씨 확인 중"}</span>
            <small>{selected?.city ?? "서울"} · {placeLabel}</small>
          </div>
        </div>
      </div>
      <div className="weather-region-list">
        {(operations?.weather ?? []).map((weather) => (
          <button
            type="button"
            className={`${weather.available ? "" : "unavailable"} ${selected?.region === weather.region ? "active" : ""}`.trim()}
            key={weather.region}
            onClick={() => setSelectedRegion(weather.region)}
            aria-pressed={selected?.region === weather.region}
            aria-label={`${weather.region} ${weather.city} 날씨 보기`}
          >
            <span>{weather.region}</span>
            <strong>{weather.temperature === null ? "--" : `${Math.round(weather.temperature)}°`}</strong>
            <small>{weather.condition}</small>
          </button>
        ))}
        {!operations && <div className="weather-loading"><ThermometerSun size={18} /><span>지역 날씨를 불러오는 중입니다.</span></div>}
      </div>
      <small className="weather-source">대표도시 기준 · Open-Meteo · 10분 단위 갱신</small>
    </article>
  );
}

// ─── ② 오늘 두고푸드 운영 ───────────────────────────────────

export function TodayOperationCard({ operations }: { operations: OperationsOverview | null }) {
  const op = operations?.operation;
  if (!op) {
    return (
      <article className="operations-card facility-card today-op is-loading" aria-busy="true">
        <div className="today-op-head">
          <Public3D name="hourglass" size={52} className="today-op-art" />
          <div><span>오늘 두고푸드 운영</span><strong>운영 여부를 확인하고 있어요</strong></div>
        </div>
        <p className="today-op-wait">대한민국 공휴일과 오늘 요일을 확인하는 중이에요.</p>
      </article>
    );
  }
  if (op.isClosed) {
    const chip = op.closedKind === "holiday" ? `${op.reason} 휴무` : op.reason === "토요일" || op.reason === "일요일" ? `${op.reason} 휴무` : "휴무";
    const nextOpen = op.nextOpenDate ? withTomorrow(op.today, op.nextOpenDate) : null;
    return (
      <article className="operations-card facility-card today-op is-closed" aria-label="오늘 두고푸드 운영">
        <div className="today-op-head">
          <Public3D name="sleeping-face" size={56} className="today-op-art" />
          <div>
            <span>오늘 두고푸드 운영</span>
            <strong>오늘은 쉬는 날이에요</strong>
            <em className="today-op-chip">{chip}</em>
          </div>
        </div>
        <ul className="today-op-list">
          <li>
            <span className="today-op-icon"><Public3D name="telephone" size={24} /></span>
            <span><b>카카오톡·전화 상담도 쉬어요</b><small>{nextOpen ? `남겨 주신 톡은 ${nextOpen}부터 차례로 답해 드려요` : "남겨 주신 톡은 다음 운영일에 차례로 답해 드려요"}</small></span>
          </li>
          <li>
            <span className="today-op-icon"><Public3D name="package" size={24} /></span>
            <span><b>주문은 도매몰에서 그대로 받아요</b><small>{nextOpen ? `쉬는 날 주문은 ${nextOpen} 발주 마감 전 주문과 함께 처리돼요` : "쉬는 날 주문은 다음 운영일 발주 마감 전 주문과 함께 처리돼요"}</small></span>
          </li>
        </ul>
        <div className="today-op-foot">
          <span className="today-op-next"><Public3D name="calendar" size={22} /> 다음 운영일 <b>{op.nextOpenDate ? withTomorrow(op.today, op.nextOpenDate) : "확인 중"}</b></span>
          <a className="today-op-talk" href={PUBLIC_TALK_URL} target="_blank" rel="noreferrer">톡 남겨 두기 <ExternalLink size={13} aria-hidden="true" /><span className="today-op-sr">(새 창)</span></a>
        </div>
      </article>
    );
  }
  const checking = !op.sourceAvailable;
  const nextClosed = op.nextClosed;
  return (
    <article className="operations-card facility-card today-op is-open" aria-label="오늘 두고푸드 운영">
      <div className="today-op-head">
        <Public3D name="delivery-truck" size={56} className="today-op-art" />
        <div>
          <span>오늘 두고푸드 운영</span>
          <strong>오늘은 정상 운영해요</strong>
          <em className="today-op-chip">{checking ? "공휴일 확인 중" : "운영일"}</em>
        </div>
      </div>
      <ul className="today-op-list">
        <li>
          <span className="today-op-icon"><Public3D name="speech-balloon" size={24} /></span>
          <span><b>카카오톡·전화 상담을 받아요</b><small>문의는 카카오톡 채널 1:1 톡상담으로 남겨 주세요</small></span>
        </li>
        <li>
          <span className="today-op-icon"><Public3D name="package" size={24} /></span>
          <span><b>발주·출고를 처리해요</b><small>상품별 발주 마감 시간 전 주문은 당일 접수돼요</small></span>
        </li>
      </ul>
      <div className="today-op-foot">
        <span className="today-op-next">
          <Public3D name="calendar" size={22} />
          {nextClosed ? <>다음 쉬는 날 <b>{nextClosed.from === nextClosed.to ? withTomorrow(op.today, nextClosed.from) : dayRangeLabel(nextClosed.from, nextClosed.to)}</b>{nextClosed.reasons.some((reason) => reason !== "주말") ? <small> · {nextClosed.reasons.join(" · ")}</small> : null}</> : checking ? "공휴일 정보를 다시 확인하고 있어요" : "토·일·공휴일은 쉬어요"}
        </span>
        <a className="today-op-talk" href={PUBLIC_TALK_URL} target="_blank" rel="noreferrer">1:1 톡상담 <ExternalLink size={13} aria-hidden="true" /><span className="today-op-sr">(새 창)</span></a>
      </div>
    </article>
  );
}

// ─── ③ 주간 추천 TOP 10 배너 ───────────────────────────────

/** 메인 홈 '두고푸드에서 가장 잘 팔리는 TOP 10' 배너 — 배너 어디를 눌러도 /pick(버튼 링크가 배너 전체를 덮음 .ptb-cta::after) */
export function PickTopBanner() {
  const { status } = useSellerStatus();
  // 회원 상태를 아직 모르면(처음 읽는 중·못 읽음) 잠금 표시 없이 — 잠겼는지는 /pick 이 서버 답으로 다시 정함
  const locked = status?.canSeePicks === false;
  const pending = Boolean(locked && status?.member && !status.member.consented);
  const cta = !locked ? "TOP 10 보러 가기" : pending ? "가입 마무리하고 보기" : "로그인·회원가입하고 보기";
  return (
    <section className={`pick-top-banner${locked ? " is-locked" : ""}`} aria-labelledby="ptb-title">
      <span className="ptb-art" aria-hidden="true">
        <Public3D name="trophy" size={64} className="ptb-trophy" />
        {locked && <span className="ptb-art-lock"><Public3D name="locked" size={26} /></span>}
      </span>
      <div className="ptb-copy">
        <p className="ptb-eyebrow">
          <span>두고푸드 PICK · 주간 추천</span>
          {locked && <span className="ptb-lock"><Lock size={12} strokeWidth={2.6} aria-hidden="true" />회원 전용</span>}
        </p>
        <h2 id="ptb-title" className="ptb-title">두고푸드에서 가장 잘 팔리는 <em>TOP 10</em></h2>
        <ul className="ptb-groups" aria-label="추천 묶음">
          {PICK_GROUP_KEYS.map((key) => <li key={key}>{PICK_GROUPS[key].label} TOP 10</li>)}
        </ul>
        <p className="ptb-note">{locked ? "매주 월요일 판매 기록으로 새로 골라요 · 회원만 볼 수 있어요" : "매주 월요일 판매 기록과 지금 공급가로 새로 골라요"}</p>
      </div>
      <Link className="ptb-cta" to={pickPagePath()}>
        {cta}
        <ArrowRight size={17} strokeWidth={2.6} aria-hidden="true" />
      </Link>
    </section>
  );
}
