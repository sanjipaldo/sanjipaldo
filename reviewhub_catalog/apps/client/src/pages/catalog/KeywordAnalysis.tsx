// 공개 상단 메뉴 '키워드 분석'(/keyword?q=검색어, 2026-12-19 관리자 요청 "키워드 검색을 밖으로 — 언제 잘 팔리는지·지금 검색량·
// 연간 추이·경쟁률·남녀·연령, 곡선 그래프, 아이템스카우트처럼"). 로그인한 셀러(2026-12-20부터 아이디·비밀번호 간편 회원가입)·관리자·공급사 계정이 씁니다.
// 자료: 서버 /api/keyword/analyze(네이버 검색광고·데이터랩·쇼핑인사이트·검색 API, 24시간 저장). 계산(시즌·경쟁강도)은 @repo/shared/keyword-analysis.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, BookOpen, CalendarClock, ChevronRight, CircleAlert, Flame, LineChart, Lock, Megaphone, RefreshCw, Search, ShieldCheck, ShoppingBag, Sparkles, Store, TrendingDown, TrendingUp, Users } from "lucide-react";
import {
  AGE_GROUP_LABELS,
  COMPETITION_LABELS,
  KEYWORD_SOURCE_LABELS,
  adCompetitionLevel,
  cleanKeyword,
  contentCompetition,
  estimateTrendVolumes,
  formatMonthSpan,
  keywordSeason,
  productCompetition,
  type CompetitionLevel,
  type KeywordAnalysisView,
  type KeywordPopularView,
  type KeywordSourceKey
} from "@repo/shared/keyword-analysis";
import { apiFetch } from "@/lib/api";
import { openSellerLogin, useSellerStatus } from "@/lib/seller-session";
import { SellerJoinActions } from "@/components/seller/SellerAuth";
import { PageFrame } from "./PublicCatalog";
import { AgeBars, SeasonStrip, ShareBar, TrendChart, type ChartSeries } from "./keyword-charts";
import "./keyword-analysis.css";

type ProduceHint = { id: string; name: string; emoji?: string; sales: string; peak: string };
type LoadState =
  | { kind: "idle" }
  | { kind: "loading"; keyword: string }
  | { kind: "ready"; data: KeywordAnalysisView }
  | { kind: "locked" }
  | { kind: "error"; message: string; code?: string };

const seoulMonth = () => Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "numeric" }).format(new Date()));
const count = (value: number) => Math.round(value).toLocaleString("ko-KR");
const short = (value: number) => {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1).replace(/\.0$/, "")}억`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(value >= 100_000 ? 0 : 1).replace(/\.0$/, "")}만`;
  return count(value);
};
const won = (value: number) => `${count(value)}원`;
const monthName = (key: string) => `${Number(key.slice(5, 7))}월`;
const monthLong = (key: string) => `${key.slice(0, 4)}년 ${Number(key.slice(5, 7))}월`;

const LEVEL_TONE: Record<CompetitionLevel, string> = { "very-low": "good", low: "good", mid: "mid", high: "warn", "very-high": "bad" };
const NOW_TEXT = {
  peak: { label: "성수기", tone: "hot", note: "지금 가장 많이 찾아요. 물량·가격을 서둘러 확정하세요." },
  rising: { label: "곧 성수기", tone: "rising", note: "곧 검색이 늘어요. 상세페이지·광고를 미리 열어 두세요." },
  normal: { label: "보통", tone: "mid", note: "평소만큼 찾아요. 가격·구성으로 경쟁해 보세요." },
  low: { label: "비수기", tone: "low", note: "지금은 적게 찾아요. 다음 시즌을 준비할 때예요." }
} as const;

export function KeywordAnalysisPage() {
  const [params, setParams] = useSearchParams();
  const query = cleanKeyword(params.get("q") ?? "");
  const { status, failed } = useSellerStatus();
  const [input, setInput] = useState(query);
  const [state, setState] = useState<LoadState>({ kind: "idle" });
  const [reload, setReload] = useState(0);
  // 관리자 '새로 받기'(fresh=1)는 다음 한 번만
  const freshRef = useRef(false);
  const [popular, setPopular] = useState<KeywordPopularView["keywords"]>([]);
  const [seasonal, setSeasonal] = useState<string[]>([]);
  const [produce, setProduce] = useState<ProduceHint | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const statusKnown = Boolean(status) || failed;
  const canUse = status ? status.canUseKeyword : true;

  useEffect(() => { setInput(query); }, [query]);

  // 분석 불러오기(로그인 상태를 안 뒤에)
  useEffect(() => {
    if (!query) {
      setState({ kind: "idle" });
      return;
    }
    if (!statusKnown) {
      setState({ kind: "loading", keyword: query });
      return;
    }
    if (!canUse) {
      setState({ kind: "locked" });
      return;
    }
    let active = true;
    const fresh = freshRef.current;
    freshRef.current = false;
    setState({ kind: "loading", keyword: query });
    const path = `/keyword/analyze?q=${encodeURIComponent(query)}${fresh ? "&fresh=1" : ""}`;
    void apiFetch(path, { silent: true })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: KeywordAnalysisView; error?: { code?: string; message?: string } } | null;
        if (!active) return;
        if (response.ok && payload?.ok && payload.data) setState({ kind: "ready", data: payload.data });
        else if (payload?.error?.code === "SELLER_LOGIN_REQUIRED") setState({ kind: "locked" });
        else setState({ kind: "error", code: payload?.error?.code, message: payload?.error?.message ?? "키워드 분석을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요." });
      })
      .catch(() => { if (active) setState({ kind: "error", message: "인터넷 연결을 확인하고 다시 시도해 주세요." }); });
    return () => { active = false; };
  }, [query, statusKnown, canUse, reload]);

  // 많이 찾은 키워드(분석을 쓸 수 있을 때) · 이번 달 성수기 품목(백과사전)
  useEffect(() => {
    if (!statusKnown || !canUse) return;
    let active = true;
    void apiFetch("/keyword/popular", { silent: true })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: KeywordPopularView } | null;
        if (active && payload?.ok && payload.data) setPopular(payload.data.keywords);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [statusKnown, canUse]);
  useEffect(() => {
    let active = true;
    void import("@/lib/encyclopedia").then((module) => {
      if (!active) return;
      const month = seoulMonth();
      const groups = module.itemsForMonth(month);
      const picks = [...groups.K, ...groups.H].sort((first, second) => second.level - first.level).map((item) => item.keyword || item.name);
      setSeasonal([...new Set(picks)].slice(0, 10));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  // 백과사전 품목과 이어지면 판매 시기를 함께
  useEffect(() => {
    setProduce(null);
    if (!query) return;
    let active = true;
    void Promise.all([import("./encyclopedia-search"), import("@/lib/encyclopedia")]).then(([search, module]) => {
      if (!active) return;
      const hit = search.searchProduce(query).find((item) => item.score >= 85);
      if (!hit) return;
      setProduce({ id: hit.item.id, name: hit.item.name, emoji: hit.item.emoji, sales: module.formatMonthRange(module.salesMonths(hit.item)), peak: module.formatMonthRange(module.peakMonths(hit.item)) });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [query]);

  const submit = (event?: FormEvent, value = input) => {
    event?.preventDefault();
    const next = cleanKeyword(value);
    if (!next) return;
    setParams({ q: next });
    if (next === query) setReload((current) => current + 1);
    if (status && !status.canUseKeyword) openSellerLogin("keyword");
    // 결과 자리가 화면 아래에 있으면(휴대폰) 그쪽으로
    window.setTimeout(() => {
      const anchor = resultRef.current;
      if (anchor && typeof anchor.scrollIntoView === "function" && anchor.getBoundingClientRect().top > window.innerHeight * 0.6) {
        anchor.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 60);
  };
  const pickKeyword = (keyword: string) => {
    setInput(keyword);
    submit(undefined, keyword);
  };

  return (
    <PageFrame>
      <main className="content-page kw-page">
        <section className="kw-hero">
          <span className="kw-eyebrow"><Sparkles size={14} aria-hidden="true" /> 네이버 자료로 보는 판매 타이밍</span>
          <h1>키워드 분석</h1>
          <p>상품 이름을 넣으면 네이버에서 <b>언제 잘 팔리는지</b>, 지금 <b>얼마나 찾는지</b>, <b>경쟁</b>은 어떤지, <b>누가</b> 찾는지 한 화면에 보여 드려요.</p>
          <form className="kw-search" onSubmit={submit} role="search">
            <Search size={20} aria-hidden="true" />
            <input
              type="search"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="예: 고구마, 샤인머스캣, 루테인"
              aria-label="분석할 검색어"
              maxLength={30}
              enterKeyHint="search"
            />
            <button type="submit">분석하기</button>
          </form>
          <KeywordSuggestions popular={popular} seasonal={seasonal} onPick={pickKeyword} />
        </section>

        <div ref={resultRef} className="kw-result-anchor" />
        {state.kind === "locked" && <LockedPanel keyword={query} signupReady={status?.signupReady !== false} pending={Boolean(status?.member && !status.member.consented)} />}
        {state.kind === "idle" && !canUse && statusKnown && <LockedPanel keyword="" signupReady={status?.signupReady !== false} pending={Boolean(status?.member && !status.member.consented)} />}
        {state.kind === "idle" && canUse && <IdleGuide />}
        {state.kind === "loading" && <LoadingPanel keyword={state.keyword} />}
        {state.kind === "error" && (
          <div className="kw-error" role="alert">
            <CircleAlert size={20} aria-hidden="true" />
            <div><strong>{state.code === "DAILY_LIMIT" ? "오늘 분석 횟수를 다 썼어요" : "분석하지 못했어요"}</strong><p>{state.message}</p></div>
            {state.code !== "DAILY_LIMIT" && <button type="button" onClick={() => setReload((current) => current + 1)}><RefreshCw size={15} aria-hidden="true" /> 다시 시도</button>}
          </div>
        )}
        {state.kind === "ready" && (
          <AnalysisView
            data={state.data}
            produce={produce}
            admin={status?.staff === "admin"}
            onPick={pickKeyword}
            onRefresh={() => {
              freshRef.current = true;
              setReload((current) => current + 1);
            }}
          />
        )}
      </main>
    </PageFrame>
  );
}

function KeywordSuggestions({ popular, seasonal, onPick }: { popular: KeywordPopularView["keywords"]; seasonal: string[]; onPick: (keyword: string) => void }) {
  const list = popular.length >= 3 ? popular.map((item) => item.keyword) : seasonal;
  if (list.length === 0) return null;
  return (
    <div className="kw-suggest">
      <span>{popular.length >= 3 ? <><Flame size={14} aria-hidden="true" /> 최근 7일 셀러들이 많이 본 키워드</> : <><CalendarClock size={14} aria-hidden="true" /> 이번 달 많이 파는 품목</>}</span>
      <div>{list.slice(0, 10).map((keyword) => <button key={keyword} type="button" onClick={() => onPick(keyword)}>{keyword}</button>)}</div>
    </div>
  );
}

function IdleGuide() {
  const items = [
    { icon: <LineChart size={20} />, title: "검색량 추이(곡선)", text: "최근 1년·3년 달마다 추정 검색수" },
    { icon: <CalendarClock size={20} />, title: "언제 팔까", text: "많이 찾는 달 · 판매 준비 시작 달" },
    { icon: <Users size={20} />, title: "누가 찾나", text: "여성·남성 · 연령대 · PC·모바일" },
    { icon: <Store size={20} />, title: "경쟁은 어떤가", text: "상품 수 ÷ 검색수 · 광고 클릭률" }
  ];
  return (
    <section className="kw-idle" aria-label="키워드 분석으로 볼 수 있는 것">
      {items.map((item) => (
        <article key={item.title}>
          <span className="kw-idle-icon" aria-hidden="true">{item.icon}</span>
          <strong>{item.title}</strong>
          <small>{item.text}</small>
        </article>
      ))}
    </section>
  );
}

function LoadingPanel({ keyword }: { keyword: string }) {
  return (
    <section className="kw-loading" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <strong>‘{keyword}’ 자료를 네이버에서 모으는 중이에요</strong>
      <small>처음 보는 검색어는 5초쯤 걸려요. 한 번 본 검색어는 하루 동안 바로 보여요.</small>
      <div className="kw-skeleton" aria-hidden="true"><span /><span /><span /><span /></div>
    </section>
  );
}

// 회원만 쓰는 키워드 분석 잠금 칸 — '로그인 / 회원가입'(카카오로 가입한 회원이 동의 전이면 가입 마무리)
function LockedPanel({ keyword, signupReady, pending }: { keyword: string; signupReady: boolean; pending: boolean }) {
  return (
    <section className="kw-locked">
      <div className="kw-locked-preview" aria-hidden="true">
        <div className="kw-locked-cards"><span /><span /><span /><span /></div>
        <svg viewBox="0 0 600 160" preserveAspectRatio="none"><path d="M0,120 C60,118 90,100 150,96 C210,92 240,130 300,124 C360,118 390,40 450,30 C510,22 540,70 600,64" /></svg>
      </div>
      <div className="kw-locked-body">
        <span className="kw-locked-icon" aria-hidden="true"><Lock size={22} /></span>
        <h2>{pending ? "가입 마무리만 하면 바로 분석해 드려요" : keyword ? `‘${keyword}’ 분석은 로그인 후 볼 수 있어요` : "키워드 분석은 로그인한 셀러만 쓸 수 있어요"}</h2>
        <p><b>회원가입</b>하면 검색량 추이·판매 시기·경쟁강도·성별·연령을 바로 볼 수 있어요. 공급가도 함께 보여요.</p>
        {pending ? (
          <button type="button" className="seller-join-button kw-locked-button" onClick={() => openSellerLogin("keyword")}>
            <ShieldCheck size={20} aria-hidden="true" /> <span>가입 마무리하기</span>
          </button>
        ) : (
          <SellerJoinActions reason="keyword" ready={signupReady} className="kw-locked-actions" />
        )}
      </div>
    </section>
  );
}

function SourceNotes({ sources }: { sources: KeywordAnalysisView["sources"] }) {
  const problems = (Object.entries(sources) as Array<[KeywordSourceKey, KeywordAnalysisView["sources"][KeywordSourceKey]]>).filter(([, state]) => state.status === "failed" || state.status === "missing");
  if (problems.length === 0) return null;
  return (
    <div className="kw-source-notes" role="note">
      <CircleAlert size={16} aria-hidden="true" />
      <ul>{problems.map(([key, state]) => <li key={key}><b>{KEYWORD_SOURCE_LABELS[key]}</b> — {state.status === "missing" ? "키가 아직 없어 이 자료는 빠졌어요." : state.message}</li>)}</ul>
    </div>
  );
}

function Panel({ icon, title, sub, children, className }: { icon: ReactNode; title: string; sub?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`kw-panel${className ? ` ${className}` : ""}`}>
      <header className="kw-panel-head">
        <span className="kw-panel-icon" aria-hidden="true">{icon}</span>
        <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
      </header>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="kw-empty">{text}</p>;
}

function AnalysisView({ data, produce, admin, onPick, onRefresh }: { data: KeywordAnalysisView; produce: ProduceHint | null; admin: boolean; onPick: (keyword: string) => void; onRefresh: () => void }) {
  const now = seoulMonth();
  const [range, setRange] = useState<"1y" | "3y">("1y");
  const [view, setView] = useState<"volume" | "compare">("volume");
  const [showAllRelated, setShowAllRelated] = useState(false);
  const trend = useMemo(() => data.trend ?? [], [data.trend]);
  const volumes = useMemo(() => (data.volume && trend.length ? estimateTrendVolumes(data.volume.total, trend.map((point) => point.ratio)) : null), [data.volume, trend]);
  const season = useMemo(() => keywordSeason(trend, now), [trend, now]);
  const competition = productCompetition(data.shop?.total, data.volume?.total);
  const blogCompetition = contentCompetition(data.content?.blog, data.volume?.total);
  const adLevel = adCompetitionLevel(data.ads?.compIdx);
  const shown = range === "1y" ? trend.slice(-12) : trend;
  const shownVolumes = volumes ? (range === "1y" ? volumes.slice(-12) : volumes) : null;
  const clicksByMonth = new Map((data.clicks ?? []).map((point) => [point.month, point.ratio]));
  const last12 = trend.slice(-12);
  const searchPeak = Math.max(...last12.map((point) => point.ratio), 0);
  const compareSeries: ChartSeries[] = [
    { key: "search", label: "네이버 검색", tone: "search", values: last12.map((point) => (searchPeak > 0 ? Math.round((point.ratio / searchPeak) * 1000) / 10 : null)), area: true },
    { key: "click", label: "네이버 쇼핑 클릭", tone: "click", values: last12.map((point) => clicksByMonth.get(point.month) ?? null) }
  ];
  const canCompare = (data.clicks ?? []).length > 0 && last12.length > 0;
  const nowInfo = season ? NOW_TEXT[season.nowLevel] : null;
  const related = showAllRelated ? data.related : data.related.slice(0, 12);
  const fetched = new Date(data.fetchedAt);
  const fetchedText = Number.isNaN(fetched.getTime()) ? "" : fetched.toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });

  return (
    <div className="kw-result">
      <header className="kw-result-head">
        <div>
          <span className="kw-eyebrow is-plain">분석 결과</span>
          <h2>‘{data.keyword}’</h2>
          <p>{fetchedText && `${fetchedText} 기준`} · 네이버 검색광고·데이터랩·검색 자료{data.cached ? " · 저장된 결과" : ""}{data.usage.limit !== null && ` · 오늘 ${data.usage.used}/${data.usage.limit}개 분석`}</p>
        </div>
        <div className="kw-result-links">
          <a href={`https://search.shopping.naver.com/search/all?query=${encodeURIComponent(data.keyword)}`} target="_blank" rel="noopener noreferrer">네이버 쇼핑 <ArrowUpRight size={14} aria-hidden="true" /></a>
          {admin && <button type="button" onClick={onRefresh}><RefreshCw size={14} aria-hidden="true" /> 새로 받기</button>}
        </div>
      </header>
      <SourceNotes sources={data.sources} />

      <div className="kw-stats">
        <article className="kw-stat">
          <span>월간 검색수</span>
          <strong>{data.volume ? count(data.volume.total) : "-"}<small>회</small></strong>
          <p>{data.volume ? `PC ${count(data.volume.pc)} · 모바일 ${count(data.volume.mobile)}` : "검색수 자료가 없어요"}</p>
        </article>
        <article className="kw-stat">
          <span>네이버 쇼핑 상품 수</span>
          <strong>{data.shop ? short(data.shop.total) : "-"}<small>{data.shop ? "개" : ""}</small></strong>
          <p>{competition ? <>경쟁강도 <b>{competition.ratio}</b> <em className={`kw-level is-${LEVEL_TONE[competition.level]}`}>{competition.label}</em></> : "상품 수 ÷ 검색수"}</p>
        </article>
        <article className="kw-stat">
          <span>광고 경쟁</span>
          <strong className={adLevel ? `kw-tone-${LEVEL_TONE[adLevel]}` : undefined}>{data.ads?.compIdx ?? "-"}</strong>
          <p>{data.ads ? `클릭률 PC ${data.ads.pcCtr}% · 모바일 ${data.ads.mobileCtr}%` : "광고 자료가 없어요"}</p>
        </article>
        <article className={`kw-stat is-now${nowInfo ? ` tone-${nowInfo.tone}` : ""}`}>
          <span>지금({now}월)은</span>
          <strong>{nowInfo ? nowInfo.label : "-"}</strong>
          <p>{season ? (season.steady ? "1년 내내 비슷하게 찾아요" : `많이 찾는 달 ${formatMonthSpan(season.peaks)}`) : "검색량 추이 자료가 없어요"}</p>
        </article>
        {season && season.yoy !== null && (
          <article className={`kw-stat ${season.yoy >= 0 ? "is-up" : "is-down"}`}>
            <span>작년보다</span>
            <strong>{season.yoy >= 0 ? <TrendingUp size={20} aria-hidden="true" /> : <TrendingDown size={20} aria-hidden="true" />}{season.yoy > 0 ? "+" : ""}{season.yoy}%</strong>
            <p>최근 12개월 검색 ÷ 그 전 12개월</p>
          </article>
        )}
      </div>

      <Panel
        icon={<LineChart size={18} />}
        title="검색량 추이"
        sub={view === "volume" ? "달마다 추정 검색수(최근 30일 검색수를 데이터랩 월별 비율에 맞춰 계산)" : "최근 12개월 · 가장 많은 달 = 100으로 맞춘 지수(같은 눈금)"}
        className="kw-panel-trend"
      >
        <div className="kw-toolbar">
          <div className="kw-segment" role="tablist" aria-label="그래프 보기">
            <button type="button" role="tab" aria-selected={view === "volume"} onClick={() => setView("volume")}>검색수</button>
            <button type="button" role="tab" aria-selected={view === "compare"} disabled={!canCompare} onClick={() => setView("compare")}>검색·쇼핑 클릭 비교</button>
          </div>
          {view === "volume" && (
            <div className="kw-segment is-small" role="tablist" aria-label="기간">
              <button type="button" role="tab" aria-selected={range === "1y"} onClick={() => setRange("1y")}>1년</button>
              <button type="button" role="tab" aria-selected={range === "3y"} disabled={trend.length <= 12} onClick={() => setRange("3y")}>3년</button>
            </div>
          )}
        </div>
        {trend.length === 0 ? <Empty text={data.sources.trend.message ?? "검색량 추이 자료가 없어요."} /> : view === "volume" ? (
          <TrendChart
            labels={shown.map((point) => monthLong(point.month))}
            tickLabel={(_, index) => (range === "1y" ? monthName(shown[index].month) : `${shown[index].month.slice(2, 4)}.${shown[index].month.slice(5, 7)}`)}
            series={[{ key: "search", label: shownVolumes ? "추정 검색수" : "검색 비율", tone: "search", values: shownVolumes ?? shown.map((point) => point.ratio), area: true }]}
            format={(value) => (shownVolumes ? short(value) : String(Math.round(value)))}
            ariaLabel={`‘${data.keyword}’ 달마다 ${shownVolumes ? "추정 검색수" : "검색 비율"} 곡선 그래프`}
          />
        ) : (
          <>
            <div className="kw-legend" aria-hidden="true">
              <span><i className="kw-swatch is-search" />네이버 검색</span>
              <span><i className="kw-swatch is-click is-dashed" />네이버 쇼핑 클릭(식품)</span>
            </div>
            <TrendChart
              labels={last12.map((point) => monthLong(point.month))}
              tickLabel={(_, index) => monthName(last12[index].month)}
              series={compareSeries}
              format={(value) => String(Math.round(value))}
              ariaLabel={`‘${data.keyword}’ 최근 12개월 검색과 쇼핑 클릭 지수 비교`}
            />
          </>
        )}
      </Panel>

      <Panel icon={<CalendarClock size={18} />} title="언제 팔면 좋을까요?" sub="최근 3년 같은 달끼리 평균한 검색 정도(진할수록 많이 찾음)">
        {season ? (
          <>
            <SeasonStrip monthly={season.monthly} peaks={season.peaks} start={season.start} now={now} />
            <ul className="kw-season-notes">
              {season.steady ? (
                <li><b>1년 내내 비슷하게 찾는 검색어예요.</b> 시즌보다 가격·구성·후기로 경쟁하세요.</li>
              ) : (
                <>
                  <li><span className="kw-dot-label is-peak" />많이 찾는 달 <b>{formatMonthSpan(season.peaks)}</b></li>
                  {season.start && <li><span className="kw-dot-label is-start" /><b>{season.start}월</b>부터 상세페이지·광고를 미리 준비하면 좋아요(검색이 늘기 한 달 전)</li>}
                </>
              )}
              {nowInfo && <li><span className={`kw-dot-label is-now tone-${nowInfo.tone}`} />지금({now}월) <b>{nowInfo.label}</b> — {nowInfo.note}</li>}
            </ul>
          </>
        ) : <Empty text="검색량 추이 자료가 없어 시즌을 계산하지 못했어요." />}
        {produce && (
          <Link className="kw-produce" to={`/encyclopedia/${produce.id}`}>
            <span className="kw-produce-emoji" aria-hidden="true">{produce.emoji ?? "🌱"}</span>
            <span><b>두고푸드 백과사전 · {produce.name}</b><small>판매 시기 {produce.sales} · 성수기 {produce.peak}</small></span>
            <BookOpen size={16} aria-hidden="true" />
          </Link>
        )}
      </Panel>

      <div className="kw-grid-2">
        <Panel icon={<Users size={18} />} title="누가 찾나요?" sub="네이버 쇼핑(식품) 클릭 기준 · 최근 12개월">
          {data.gender ? (
            <>
              <h3 className="kw-subhead">성별</h3>
              <ShareBar ariaLabel="성별 나눔" items={[{ key: "f", label: "여성", value: data.gender.female, tone: "female" }, { key: "m", label: "남성", value: data.gender.male, tone: "male" }]} />
            </>
          ) : <Empty text={data.sources.shopping.status === "ok" || data.sources.shopping.status === "empty" ? "성별 자료가 없어요(쇼핑 클릭이 적은 검색어)." : "성별·연령 자료를 받지 못했어요."} />}
          {data.ages && (
            <>
              <h3 className="kw-subhead">연령대</h3>
              <AgeBars rows={data.ages.map((row) => ({ label: AGE_GROUP_LABELS[row.group] ?? row.group, share: row.share }))} />
            </>
          )}
        </Panel>
        <Panel icon={<Search size={18} />} title="어디서 찾나요?" sub="네이버 검색 기준 · 최근 30일">
          {data.volume && data.volume.total > 0 ? (
            <>
              <ShareBar ariaLabel="PC·모바일 나눔" items={[
                { key: "mo", label: "모바일", value: Math.round((data.volume.mobile / data.volume.total) * 1000) / 10, tone: "search" },
                { key: "pc", label: "PC", value: Math.round((data.volume.pc / data.volume.total) * 1000) / 10, tone: "neutral" }
              ]} />
              <dl className="kw-facts">
                <div><dt>월평균 광고 클릭</dt><dd>{data.ads ? `PC ${count(data.ads.pcClicks)} · 모바일 ${count(data.ads.mobileClicks)}` : "-"}</dd></div>
                <div><dt>평균 노출 광고 수</dt><dd>{data.ads ? `${data.ads.depth}개` : "-"}</dd></div>
              </dl>
            </>
          ) : <Empty text="검색수 자료가 없어요." />}
        </Panel>
      </div>

      <Panel icon={<Store size={18} />} title="경쟁은 어떤가요?" sub="낮을수록 찾는 사람에 비해 파는 상품·글이 적어 들어가기 좋아요">
        <div className="kw-compete">
          <CompeteRow label="상품 경쟁강도" level={competition?.level ?? null} value={competition ? String(competition.ratio) : "-"} note={data.shop && data.volume ? `상품 ${count(data.shop.total)}개 ÷ 검색 ${count(data.volume.total)}회` : "상품 수 또는 검색수 자료가 없어요"} />
          <CompeteRow label="광고 경쟁" level={adLevel} value={data.ads?.compIdx ?? "-"} note="네이버 검색광고가 매긴 경쟁 정도" />
          <CompeteRow label="블로그 경쟁강도" level={blogCompetition?.level ?? null} value={blogCompetition ? String(blogCompetition.ratio) : "-"} note={data.content?.blog !== null && data.content?.blog !== undefined ? `블로그 글 ${count(data.content.blog)}개${data.content.cafe !== null ? ` · 카페 글 ${count(data.content.cafe)}개` : ""}` : "블로그·카페 글 수 자료가 없어요"} />
        </div>
      </Panel>

      <Panel icon={<ShoppingBag size={18} />} title="네이버 쇼핑 가격대" sub="이 검색어 앞쪽 상품 기준(배송비 제외)">
        {data.shop?.prices ? (
          <>
            <div className="kw-prices">
              <div><span>최저</span><b>{won(data.shop.prices.min)}</b></div>
              <div><span>평균</span><b>{won(data.shop.prices.avg)}</b></div>
              <div><span>중간</span><b>{won(data.shop.prices.median)}</b></div>
              <div><span>최고</span><b>{won(data.shop.prices.max)}</b></div>
            </div>
            {data.shop.categories.length > 0 && (
              <p className="kw-cats">많이 나온 분류 {data.shop.categories.map((category) => <span key={category.name}>{category.name} <small>{category.count}</small></span>)}</p>
            )}
            <ol className="kw-shop-items">
              {data.shop.items.map((item, index) => (
                <li key={`${item.title}-${index}`}>
                  <span className="kw-shop-rank">{index + 1}</span>
                  {item.image ? <img src={item.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="kw-shop-thumb" aria-hidden="true" />}
                  <span className="kw-shop-copy"><b>{item.title}</b><small>{item.mall}{item.category ? ` · ${item.category}` : ""}</small></span>
                  <strong>{won(item.price)}</strong>
                  {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer nofollow" aria-label={`${item.title} 네이버 쇼핑에서 보기`}><ArrowUpRight size={15} /></a>}
                </li>
              ))}
            </ol>
          </>
        ) : <Empty text={data.sources.shop.message ?? "네이버 쇼핑 자료가 없어요."} />}
      </Panel>

      <Panel icon={<Megaphone size={18} />} title="연관 키워드" sub="네이버 검색광고 연관 검색어 · 월간 검색수(최근 30일) · 누르면 그 키워드로 분석">
        {data.related.length > 0 ? (
          <>
            <div className="kw-related-wrap">
              <table className="kw-related">
                <thead><tr><th scope="col">키워드</th><th scope="col">PC</th><th scope="col">모바일</th><th scope="col">합계</th><th scope="col">광고 경쟁</th></tr></thead>
                <tbody>
                  {related.map((row) => (
                    <tr key={row.keyword}>
                      <th scope="row"><button type="button" onClick={() => onPick(row.keyword)}>{row.keyword} <ChevronRight size={13} aria-hidden="true" /></button></th>
                      <td>{count(row.pc)}</td>
                      <td>{count(row.mobile)}</td>
                      <td><b>{count(row.total)}</b></td>
                      <td>{row.compIdx ? <em className={`kw-level is-${LEVEL_TONE[adCompetitionLevel(row.compIdx) ?? "mid"]}`}>{row.compIdx}</em> : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.related.length > 12 && <button type="button" className="kw-more" onClick={() => setShowAllRelated((current) => !current)}>{showAllRelated ? "접기" : `연관 키워드 ${data.related.length}개 모두 보기`}</button>}
          </>
        ) : <Empty text="연관 키워드가 없어요." />}
      </Panel>

      <Panel icon={<Sparkles size={18} />} title="두고푸드에서 바로 팔 수 있는 상품" sub={data.products.length ? "이름에 이 검색어가 든 두고푸드 공급 상품" : undefined}>
        {data.products.length > 0 ? (
          <ul className="kw-products">
            {data.products.map((product) => (
              <li key={product.id}>
                <Link to={`/?q=${encodeURIComponent(product.name)}`}>
                  {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <span className="kw-product-thumb" aria-hidden="true" />}
                  <span className="kw-product-copy">
                    <b>{product.name}</b>
                    <small>{product.categoryName ?? "두고푸드"}{product.isSoldOut ? " · 품절" : ""}</small>
                    {data.pricesLocked || product.generalPrice === null
                      ? <em className="kw-product-lock"><Lock size={12} aria-hidden="true" /> 공급가는 로그인 후</em>
                      : <em>일반공급가 <strong>{won(product.generalPrice)}</strong>{product.aPrice !== null && product.aPrice !== product.generalPrice ? ` · 수강생 ${won(product.aPrice)}` : ""}</em>}
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="kw-no-products">
            <p>아직 이 검색어로 두고푸드에 등록된 상품이 없어요. 소싱 요청을 남겨 주시면 산지를 찾아 연락드려요.</p>
            <Link to="/sourcing">소싱 요청하기 <ChevronRight size={14} aria-hidden="true" /></Link>
          </div>
        )}
      </Panel>

      <p className="kw-footnote">자료: 네이버 검색광고 키워드 도구 · 네이버 데이터랩(검색어 트렌드·쇼핑인사이트) · 네이버 검색 API. 월별 검색수와 성별·연령은 네이버가 준 비율로 낸 추정치예요. 판매 결과를 보장하지 않는 참고 자료로 써 주세요.</p>
    </div>
  );
}

function CompeteRow({ label, level, value, note }: { label: string; level: CompetitionLevel | null; value: string; note: string }) {
  const steps: CompetitionLevel[] = ["very-low", "low", "mid", "high", "very-high"];
  const position = level ? steps.indexOf(level) : -1;
  return (
    <div className="kw-compete-row">
      <div className="kw-compete-head"><span>{label}</span><b>{value}</b>{level && <em className={`kw-level is-${LEVEL_TONE[level]}`}>{COMPETITION_LABELS[level]}</em>}</div>
      <div className="kw-gauge" aria-hidden="true">{steps.map((step, index) => <span key={step} className={`${index === position ? "is-on " : ""}tone-${LEVEL_TONE[step]}`} />)}</div>
      <small>{note}</small>
    </div>
  );
}
