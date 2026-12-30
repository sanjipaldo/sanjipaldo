// 품절·가격 카톡(2026-12-27 관리자 요청 "하루하루 품절 처리한 것도 카톡으로 보내는데, 품절 상품 공지 + 가격 변동 메시지를 각각 —
// 품절 카톡 하나 보내고 그다음 가격 변동 안내 보내고. 가격 변동은 가격을 다 넣기엔 너무 기니 가격 변동 페이지 URL + '가격 변동' 링크
// 미리보기 그림으로, 품절도 품절 그림으로. 위치는 공지·팝업 쪽"): 관리자 공지·팝업 > '품절·가격 카톡'(/admin/kakaoNotices).
// - 날짜(오늘 + 지난 3일 — 공개 가격변동 화면과 같은 4일)를 고르면 카톡 글 두 개를 만듭니다.
//   ① 품절 안내: 그날 품절 처리한 상품 이름(30개까지, 나머지는 '외 N개') + 링크 https://doogofood.site/sold-out?day=YYYY-MM-DD
//   ② 가격 변동 안내: 가격은 넣지 않고 바뀐 상품 수(인상·인하·변동)만 + 링크 https://doogofood.site/notices?day=YYYY-MM-DD
//   링크를 누르면 공개 품절이슈·가격변동 화면이 그 날짜로 열려요(PublicCatalog.tsx `noticeDayParam`).
// - 링크마다 카톡 링크 미리보기 그림이 따로 떠요(og-soldout.jpg · og-price.jpg — 빌드 때 sold-out.html·notices.html 머리글,
//   scripts/pick-share-page.mjs `SHARE_PAGES`).
// - 카드 모양은 추천 상품 '카톡 단톡방에 보내기'(MonthlyPicksAdmin.tsx `ShareCard`)와 같은 .mpa-share-*(monthly-picks-admin.css),
//   날짜 고르기·보내는 순서만 kakao-notices-admin.css(.kna-*).
// - 숫자는 서버(services/kakao-notices.ts, API GET /api/catalog/admin/kakao-notices)가 공개 품절이슈 화면 · 가격변동 공지 엑셀과
//   같은 규칙으로 셉니다. 카톡 글 글자는 공용 규칙(packages/shared/src/kakao-notices.ts)이 만듭니다.
// - ③ 상품 안내 이미지(2026-12-28 관리자 요청 — 다른 회사처럼 그날 품절·재입고·신규·가격 인상·인하를 이미지 여러 장으로, 격주(2026-12-30부터 매주) 월요일에는
//   인기 TOP 10도): 같은 날짜로 두고푸드 이미지를 만들어 ZIP으로 받고 압축을 풀어 단톡방에 사진으로 보냅니다(KakaoCardnews.tsx).
//   '새로 고침'을 누르면 이 칸도 다시 불러옵니다(reloadKey).
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ExternalLink, Link2, MessageCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import {
  PRICE_CHANGE_OG_IMAGE,
  PRICE_CHANGE_SHARE_PATH,
  SOLD_OUT_OG_IMAGE,
  SOLD_OUT_SHARE_MAX_NAMES,
  SOLD_OUT_SHARE_PATH,
  kakaoNoticeDayText,
  priceChangeShareText,
  priceChangeShareUrl,
  soldOutShareText,
  soldOutShareUrl,
  type KakaoNoticeDay,
  type KakaoNoticesAdminView
} from "@repo/shared/kakao-notices";
import { apiFetch } from "@/lib/api";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { readData } from "./sales-admin-shared";
import { KakaoCardnews } from "./KakaoCardnews";
import "./sales-admin.css";
import "./site-popups-admin.css";
import "./monthly-picks-admin.css";
import "./kakao-notices-admin.css";

const LOAD_ERROR = "품절·가격 카톡을 불러오지 못했어요.";

/** 클립보드가 막힌 브라우저(예전 사파리·앱 안 창)용 예전 복사 방식(추천 상품 화면과 같음) */
function legacyCopy(text: string) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  document.body.removeChild(area);
  return copied;
}

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
    return;
  } catch {
    if (legacyCopy(text)) {
      toast.success(done);
      return;
    }
  }
  toast.error("복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요.");
}

/** "2026-12-27" → 1970-01-01부터 날 수(날짜끼리 빼기용) */
function dayNumber(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  return Math.round(Date.UTC(year, month - 1, date) / 86_400_000);
}

/** 날짜 칸 이름: 오늘 · 어제 · N일 전 */
function dayLabel(day: string, today: string) {
  const diff = dayNumber(today) - dayNumber(day);
  if (diff === 0) return "오늘";
  if (diff === 1) return "어제";
  if (diff > 1) return `${diff}일 전`;
  return kakaoNoticeDayText(day);
}

function PageHeading({ onRefresh, busy, disabled = false }: { onRefresh: () => void; busy: boolean; disabled?: boolean }) {
  return (
    <div className="admin-page-heading spa-heading">
      <div>
        <span>KAKAO</span>
        <h1>품절·가격 카톡</h1>
        <p>그날 품절 처리한 상품과 가격 변동을 오픈채팅 단톡방에 알려요. ① 품절 안내 → ② 가격 변동 안내 카톡 글을 차례로 보내고, ③ 상품 안내 이미지는 ZIP으로 받아 사진으로 올려 주세요. 링크마다 카톡 미리보기 그림이 따로 떠요.</p>
      </div>
      <button type="button" className="outline-button spa-new" onClick={onRefresh} disabled={disabled || busy}>
        <RefreshCw size={15} aria-hidden="true" /> {busy ? "불러오는 중…" : "새로 고침"}
      </button>
    </div>
  );
}

function DayPicker({ view, selected, onPick }: { view: KakaoNoticesAdminView; selected: string; onPick: (day: string) => void }) {
  return (
    <section className="admin-card kna-days" aria-label="보낼 날짜">
      <div className="card-heading">
        <Icon3D name="calendar" tone="page" size="sm" className="card-heading-3d" />
        <div>
          <h2>보낼 날짜</h2>
          <p>최근 4일 중에서 골라요. 카톡 링크를 누르면 그 날짜의 품절·가격 변동이 바로 보이고, 상품 안내 이미지도 이 날짜로 만들어요.</p>
        </div>
      </div>
      <div className="kna-day-chips" role="group" aria-label="날짜 고르기">
        {view.days.map((day) => {
          const active = day.day === selected;
          return (
            <button key={day.day} type="button" className={`kna-day${active ? " is-active" : ""}`} aria-pressed={active} onClick={() => onPick(day.day)}>
              <strong>{dayLabel(day.day, view.today)}</strong>
              <span>{kakaoNoticeDayText(day.day)}</span>
              <span className="kna-day-counts">
                <em className={day.soldOut.length > 0 ? "has-value" : undefined}>품절 {day.soldOut.length}</em>
                <em className={day.price.total > 0 ? "has-value" : undefined}>가격 변동 {day.price.total}</em>
              </span>
            </button>
          );
        })}
      </div>
      <ol className="kna-steps" aria-label="보내는 순서">
        <li><b>1</b><span>품절 안내 카톡 글 복사 → 단톡방에 붙여 넣기</span></li>
        <li><b>2</b><span>가격 변동 안내 카톡 글 복사 → 이어서 붙여 넣기</span></li>
        <li><b>3</b><span>상품 안내 이미지 ZIP 받기 → 압축 풀어 사진으로 올리기</span></li>
      </ol>
    </section>
  );
}

/** 카톡 글 · 링크 · 버튼 · 단톡방 미리보기(추천 상품 '카톡 단톡방에 보내기'와 같은 칸) */
function NoticeShare({ text, url, openHref, image, canCopy, copyDone, children }: {
  text: string;
  url: string;
  openHref: string;
  image: string;
  canCopy: boolean;
  copyDone: string;
  children: ReactNode;
}) {
  return (
    <div className="mpa-share-body">
      <div className="mpa-share-main">
        {children}
        <div className="mpa-share-url"><code>{url}</code></div>
        <div className="mpa-share-actions">
          <button type="button" className="primary-action" disabled={!canCopy} onClick={() => void copyText(text, copyDone)}>
            <MessageCircle size={16} aria-hidden="true" /> 카톡 글 복사
          </button>
          <button type="button" className="outline-button" onClick={() => void copyText(url, "링크를 복사했어요.")}>
            <Link2 size={15} aria-hidden="true" /> 링크만 복사
          </button>
          <a className="outline-button" href={openHref} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={15} aria-hidden="true" /> 페이지 열기
          </a>
        </div>
      </div>
      <figure className="mpa-share-preview">
        <figcaption>단톡방에 보일 모습</figcaption>
        <div className="mpa-chat">
          <pre className="mpa-bubble" aria-label="카톡에 붙여 넣을 글">{text}</pre>
          <div className="mpa-linkcard" aria-hidden="true">
            {/* 링크 미리보기 그림이 바뀌면 공용 규칙의 ?v= 숫자를 올림(카톡이 예전 그림을 기억하지 않게) */}
            <img src={image} alt="" loading="lazy" decoding="async" />
            <span>doogofood.site</span>
          </div>
        </div>
      </figure>
    </div>
  );
}

function SoldOutCard({ day }: { day: KakaoNoticeDay }) {
  const count = day.soldOut.length;
  const empty = count === 0;
  return (
    <section className="admin-card mpa-share kna-card is-soldout" aria-label="① 품절 안내 카톡">
      <div className="card-heading">
        <Icon3D name="package" tone="page" size="sm" className="card-heading-3d" />
        <div>
          <h2><span className="kna-step-no" aria-hidden="true">1</span> 품절 안내</h2>
          <p>그날 품절 처리한 상품 이름을 카톡 글에 넣어요. 링크를 붙이면 '품절 안내' 미리보기 그림이 함께 떠요.</p>
        </div>
      </div>
      <NoticeShare
        text={soldOutShareText({ day: day.day, names: day.soldOut })}
        url={soldOutShareUrl(day.day)}
        openHref={`${SOLD_OUT_SHARE_PATH}?day=${day.day}`}
        image={SOLD_OUT_OG_IMAGE}
        canCopy={!empty}
        copyDone="품절 안내 카톡 글을 복사했어요. 단톡방에 붙여 넣어 주세요."
      >
        <div className="mpa-share-target">
          <div className="spa-chips">
            <span className={`spa-status ${empty ? "is-off" : "is-live"}`}>{empty ? "품절 없음" : `품절 ${count}개`}</span>
            {count > SOLD_OUT_SHARE_MAX_NAMES && <span className="spa-chip">카톡 글에는 {SOLD_OUT_SHARE_MAX_NAMES}개까지 · 나머지는 링크에서</span>}
          </div>
          <strong>{kakaoNoticeDayText(day.day)} 품절 안내</strong>
          <span>링크를 누르면 공개 '품절이슈' 화면에서 이 날짜가 바로 보여요.</span>
        </div>
        {empty && <p className="mpa-share-warn" role="note">이 날 품절 처리한 상품이 없어 보낼 글이 없어요. 방금 품절 처리했다면 '새로 고침'을 눌러 주세요.</p>}
      </NoticeShare>
    </section>
  );
}

function PriceCard({ day, membersOnly }: { day: KakaoNoticeDay; membersOnly: boolean }) {
  const { total, up, down, mixed } = day.price;
  const empty = total === 0;
  return (
    <section className="admin-card mpa-share kna-card is-price" aria-label="② 가격 변동 안내 카톡">
      <div className="card-heading">
        <Icon3D name="label" tone="page" size="sm" className="card-heading-3d" />
        <div>
          <h2><span className="kna-step-no" aria-hidden="true">2</span> 가격 변동 안내</h2>
          <p>가격은 카톡 글에 넣지 않고 바뀐 상품 수만 알려요. 바뀐 가격은 링크에서 봐요 — '가격 변동' 미리보기 그림이 함께 떠요.</p>
        </div>
      </div>
      <NoticeShare
        text={priceChangeShareText({ day: day.day, price: day.price, membersOnly })}
        url={priceChangeShareUrl(day.day)}
        openHref={`${PRICE_CHANGE_SHARE_PATH}?day=${day.day}`}
        image={PRICE_CHANGE_OG_IMAGE}
        canCopy={!empty}
        copyDone="가격 변동 안내 카톡 글을 복사했어요. 단톡방에 붙여 넣어 주세요."
      >
        <div className="mpa-share-target">
          <div className="spa-chips">
            <span className={`spa-status ${empty ? "is-off" : "is-live"}`}>{empty ? "변동 없음" : `가격 변동 ${total}개`}</span>
            {up > 0 && <span className="spa-chip kna-chip-up">인상 {up}</span>}
            {down > 0 && <span className="spa-chip kna-chip-down">인하 {down}</span>}
            {mixed > 0 && <span className="spa-chip">변동 {mixed}</span>}
          </div>
          <strong>{kakaoNoticeDayText(day.day)} 가격 변동 안내</strong>
          <span>링크를 누르면 공개 '가격변동' 화면에서 이 날짜가 바로 보여요(가격변동 공지 엑셀과 같은 기준으로 셈).</span>
        </div>
        {membersOnly && (
          <p className="mpa-share-when">회원 전용 가격이 켜져 있어요. 링크를 연 사람은 로그인해야 가격이 보여서 카톡 글 끝 줄이 '회원 로그인하고 바뀐 가격 확인'이에요(바꾸기: 셀러 회원 › 공개 화면 잠금).</p>
        )}
        {empty && <p className="mpa-share-warn" role="note">이 날 가격이 바뀐 상품이 없어 보낼 글이 없어요. 방금 가격을 바꿨다면 '새로 고침'을 눌러 주세요.</p>}
      </NoticeShare>
    </section>
  );
}

export function KakaoNoticesAdmin() {
  const [view, setView] = useState<KakaoNoticesAdminView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 고른 날짜(""이면 오늘) — 새로 불러온 뒤 그 날짜가 4일 밖이면 오늘
  const [pickedDay, setPickedDay] = useState("");
  // '새로 고침'을 누를 때마다 하나씩 올려 ③ 상품 안내 이미지 칸도 다시 불러오게 함
  const [refreshTick, setRefreshTick] = useState(0);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const data = await readData<KakaoNoticesAdminView>(await apiFetch("/catalog/admin/kakao-notices", { silent: true }));
      setView(data);
      setLoadError(null);
      return null;
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : LOAD_ERROR;
      setLoadError(message);
      return message;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshTick((value) => value + 1);
    const problem = await load();
    if (problem) toast.error(problem);
    else toast.success("품절·가격 변동을 새로 불러왔어요.");
  }, [load]);

  if (!view) {
    return (
      <div className="sa-page spa-page mpa-page kna-page">
        <PageHeading onRefresh={() => void refresh()} busy={busy} disabled />
        {loadError ? (
          <div className="spa-empty">
            <strong>품절·가격 카톡을 불러오지 못했어요</strong>
            <span>{loadError}</span>
            <button type="button" className="outline-button" onClick={() => void load()} disabled={busy}>다시 불러오기</button>
          </div>
        ) : (
          <div className="admin-loading inline"><div className="spinner" /><span>품절·가격 카톡을 불러오는 중…</span></div>
        )}
      </div>
    );
  }

  const selected = view.days.find((day) => day.day === pickedDay) ?? view.days.find((day) => day.day === view.today) ?? view.days[0];

  return (
    <div className="sa-page spa-page mpa-page kna-page">
      <PageHeading onRefresh={() => void refresh()} busy={busy} />
      {selected ? (
        <>
          <DayPicker view={view} selected={selected.day} onPick={setPickedDay} />
          <SoldOutCard day={selected} />
          <PriceCard day={selected} membersOnly={view.membersOnly} />
          <KakaoCardnews day={selected.day} today={view.today} reloadKey={refreshTick} />
        </>
      ) : (
        <div className="spa-empty">
          <strong>보낼 날짜를 찾지 못했어요</strong>
          <span>잠시 뒤 '새로 고침'을 눌러 주세요.</span>
        </div>
      )}
    </div>
  );
}
