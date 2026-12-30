// 공개 '주간 추천 상품'(/pick, 2026-12-30 전 이름 '격주 추천 상품' — 2026-12-25 관리자 요청 "오픈 채팅 단톡방에 카톡으로 보내는 추천 — 누르면 지금 두고푸드에서 가장 잘
// 팔리는 상품을, 농·축·수산물 3개 + 가공·건강식품 3개로", 같은 날 두 번째 요청 "2주 단위로, 매주 월요일에 보내게", 2026-12-26 "TOP 10으로 —
// 카테고리는 똑같이 두 묶음" → 묶음마다 TOP 10, 1~3위 번호 강조, 머리 칸 묶음 칩을 누르면 그 묶음으로, 같은 날 두 번째 "10개씩 보여 주고 여기서
// 슬라이드로 넘길 수 있게 — 1위 2위 3위는 좋아" → 묶음마다 옆으로 넘기는 슬라이드 `PickSlider`(PC 3장 · 태블릿 2장 · 휴대폰 1장 + 다음 카드 살짝,
// 아래 점), 같은 날 세 번째 "손가락으로 밀지 말고 왼쪽·오른쪽 화살표를 눌러 넘기게 · 농·축·수산물 / 가공식품 / 건강식품 세 묶음 · TOP 10은 회원만 ·
// 건강식품은 국내 배송인지 해외 배송인지 정확하게" → 넘기기는 화살표만(PC·태블릿·휴대폰 모두, 손가락·트랙패드로는 넘어가지 않음) · 묶음 3개 ·
// 회원이 아니면 서버가 상품을 주지 않고(401 SELLER_LOGIN_REQUIRED) 가입 안내 `PicksLocked` · 카드마다 배송 표시 `DeliveryBadge`(건강식품은 늘,
// 다른 묶음은 해외 배송일 때만)), 2026-12-30 "2주마다 말고 매주 월요일 오전(점심 전)에 보내는 주 단위로" → 회차는 월요일 ~ 그 주 일요일 ·
// 이름 '주간 추천' · 자동 추천은 최근 7일 판매 순위. 위 메뉴 판매 도구 ▾ 맨 위 · 메인 홈 배너(PublicCatalog.tsx `PickTopBanner`).
// 자료: 서버 /api/catalog/picks — 관리자가 게시한 회차(?set=YYYYMMDD = 시작 월요일, 관리자 미리보기 ?preview=1) → 없으면 오늘이 든 게시 회차
// (월요일 ~ 그 주 일요일) → 그것도 없으면 최근 7일 판매로 자동 추천. 카드 안 옵션 팝업·배송비 안내·가격 잠금은 공개 단가표와 같은 부품
// (product-cards·catalog-format)을 씁니다.
// 카카오톡 링크 미리보기(제목·그림)는 빌드 때 만드는 pick.html(vite.config.ts pickSharePage)이 맡습니다.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Ban, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, Eye, Flame, History, House, Layers, Leaf, MessageSquareQuote, Plane, RefreshCw, ShieldCheck, TrendingDown, Trophy, Truck, type LucideIcon } from "lucide-react";
import { GENERAL_PRICE_LABEL, STUDENT_PRICE_LABEL, type PublicProductGroup } from "@repo/shared/product-groups";
import {
  PICK_DELIVERY_LABELS,
  PICK_GROUPS,
  PICK_GROUP_KEYS,
  pickPagePath,
  pickRoundPeriodText,
  type PickDelivery,
  type PickGroupKey,
  type PickReasonKind,
  type PublicPickItem,
  type PublicPickSection,
  type PublicPicksView
} from "@repo/shared/monthly-picks";
import { apiFetch } from "@/lib/api";
import { notePricesLocked, usePricesLocked } from "@/lib/price-lock";
import { PUBLIC_SHOP_URL } from "@/lib/public-menu";
import { SUPPLY_STATUS_LABELS } from "@/lib/supply-status";
import { PriceLockedBlock, SellerJoinActions } from "@/components/seller/SellerAuth";
import { Public3D, type Public3DName } from "@/components/public-nav/Public3D";
import { openSellerLogin, useSellerStatus } from "@/lib/seller-session";
import { PageFrame, ShippingInfoModal } from "./PublicCatalog";
import { ProductOptionsModal, buildCatalogCards, summarizeOptions, type CatalogCard } from "./product-cards";
import { ProductThumb, shippingFeeSummary } from "./catalog-format";
import type { Category, Product, PublicShippingPolicy } from "./types";
import "./seller-lock.css";
import "./monthly-picks.css";

type PicksView = PublicPicksView<Product, PublicProductGroup, Category, PublicShippingPolicy>;
// locked: 회원이 아니라 서버가 상품을 주지 않음(가입 안내 화면)
type LoadState = { kind: "loading" } | { kind: "ready"; view: PicksView } | { kind: "locked" } | { kind: "error"; message: string };
type ShippingInfo = { product: Product; policy?: PublicShippingPolicy };

const PAGE_TITLE = "주간 추천 상품 · 두고푸드";
const SECTION_ART: Record<PickGroupKey, Public3DName> = { fresh: "leafy-green", processed: "honey-pot", health: "pill" };
const DELIVERY_ICONS: Record<PickDelivery, LucideIcon> = { domestic: House, overseas: Plane };
// 판매 순위는 최근 7일 하나(2026-12-30 주간 회차부터 — 예전 '최근 2주 판매 N위' 트로피 칩은 없앰)
const REASON_ICONS: Record<PickReasonKind, LucideIcon> = { week_rank: Flame, price_down: TrendingDown, in_season: Leaf };
// 1~3위는 번호를 연두로(TOP 10 안에서 눈에 띄게, 2026-12-26)
const TOP_RANK_HIGHLIGHT = 3;

/** 묶음 칸 주소 이름(머리 칸 칩이 이리로 옮겨 줌) */
function sectionAnchorId(key: PickGroupKey) {
  return `pk-group-${key}`;
}

/**
 * 머리 칸 묶음 칩 → 그 묶음으로(휴대폰은 카드가 한 줄에 하나라 TOP 10이면 길어서, 2026-12-26). 주소(#)는 바꾸지 않고 옮긴 뒤
 * 그 묶음에 포커스를 줘 다음 Tab이 그 묶음 카드부터 가게 합니다. 칸을 못 찾으면 링크 그대로(#) 옮겨 갑니다.
 */
function jumpToSection(event: ReactMouseEvent<HTMLAnchorElement>, key: PickGroupKey) {
  const target = document.getElementById(sectionAnchorId(key));
  if (!target) return;
  event.preventDefault();
  if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  target.focus({ preventScroll: true });
}

function prefersReducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 슬라이드 칸에서 읽은 크기(px) — 지금 보이는 카드·화살표를 셈(화면 없이 시험할 수 있게 따로) */
export type PickSlideMetrics = { scrollLeft: number; clientWidth: number; scrollWidth: number; starts: number[]; widths: number[] };
/** overflow: 옆으로 넘길 카드가 있음 · first~last: 다 보이는 카드(0부터) */
export type PickSlideState = { overflow: boolean; canPrev: boolean; canNext: boolean; first: number; last: number };

const SLIDE_SLACK = 2;
/** 화살표로 옮겨 가는 곳을 기억하는 때(ms) — 부드럽게 넘어가는 동안 또 누를 때만 씀 */
const SLIDE_HEADING_MS = 1500;
const NO_SLIDE: PickSlideState = { overflow: false, canPrev: false, canNext: false, first: 0, last: 0 };

/**
 * 지금 보이는 카드와 화살표 상태(2026-12-26 슬라이드). 카드 위치(starts)는 슬라이드 칸 안 위치 — 첫 카드 위치가 칸 안쪽 여백이라
 * 보이는 곳 = [넘긴 만큼 + 여백, 넘긴 만큼 + 칸 폭 − 여백]. 다 보이는 카드가 없으면(옮기는 중 등) 왼쪽 끝에 가장 가까운 카드.
 */
export function pickSlideState(metrics: PickSlideMetrics): PickSlideState {
  const count = metrics.starts.length;
  if (count === 0) return NO_SLIDE;
  const overflow = count > 1 && metrics.scrollWidth > metrics.clientWidth + SLIDE_SLACK;
  const inset = metrics.starts[0];
  const viewStart = metrics.scrollLeft + inset;
  const viewEnd = metrics.scrollLeft + metrics.clientWidth - inset;
  let first = -1;
  let last = -1;
  metrics.starts.forEach((start, index) => {
    if (start >= viewStart - SLIDE_SLACK && start + (metrics.widths[index] ?? 0) <= viewEnd + SLIDE_SLACK) {
      if (first < 0) first = index;
      last = index;
    }
  });
  if (first < 0) {
    first = metrics.starts.reduce((best, start, index) => (Math.abs(start - viewStart) < Math.abs(metrics.starts[best] - viewStart) ? index : best), 0);
    last = first;
  }
  return {
    overflow,
    canPrev: overflow && metrics.scrollLeft > SLIDE_SLACK,
    canNext: overflow && metrics.scrollLeft + metrics.clientWidth < metrics.scrollWidth - SLIDE_SLACK,
    first,
    last
  };
}

/** 화살표로 옮겨 갈 카드: 다음 = 다 보이는 마지막 카드 다음 · 이전 = 보이는 수만큼 앞(PC 01~03 → 04~06 → 07~09 → 08~10) */
export function pickSlideTarget(state: PickSlideState, count: number, direction: 1 | -1) {
  const perView = Math.max(1, state.last - state.first + 1);
  return direction > 0 ? Math.min(count - 1, state.last + 1) : Math.max(0, state.first - perView);
}

function sameSlide(a: PickSlideState, b: PickSlideState) {
  return a.overflow === b.overflow && a.canPrev === b.canPrev && a.canNext === b.canNext && a.first === b.first && a.last === b.last;
}

/** 화면 읽기 안내: "농·축·수산물 4~6위를 보고 있어요(전체 10개)" · 한 장이면 "4위" */
export function pickSlideAnnounce(label: string, state: PickSlideState, count: number) {
  const range = state.first === state.last ? `${state.first + 1}위` : `${state.first + 1}~${state.last + 1}위`;
  return `${label} ${range}를 보고 있어요(전체 ${count}개)`;
}

/** 한국 시각 조각(연·월·일·시·분) */
export function seoulParts(value: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute") };
}

/** "12/25 20:29"(한국 시각) — 가격·품절을 읽은 때 */
export function pickStampText(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const { month, day, hour, minute } = seoulParts(date);
  return `${month}/${day} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** 옵션 줄: "옵션 4개 · 5kg · 10kg · 15kg 외" */
export function pickOptionLine(labels: string[]) {
  const shown = labels.map((label) => label.trim()).filter(Boolean).slice(0, 3);
  const more = labels.length > shown.length ? " 외" : "";
  return shown.length > 0 ? `옵션 ${labels.length}개 · ${shown.join(" · ")}${more}` : `옵션 ${labels.length}개`;
}

function won(value: number) {
  return Math.max(0, Math.round(value)).toLocaleString("ko-KR");
}

// 공개 단가표 응답과 같은 기본값(예전 응답 칸이 비어 있을 때)
function normalizeProducts(products: Product[]): Product[] {
  return products.map((product) => ({
    ...product,
    salePrice: product.salePrice ?? null,
    salePriceMode: product.salePriceMode ?? "autonomous",
    saleStartMonth: product.saleStartMonth ?? null,
    saleEndMonth: product.saleEndMonth ?? null,
    isAlwaysOnSale: product.isAlwaysOnSale ?? false,
    options: product.options ?? []
  }));
}

export function MonthlyPicksPage() {
  const [params] = useSearchParams();
  const set = params.get("set") ?? "";
  const preview = params.get("preview") === "1";
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const previous = document.title;
    document.title = PAGE_TITLE;
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setState({ kind: "loading" });
    const query = new URLSearchParams();
    if (set) query.set("set", set);
    if (preview) query.set("preview", "1");
    const search = query.toString();
    void (async () => {
      try {
        // 가격 잠금: 관리자·공급사 계정은 로그인 표를, 셀러 회원은 쿠키를 함께 보내 가격을 받습니다(공개 단가표와 같음).
        const response = await apiFetch(`/catalog/picks${search ? `?${search}` : ""}`, { silent: true });
        const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: PicksView; error?: { code?: string; message?: string } } | null;
        if (!active) return;
        // 회원 전용(2026-12-26): 로그인하지 않았으면 서버가 상품 없이 401 — 가입 안내 화면(로그인하면 화면을 새로 열어 다시 받음)
        if (response.status === 401 && payload?.error?.code === "SELLER_LOGIN_REQUIRED") {
          setState({ kind: "locked" });
          return;
        }
        if (!response.ok || !payload?.ok || !payload.data) {
          setState({ kind: "error", message: payload?.error?.message || "잠시 뒤 다시 열어 주세요." });
          return;
        }
        notePricesLocked(payload.data.pricesLocked);
        setState({ kind: "ready", view: { ...payload.data, products: normalizeProducts(payload.data.products ?? []) } });
      } catch {
        if (active) setState({ kind: "error", message: "인터넷 연결을 확인하고 다시 불러와 주세요." });
      }
    })();
    return () => {
      active = false;
    };
  }, [set, preview, attempt]);

  return (
    <PageFrame>
      <main className={`content-page pick-page${state.kind === "locked" ? " enc-lock-page is-picks" : ""}`}>
        {state.kind === "ready" ? (
          <PicksContent view={state.view} />
        ) : state.kind === "locked" ? (
          <PicksLocked />
        ) : state.kind === "error" ? (
          <PicksState title="추천 상품을 불러오지 못했어요" text={state.message} art="hourglass" onRetry={() => setAttempt((value) => value + 1)} />
        ) : (
          <PicksLoading />
        )}
      </main>
    </PageFrame>
  );
}

function PicksContent({ view }: { view: PicksView }) {
  const currentMonth = useMemo(() => seoulParts(new Date()).month, []);
  const policyById = useMemo(() => new Map(view.shippingPolicies.map((policy) => [policy.id, policy])), [view.shippingPolicies]);
  // 추천 상품마다 카드 하나(옵션 묶음이면 묶음 옵션 모두 — 서버가 묶음 옵션을 함께 보냄)
  const cards = useMemo(() => {
    const byId = new Map(view.products.map((product) => [product.id, product]));
    const map = new Map<string, CatalogCard>();
    for (const section of view.sections) {
      for (const item of section.items) {
        const product = byId.get(item.productId);
        if (!product) continue;
        const card = buildCatalogCards([product], view.products, view.groups)[0];
        if (card) map.set(item.productId, card);
      }
    }
    return map;
  }, [view]);
  const sections = useMemo(
    () => view.sections.map((section) => ({ ...section, items: section.items.filter((item) => cards.has(item.productId)) })).filter((section) => section.items.length > 0),
    [view.sections, cards]
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const [shipping, setShipping] = useState<ShippingInfo | null>(null);
  const openCard = openId ? cards.get(openId) ?? null : null;
  const closeOptions = useCallback(() => setOpenId(null), []);
  const stamp = pickStampText(view.generatedAt);

  return (
    <>
      <PickHero view={view} sections={sections} stamp={stamp} />
      {view.issue && !view.issue.published && (
        <p className="pk-notice is-preview" role="note"><Eye size={15} aria-hidden="true" /> 게시 전 미리보기예요. 관리자에게만 보이고, 게시하면 단톡방 링크로 누구나 볼 수 있어요.</p>
      )}
      {view.fallback && (
        <p className="pk-notice" role="note">
          <History size={15} aria-hidden="true" />
          {view.requested ? `${pickRoundPeriodText(view.requested)} 추천은 지금 볼 수 없어 최신 추천을 보여 드려요.` : "주소의 추천 회차를 찾지 못해 최신 추천을 보여 드려요."}
        </p>
      )}
      {sections.length === 0 ? (
        <PicksState title="이번 추천 상품을 준비하고 있어요" text="곧 새 추천으로 찾아올게요. 그동안 전체 상품 단가표에서 상품을 둘러봐 주세요." art="hourglass" />
      ) : (
        sections.map((section) => (
          <PickSectionView
            key={section.key}
            section={section}
            cards={cards}
            categories={view.categories}
            policyById={policyById}
            currentMonth={currentMonth}
            onOpen={setOpenId}
            onShipping={setShipping}
          />
        ))
      )}
      <PickEnd view={view} stamp={stamp} />
      {openCard && (
        <ProductOptionsModal card={openCard} categories={view.categories} policyById={policyById} currentMonth={currentMonth} onShipping={setShipping} onClose={closeOptions} />
      )}
      {shipping && <ShippingInfoModal product={shipping.product} policy={shipping.policy} onClose={() => setShipping(null)} />}
    </>
  );
}

function PickHero({ view, sections, stamp }: { view: PicksView; sections: PublicPickSection[]; stamp: string }) {
  // 회차: 월요일 ~ 그 주 일요일(7일) · 자동 추천: 최근 7일 판매 순위 — 기간은 오른쪽(휴대폰은 아래) '추천 기간' 칸에.
  // 머리 작은 글은 늘 '주간 추천 TOP 10'(2026-12-26 세 번째 요청 "TOP 10만 격주로 우리가 추천해 준다는 형태로" → 2026-12-30 매주).
  const issueId = view.issue?.id ?? null;
  return (
    <section className="pk-hero" aria-labelledby="pk-title">
      <div className="pk-hero-main">
        <p className="pk-eyebrow"><Trophy size={14} aria-hidden="true" /> 두고푸드 PICK · 주간 추천 TOP 10</p>
        <h1 id="pk-title">{view.title}</h1>
        <p className="pk-sub">{view.subtitle}</p>
        {sections.length > 0 && (
          <ul className="pk-chips" aria-label="추천 상품 묶음 — 누르면 그 묶음으로 가요">
            {sections.map((section) => (
              <li key={section.key} className={`is-${section.key} is-jump`}>
                <a href={`#${sectionAnchorId(section.key)}`} onClick={(event) => jumpToSection(event, section.key)}>
                  {section.label} <b>TOP {section.items.length}</b>
                  <ChevronDown size={14} strokeWidth={2.6} aria-hidden="true" />
                </a>
              </li>
            ))}
            <li className="is-basis">판매 기록 · 지금 공급가 기준</li>
          </ul>
        )}
        <div className="pk-hero-actions">
          <a className="pk-hero-btn is-primary" href={PUBLIC_SHOP_URL} target="_blank" rel="noreferrer">두고푸드 도매몰 <ArrowUpRight size={15} aria-hidden="true" /></a>
          <Link className="pk-hero-btn" to="/">전체 상품 단가표</Link>
        </div>
      </div>
      <div className="pk-hero-side">
        <Public3D name="trophy" size={84} className="pk-hero-art" />
        <dl className="pk-hero-facts">
          <div>
            <dt>{issueId ? "추천 기간" : "추천 방식"}</dt>
            <dd>{issueId ? pickRoundPeriodText(issueId, "long") : "최근 7일 판매 순위"}</dd>
          </div>
          {stamp && (
            <div>
              <dt>상품 정보 기준</dt>
              <dd><Clock3 size={13} aria-hidden="true" /> {stamp}</dd>
            </div>
          )}
        </dl>
      </div>
    </section>
  );
}

type SectionProps = {
  section: PublicPickSection;
  cards: Map<string, CatalogCard>;
  categories: Category[];
  policyById: Map<string, PublicShippingPolicy>;
  currentMonth: number;
  onOpen: (productId: string) => void;
  onShipping: (info: ShippingInfo) => void;
};

function PickSectionView({ section, cards, categories, policyById, currentMonth, onOpen, onShipping }: SectionProps) {
  const headingId = `pk-sec-${section.key}`;
  return (
    <section id={sectionAnchorId(section.key)} className={`pk-section is-${section.key}`} aria-labelledby={headingId} tabIndex={-1}>
      <header className="pk-section-head">
        <span className="pk-section-art"><Public3D name={SECTION_ART[section.key]} size={34} /></span>
        <div>
          <h2 id={headingId}>{section.label} <span className="pk-section-count">TOP {section.items.length}</span></h2>
          <p>{section.lead}</p>
          {section.key === "health" && <DeliveryCounts section={section} cards={cards} />}
        </div>
      </header>
      <PickSlider sectionKey={section.key} label={section.label} count={section.items.length}>
        {section.items.map((item) => {
          const card = cards.get(item.productId);
          return card ? (
            <PickCard key={item.productId} group={section.key} item={item} card={card} categories={categories} policyById={policyById} currentMonth={currentMonth} onOpen={() => onOpen(item.productId)} onShipping={onShipping} />
          ) : null;
        })}
      </PickSlider>
    </section>
  );
}

/** 카드 배송(국내/해외) — 서버가 상품·카테고리 배송유형으로 정한 값, 예전 응답이면 상품 배송유형 */
function deliveryOf(item: PublicPickItem, card: CatalogCard): PickDelivery {
  return item.delivery ?? (card.options[0]?.shippingType === "overseas" ? "overseas" : "domestic");
}

/** 배송 표시(2026-12-26 "건강식품은 해외 배송인지 국내 배송인지 정확하게"): 국내 배송 = 초록 집 · 해외 배송 = 파랑 비행기(추천 까닭 칩과 헷갈리지 않게 테두리) */
function DeliveryBadge({ kind }: { kind: PickDelivery }) {
  const Icon = DELIVERY_ICONS[kind];
  return (
    <span className={`pk-deliv is-${kind}`}>
      <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
      {PICK_DELIVERY_LABELS[kind]}
    </span>
  );
}

/** 건강식품 묶음 머리: "국내 배송 6개 · 해외 배송 4개" */
function DeliveryCounts({ section, cards }: { section: PublicPickSection; cards: Map<string, CatalogCard> }) {
  const counts: Record<PickDelivery, number> = { domestic: 0, overseas: 0 };
  for (const item of section.items) {
    const card = cards.get(item.productId);
    if (card) counts[deliveryOf(item, card)] += 1;
  }
  const kinds = (["domestic", "overseas"] as const).filter((kind) => counts[kind] > 0);
  if (kinds.length === 0) return null;
  return (
    <ul className="pk-deliv-sum" aria-label={`${section.label} 배송 나눠 보기`}>
      {kinds.map((kind) => (
        <li key={kind}><DeliveryBadge kind={kind} /> <b>{counts[kind]}개</b></li>
      ))}
    </ul>
  );
}

/**
 * 묶음 슬라이드(2026-12-26 관리자 요청 "10개씩 보여 주고 여기서 슬라이드로 넘길 수 있게"): 카드는 옆으로 한 줄(PC 3장 · 태블릿 2장 · 휴대폰
 * 1장 + 다음 카드 살짝), 좌우 화살표는 보이는 수만큼 넘기고(끝이면 흐리게) 사진 한가운데 높이에, 아래 점은 지금 보이는 순위.
 * 같은 날 세 번째 요청 "손가락으로 밀어 넘기지 말고 왼쪽·오른쪽 화살표를 눌렀을 때만" → 칸은 overflow-x: hidden(손가락·트랙패드·휠로는
 * 넘어가지 않음, 위아래 페이지 스크롤은 그대로)이고 화살표만 scrollTo로 옮깁니다(PC·태블릿·휴대폰 모두 화살표 보임). Tab으로 가려진 카드의
 * 버튼에 가면 브라우저가 그 카드까지 옮겨 주고 점·화살표도 따라 바뀝니다. 다 들어가면(예전 3개 회차 PC) 화살표·점 없음.
 */
function PickSlider({ sectionKey, label, count, children }: { sectionKey: PickGroupKey; label: string; count: number; children: ReactNode }) {
  const sliderRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState<PickSlideState>(NO_SLIDE);
  const [navTop, setNavTop] = useState(0);
  // 화면 읽기 안내는 화살표를 누를 때만(처음 열 때·Tab으로 옮겨 갈 때는 조용히) — 누르자마자 다 넘어간 뒤 보일 순위로.
  // 예전에는 넘기기가 멈추길 0.35초 기다렸는데, 부드럽게 넘어가는 끝부분이 느려 중간 카드("7~8위")를 읽는 일이 있었습니다.
  const [announce, setAnnounce] = useState("");
  // 화살표로 옮겨 가는 곳: 넘어가는 동안 또 누르면 여기서부터 셈(중간 카드 기준이면 같은 칸으로 다시 가거나 덜 넘어감) ·
  // 다 넘어가 잰 값이 같아지면 비움(어긋나면 SLIDE_HEADING_MS 뒤 무시)
  const heading = useRef<{ state: PickSlideState; at: number } | null>(null);
  const trackId = `pk-track-${sectionKey}`;

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const cards = Array.from(track.children) as HTMLElement[];
    const next = pickSlideState({
      scrollLeft: track.scrollLeft,
      clientWidth: track.clientWidth,
      scrollWidth: track.scrollWidth,
      starts: cards.map((card) => card.offsetLeft),
      widths: cards.map((card) => card.offsetWidth)
    });
    setSlide((previous) => (sameSlide(previous, next) ? previous : next));
    if (heading.current && sameSlide(heading.current.state, next)) heading.current = null;
    const media = track.querySelector<HTMLElement>(".pk-card-media");
    const slider = sliderRef.current;
    if (media && slider && media.offsetHeight > 0) {
      const top = Math.round(media.getBoundingClientRect().top - slider.getBoundingClientRect().top + media.offsetHeight / 2);
      setNavTop((previous) => (previous === top ? previous : top));
    }
  }, []);

  useLayoutEffect(() => {
    measure();
    const track = trackRef.current;
    if (!track) return undefined;
    const raf = typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame.bind(window) : (run: FrameRequestCallback) => window.setTimeout(() => run(Date.now()), 16);
    const cancel = typeof window.cancelAnimationFrame === "function" ? window.cancelAnimationFrame.bind(window) : window.clearTimeout.bind(window);
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = raf(() => {
        frame = 0;
        measure();
      });
    };
    track.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    observer?.observe(track);
    return () => {
      track.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      if (frame) cancel(frame);
    };
  }, [measure, count]);

  const go = (direction: 1 | -1) => {
    const track = trackRef.current;
    if (!track) return;
    const moving = heading.current && Date.now() - heading.current.at < SLIDE_HEADING_MS ? heading.current.state : null;
    const from = moving ?? slide;
    if (!(direction > 0 ? from.canNext : from.canPrev)) return;
    const cards = Array.from(track.children) as HTMLElement[];
    const target = cards[pickSlideTarget(from, cards.length, direction)];
    if (!target || typeof track.scrollTo !== "function") return;
    const starts = cards.map((card) => card.offsetLeft);
    const left = Math.max(0, target.offsetLeft - (starts[0] ?? 0));
    // 다 넘어간 뒤 보일 카드 — 마지막 칸은 브라우저가 넘길 수 있는 끝에서 멈추므로 그 자리로 셈(10위로 가면 8~10위)
    const settled = pickSlideState({
      scrollLeft: Math.min(left, Math.max(0, track.scrollWidth - track.clientWidth)),
      clientWidth: track.clientWidth,
      scrollWidth: track.scrollWidth,
      starts,
      widths: cards.map((card) => card.offsetWidth)
    });
    heading.current = { state: settled, at: Date.now() };
    setAnnounce(pickSlideAnnounce(label, settled, count));
    track.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  const style = navTop > 0 ? ({ "--pk-nav-top": `${navTop}px` } as CSSProperties) : undefined;
  return (
    <div ref={sliderRef} className={`pk-slider${slide.overflow ? " is-scrollable" : ""}`} style={style}>
      <div ref={trackRef} id={trackId} className="pk-track">
        {children}
      </div>
      {slide.overflow && (
        <>
          <button type="button" className={`pk-slide-btn is-prev${slide.canPrev ? "" : " is-off"}`} aria-controls={trackId} aria-disabled={!slide.canPrev} aria-label={`${label} 앞 순위 보기`} onClick={() => go(-1)}>
            <ChevronLeft size={22} strokeWidth={2.6} aria-hidden="true" />
          </button>
          <button type="button" className={`pk-slide-btn is-next${slide.canNext ? "" : " is-off"}`} aria-controls={trackId} aria-disabled={!slide.canNext} aria-label={`${label} 다음 순위 보기`} onClick={() => go(1)}>
            <ChevronRight size={22} strokeWidth={2.6} aria-hidden="true" />
          </button>
          <div className="pk-dots" aria-hidden="true">
            {Array.from({ length: count }, (_, index) => (
              <span key={index} className={index >= slide.first && index <= slide.last ? "is-on" : undefined} />
            ))}
          </div>
          <p className="pk-sr" aria-live="polite">{announce}</p>
        </>
      )}
    </div>
  );
}

type CardProps = {
  group: PickGroupKey;
  item: PublicPickItem;
  card: CatalogCard;
  categories: Category[];
  policyById: Map<string, PublicShippingPolicy>;
  currentMonth: number;
  onOpen: () => void;
  onShipping: (info: ShippingInfo) => void;
};

function PickCard({ group, item, card, categories, policyById, currentMonth, onOpen, onShipping }: CardProps) {
  const pricesLocked = usePricesLocked();
  const summary = summarizeOptions(card, categories, currentMonth);
  const first = card.options[0];
  const categoryName = categories.find((category) => category.id === card.categoryId)?.name ?? categories.find((category) => category.id === first.categoryId)?.name ?? "";
  const policy = first.shippingPolicyId ? policyById.get(first.shippingPolicyId) : undefined;
  const shipping = shippingFeeSummary(first, policy);
  const multi = card.options.length > 1;
  const origins = [...new Set(card.options.map((option) => option.origin?.trim()).filter((origin): origin is string => Boolean(origin)))];
  const courier = first.courier?.trim() || policy?.courier?.trim() || "";
  const status = summary.status;
  const unavailable = status !== "on_sale";
  const general = summary.generalBasis.general;
  const previous = !pricesLocked && item.previousPrice && item.previousPrice > general ? item.previousPrice : null;
  const rank = String(item.rank).padStart(2, "0");
  const facts = [categoryName, origins.slice(0, 2).join(" · ")].filter(Boolean).join(" · ");
  // 배송 표시: 건강식품(국내·해외가 섞임)은 늘, 다른 묶음은 해외 배송일 때만(브랜드별에 든 해외 상품 등)
  const delivery = deliveryOf(item, card);
  const showDelivery = group === "health" || delivery === "overseas";
  return (
    <article className={`pk-card is-${status}`}>
      <button type="button" className="pk-card-media" onClick={onOpen} aria-label={`추천 ${item.rank}위 ${card.name} 옵션·배송 확인`}>
        <ProductThumb product={card.imageProduct} src={card.group?.imageUrl} className="pk-card-image" size={360} alt="" />
        <span className={`pk-rank${item.rank <= TOP_RANK_HIGHLIGHT ? " is-top" : ""}`} aria-hidden="true">{rank}</span>
        {unavailable && (
          <span className={`pk-card-status is-${status}`}>{status === "sold_out" && <Ban size={12} strokeWidth={2.6} aria-hidden="true" />}{SUPPLY_STATUS_LABELS[status]} · 주문 불가</span>
        )}
        {multi && <span className="pk-card-count"><Layers size={12} aria-hidden="true" /> 옵션 {card.options.length}</span>}
      </button>
      <div className="pk-card-body">
        {item.reasons.length > 0 && (
          <ul className="pk-reasons" aria-label="추천 이유">
            {item.reasons.map((reason) => {
              // 예전 응답의 모르는 까닭도 트로피로(화면이 멈추지 않게)
              const Icon = REASON_ICONS[reason.kind] ?? Trophy;
              return <li key={reason.kind} className={`is-${reason.kind}`}><Icon size={12} aria-hidden="true" />{reason.label}</li>;
            })}
          </ul>
        )}
        {(showDelivery || facts) && (
          <div className="pk-card-where">
            {showDelivery && <DeliveryBadge kind={delivery} />}
            {facts && <p className="pk-card-facts">{facts}</p>}
          </div>
        )}
        <h3 className="pk-card-title"><button type="button" onClick={onOpen}>{card.name}</button></h3>
        {multi && <p className="pk-card-options">{pickOptionLine(card.labels)}</p>}
        {item.note && (
          <p className="pk-card-note"><MessageSquareQuote size={14} aria-hidden="true" /><span>{item.note}</span></p>
        )}
        {pricesLocked ? (
          <PriceLockedBlock />
        ) : (
          <div className={`pk-price-box${unavailable ? " is-muted" : ""}`}>
            <dl className="pk-prices">
              <div className="is-general">
                <dt>{GENERAL_PRICE_LABEL}</dt>
                <dd>
                  {previous && <s><span className="pk-sr">내리기 전 </span>{won(previous)}원</s>}
                  <b>{won(general)}</b>원{summary.varies && <small>부터</small>}
                </dd>
              </div>
              <div className="is-student">
                <dt>{STUDENT_PRICE_LABEL}</dt>
                <dd><b>{won(summary.studentBasis.student)}</b>원{summary.varies && <small>부터</small>}</dd>
              </div>
            </dl>
            {multi && <p className="pk-price-basis">{summary.generalBasis.label} 기준 · 옵션마다 가격은 '옵션·배송 확인'에서</p>}
          </div>
        )}
        <div className="pk-card-meta">
          <button type="button" className={`pk-ship is-${shipping.kind}`} onClick={() => onShipping({ product: first, policy })} aria-label={`${card.name} 배송비 안내 보기`}>
            <Truck size={13} aria-hidden="true" /> 배송비 <b>{shipping.text}</b> <CircleHelp size={13} aria-hidden="true" />
          </button>
          {courier && <span className="pk-courier">{courier}</span>}
        </div>
        <div className="pk-card-actions">
          <button type="button" className="pk-btn is-ghost" onClick={onOpen}>옵션·배송 확인</button>
          <a className="pk-btn is-primary" href={PUBLIC_SHOP_URL} target="_blank" rel="noreferrer">도매몰에서 주문 <ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>
      </div>
    </article>
  );
}

function PickEnd({ view, stamp }: { view: PicksView; stamp: string }) {
  const currentId = view.issue?.id ?? null;
  const showPast = view.issues.some((issue) => issue.id !== currentId);
  return (
    <>
      <section className="pk-end" aria-labelledby="pk-end-title">
        <span className="pk-end-art"><Public3D name="convenience-store" size={52} /></span>
        <div className="pk-end-text">
          <h2 id="pk-end-title">더 많은 상품은 단가표에서 확인해요</h2>
          <p>두고푸드 전체 상품의 공급가·품절·배송비를 한 번에 볼 수 있어요. 주문은 두고푸드 도매몰에서 해요.</p>
        </div>
        <div className="pk-end-actions">
          <Link className="pk-btn is-ghost" to="/">전체 상품 단가표</Link>
          <a className="pk-btn is-primary" href={PUBLIC_SHOP_URL} target="_blank" rel="noreferrer">두고푸드 도매몰 <ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>
      </section>
      {showPast && (
        <nav className="pk-past" aria-label="지난 추천">
          <h2><History size={15} aria-hidden="true" /> 지난 추천</h2>
          <ul>
            {view.issues.map((issue) => (
              <li key={issue.id}>
                <Link to={pickPagePath(issue.id)} className={issue.id === currentId ? "is-current" : undefined} aria-current={issue.id === currentId ? "page" : undefined}>
                  <b>{pickRoundPeriodText(issue.id)}</b>
                  <small>{issue.title}</small>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <p className="pk-disclaimer">
        가격·품절은 {stamp ? `${stamp} ` : ""}기준이에요. 가격은 바뀔 수 있으니 주문 전 두고푸드 도매몰에서 한 번 더 확인해 주세요.
        판매 순위는 두고푸드 주문 기록(최근 7일)으로 같은 묶음(농·축·수산물 / 가공식품 / 건강식품) 안에서 셉니다.
      </p>
    </>
  );
}

// 회원 전용 안내의 묶음 칸 — 그림은 묶음 머리(SECTION_ART)와 같고, 건강식품은 배송 표시를 알려 줌
const LOCKED_GROUP_TEXT: Record<PickGroupKey, string> = {
  fresh: "산지에서 바로 보내는 신선 상품",
  processed: "꾸준히 다시 찾는 가공식품",
  health: "국내 배송 · 해외 배송을 카드마다 표시"
};

/**
 * 회원 전용 안내(2026-12-26 세 번째 요청 "TOP 10 제품은 진짜 좋은 정보 — 회원 가입한 사람들한테만 보여 주는 형태로, 가입 유도"):
 * 서버가 상품 없이 401(SELLER_LOGIN_REQUIRED)을 줬을 때 그리는 가입 안내. 상품 이름·가격·사진은 하나도 받지 않습니다.
 * 모양은 백과사전 잠금 화면과 같은 카드(seller-lock.css `.enc-lock*`) · 로그인·가입을 마치면 afterSellerAuth가 화면을 새로 열어
 * 추천 상품을 다시 받습니다. 관리자가 '셀러 회원' 화면에서 '추천 상품은 회원만'을 끄면 서버가 상품을 그대로 줘 이 화면은 나오지 않습니다.
 */
function PicksLocked() {
  const { status } = useSellerStatus();
  const pending = Boolean(status?.member && !status.member.consented);
  return (
    <section className="enc-lock pk-lock" aria-labelledby="pk-lock-title">
      <div className="enc-lock-art" aria-hidden="true">
        <span className="enc-lock-glow" />
        {(["leafy-green", "honey-pot", "pill", "red-apple"] as const).map((name, index) => (
          <Public3D key={name} name={name} size={52} className={`enc-lock-float is-${index + 1}`} low />
        ))}
        <Public3D name="trophy" size={108} className="enc-lock-main" />
        <span className="enc-lock-badge"><Public3D name="locked" size={40} /></span>
      </div>
      <span className="enc-lock-eyebrow">두고푸드 PICK · 주간 추천 TOP 10 · 회원 전용</span>
      <h1 id="pk-lock-title">
        {pending ? <>가입 마무리만 하면<br />바로 볼 수 있어요</> : <>두고푸드에서 가장 잘 팔리는<br />TOP 10은 회원만 볼 수 있어요</>}
      </h1>
      <p className="enc-lock-lead">
        매주 월요일 두고푸드 판매 기록과 지금 공급가로 골라 드리는 인기 상품 순위예요. <b>회원가입</b>하면 추천 TOP 10·공급가·키워드 분석까지 모두 열려요.
      </p>
      <ul className="enc-lock-features">
        {PICK_GROUP_KEYS.map((key) => (
          <li key={key}>
            <Public3D name={SECTION_ART[key]} size={40} />
            <span><b>{PICK_GROUPS[key].label} TOP 10</b><small>{LOCKED_GROUP_TEXT[key]}</small></span>
          </li>
        ))}
      </ul>
      {pending ? (
        <button type="button" className="enc-lock-button is-pending" onClick={() => openSellerLogin("picks")}>
          <ShieldCheck size={20} aria-hidden="true" /> <span>가입 마무리하기</span>
        </button>
      ) : (
        <SellerJoinActions reason="picks" ready={status?.signupReady ?? true} className="enc-lock-actions" />
      )}
      <p className="enc-lock-note">{pending ? "동의 한 번이면 끝나요." : status?.kakaoReady ? "카카오로 1초 만에 가입하거나 아이디로 가입할 수 있어요." : "아이디·비밀번호 · 성함 · 휴대폰 번호 · 이메일만 받아요."}</p>
      <nav className="enc-lock-links" aria-label="다른 화면 보기">
        <Link to="/">상품 단가표</Link>
        <Link to="/margin">마진계산기</Link>
        <Link to="/guide">공지사항</Link>
      </nav>
    </section>
  );
}

function PicksState({ title, text, art, onRetry }: { title: string; text: string; art: Public3DName; onRetry?: () => void }) {
  return (
    <section className="pk-state" role={onRetry ? "alert" : undefined}>
      <Public3D name={art} size={56} />
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="pk-state-actions">
        {onRetry && <button type="button" className="pk-btn is-primary" onClick={onRetry}><RefreshCw size={14} aria-hidden="true" /> 다시 불러오기</button>}
        <Link className="pk-btn is-ghost" to="/">전체 상품 단가표</Link>
      </div>
    </section>
  );
}

function PicksLoading() {
  return (
    <div className="pk-loading" role="status" aria-live="polite">
      <div className="pk-hero is-skeleton" aria-hidden="true">
        <span className="pk-skel-line is-short" />
        <span className="pk-skel-line is-wide" />
        <span className="pk-skel-line" />
      </div>
      <div className="pk-grid" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div key={index} className="pk-card is-skeleton">
            <span className="pk-skel-media" />
            <div className="pk-card-body">
              <span className="pk-skel-line is-short" />
              <span className="pk-skel-line" />
              <span className="pk-skel-line is-wide" />
            </div>
          </div>
        ))}
      </div>
      <span className="pk-sr">추천 상품을 불러오는 중이에요</span>
    </div>
  );
}
