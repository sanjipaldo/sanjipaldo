// 공개 '격주 추천 상품'(/pick, 2026-12-25 관리자 요청 "오픈 채팅 단톡방에 카톡으로 보내는 추천 — 누르면 지금 두고푸드에서 가장 잘
// 팔리는 상품을, 농·축·수산물 3개 + 가공·건강식품 3개로", 같은 날 두 번째 요청 "2주 단위로, 매주 월요일에 보내게", 2026-12-26 "TOP 10으로 —
// 카테고리는 똑같이 두 묶음" → 묶음마다 TOP 10, 1~3위 번호 강조, 머리 칸 묶음 칩을 누르면 그 묶음으로). 위 메뉴 판매 도구 ▾ 맨 위.
// 자료: 서버 /api/catalog/picks — 관리자가 게시한 회차(?set=YYYYMMDD = 시작 월요일, 관리자 미리보기 ?preview=1) → 없으면 오늘이 든 게시 회차
// (월요일 ~ 다음 주 일요일) → 그것도 없으면 최근 2주 판매로 자동 추천. 카드 안 옵션 팝업·배송비 안내·가격 잠금은 공개 단가표와 같은 부품
// (product-cards·catalog-format)을 씁니다.
// 카카오톡 링크 미리보기(제목·그림)는 빌드 때 만드는 pick.html(vite.config.ts pickSharePage)이 맡습니다.
import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Ban, ChevronDown, CircleHelp, Clock3, Eye, Flame, History, Layers, Leaf, MessageSquareQuote, RefreshCw, TrendingDown, Trophy, Truck, type LucideIcon } from "lucide-react";
import { GENERAL_PRICE_LABEL, STUDENT_PRICE_LABEL, type PublicProductGroup } from "@repo/shared/product-groups";
import {
  pickPagePath,
  pickRoundPeriodText,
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
import { PriceLockedBlock } from "@/components/seller/SellerAuth";
import { Public3D, type Public3DName } from "@/components/public-nav/Public3D";
import { PageFrame, ShippingInfoModal } from "./PublicCatalog";
import { ProductOptionsModal, buildCatalogCards, summarizeOptions, type CatalogCard } from "./product-cards";
import { ProductThumb, shippingFeeSummary } from "./catalog-format";
import type { Category, Product, PublicShippingPolicy } from "./types";
import "./monthly-picks.css";

type PicksView = PublicPicksView<Product, PublicProductGroup, Category, PublicShippingPolicy>;
type LoadState = { kind: "loading" } | { kind: "ready"; view: PicksView } | { kind: "error"; message: string };
type ShippingInfo = { product: Product; policy?: PublicShippingPolicy };

const PAGE_TITLE = "격주 추천 상품 · 두고푸드";
const SECTION_ART: Record<PickGroupKey, Public3DName> = { fresh: "leafy-green", processed: "honey-pot" };
const REASON_ICONS: Record<PickReasonKind, LucideIcon> = { two_week_rank: Trophy, week_rank: Flame, price_down: TrendingDown, in_season: Leaf };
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
  const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  target.focus({ preventScroll: true });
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
        const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: PicksView; error?: { message?: string } } | null;
        if (!active) return;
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
      <main className="content-page pick-page">
        {state.kind === "ready" ? (
          <PicksContent view={state.view} />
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
  // 회차: 월요일 ~ 다음 주 일요일(2주) · 자동 추천: 최근 2주 판매 순위
  const issueId = view.issue?.id ?? null;
  return (
    <section className="pk-hero" aria-labelledby="pk-title">
      <div className="pk-hero-main">
        <p className="pk-eyebrow"><Trophy size={14} aria-hidden="true" /> 두고푸드 PICK · {issueId ? pickRoundPeriodText(issueId) : "최근 2주 인기"}</p>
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
            <dd>{issueId ? pickRoundPeriodText(issueId, "long") : "최근 2주 판매 순위"}</dd>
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
  // PC 3칸에서 마지막 줄에 카드 하나만 남으면(10·7·4개) 1위 카드를 한 줄 전체로 넓혀 빈칸을 없앱니다(2026-12-26 TOP 10, 태블릿·휴대폰은 그대로).
  const leadRow = section.items.length % 3 === 1;
  return (
    <section id={sectionAnchorId(section.key)} className={`pk-section is-${section.key}`} aria-labelledby={headingId} tabIndex={-1}>
      <header className="pk-section-head">
        <span className="pk-section-art"><Public3D name={SECTION_ART[section.key]} size={34} /></span>
        <div>
          <h2 id={headingId}>{section.label} <span className="pk-section-count">TOP {section.items.length}</span></h2>
          <p>{section.lead}</p>
        </div>
      </header>
      <div className={`pk-grid${leadRow ? " has-lead" : ""}`}>
        {section.items.map((item) => {
          const card = cards.get(item.productId);
          return card ? (
            <PickCard key={item.productId} item={item} card={card} categories={categories} policyById={policyById} currentMonth={currentMonth} onOpen={() => onOpen(item.productId)} onShipping={onShipping} />
          ) : null;
        })}
      </div>
    </section>
  );
}

type CardProps = {
  item: PublicPickItem;
  card: CatalogCard;
  categories: Category[];
  policyById: Map<string, PublicShippingPolicy>;
  currentMonth: number;
  onOpen: () => void;
  onShipping: (info: ShippingInfo) => void;
};

function PickCard({ item, card, categories, policyById, currentMonth, onOpen, onShipping }: CardProps) {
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
        {facts && <p className="pk-card-facts">{facts}</p>}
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
        판매 순위는 두고푸드 주문 기록(최근 2주 · 최근 7일)으로 같은 묶음(농·축·수산물 / 가공·건강식품) 안에서 셉니다.
      </p>
    </>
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
