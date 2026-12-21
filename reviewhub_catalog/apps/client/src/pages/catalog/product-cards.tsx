// 공개 단가표 상품 카드 + 옵션 팝업(2026-11-21 관리자 요청).
// 두고푸드는 사이즈·등급마다 상품을 따로 등록하고(발주오라 상품코드 1:1), 관리자 "옵션 묶음"으로 묶은 상품은
// 카드 하나로 보여 줍니다. 카드를 누르면 팝업에서 전체 옵션(일반공급가·수강생 단가·상태), 상품 안내, 배송 안내,
// 상세페이지·사진 자료, 최근 7일 시세판(오늘 시세 + 같은 가격 구간 띠), 이 상품 엑셀 다운로드를 봅니다.
// 묶지 않은 상품은 옵션 1개짜리 카드입니다. 원가·매입처는 다루지 않습니다.
import { type CSSProperties, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, ArrowUpDown, ArrowUpRight, Ban, CalendarClock, CalendarRange, Calculator, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock, Download, FileImage, Info, Layers, Lock, NotebookText, Package, Plane, Receipt, RefreshCw, ShieldCheck, Ship, TrendingDown, TrendingUp, Truck, Undo2, X, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import { SUPPLY_STATUS_LABELS, supplyStatus, type SupplyStatus } from "@/lib/supply-status";
import { seasonApplies } from "@repo/shared/supply-status";
import { GENERAL_PRICE_LABEL, STUDENT_PRICE_LABEL, optionLabelsFor, type ProductOptionTrend, type ProductOptionsDetail, type PublicProductGroup } from "@repo/shared/product-groups";
import { formatMarginRate, saleMargin } from "@/lib/sale-margin";
import { openMarginCalculator } from "@/lib/margin-open";
import { representativeFee } from "@/lib/shipping-rates";
import { ProductThumb, effectiveAPrice, formatPrice, productImageSrc, salePriceLabel, seasonLabel, shippingFeeSummary, shippingInfoRows } from "./catalog-format";
import { PriceLockedBlock } from "@/components/seller/SellerAuth";
import { notePricesLocked, usePricesLocked } from "@/lib/price-lock";
import { openSellerLogin } from "@/lib/seller-session";
import type { CatalogData, Product, PublicShippingPolicy } from "./types";
import "./product-cards.css";

export type CatalogCard = {
  key: string;
  group: PublicProductGroup | null;
  name: string;
  categoryId: string;
  // 옵션(=상품) 목록과 옵션 이름. 묶지 않은 상품은 자기 자신 하나입니다.
  options: Product[];
  labels: string[];
  // 목록에서 이 카드를 만든 상품(신규 배지 등)
  lead: Product;
  // 카드 이미지로 쓸 상품(묶음 대표 이미지가 없을 때)
  imageProduct: Product;
};

// 보여 줄 상품(필터·검색 결과, 진열 순서) → 카드. 묶음은 그 묶음 상품이 목록에 처음 나온 자리에 한 번만 놓고,
// 옵션은 전체 상품(allProducts)에서 묶음 순서대로 모읍니다.
export function buildCatalogCards(visible: Product[], allProducts: Product[], groups?: PublicProductGroup[]): CatalogCard[] {
  const byId = new Map(allProducts.map((product) => [product.id, product]));
  for (const product of visible) if (!byId.has(product.id)) byId.set(product.id, product);
  const groupOf = new Map<string, PublicProductGroup>();
  for (const group of groups ?? []) {
    for (const productId of group.productIds) if (!groupOf.has(productId)) groupOf.set(productId, group);
  }
  const cards: CatalogCard[] = [];
  const seen = new Set<string>();
  for (const product of visible) {
    const group = groupOf.get(product.id) ?? null;
    const key = group ? `group:${group.id}` : product.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const options = group ? group.productIds.map((id) => byId.get(id)).filter((item): item is Product => Boolean(item)) : [product];
    if (options.length === 0) options.push(product);
    const labels = optionLabelsFor(options.map((option) => option.name), options.map((option) => group?.optionLabels?.[option.id]));
    cards.push({
      key,
      group,
      name: group?.name ?? product.name,
      categoryId: group?.categoryId || product.categoryId,
      options,
      labels,
      lead: product,
      imageProduct: options.find((option) => productImageSrc(option)) ?? product
    });
  }
  return cards;
}

export function catalogOptionCount(cards: CatalogCard[]) {
  return cards.reduce((total, card) => total + card.options.length, 0);
}

type OptionSummary = { index: number; product: Product; label: string; status: SupplyStatus; general: number; student: number };

function summarizeOptions(card: CatalogCard, categories: CatalogData["categories"], currentMonth: number) {
  const categoryName = (product: Product) => categories.find((category) => category.id === product.categoryId)?.name;
  const options: OptionSummary[] = card.options.map((product, index) => ({
    index,
    product,
    label: card.labels[index],
    status: supplyStatus(product, seasonApplies(product, categoryName(product)), currentMonth),
    general: product.generalPrice,
    student: effectiveAPrice(product.aPrice, product.generalPrice)
  }));
  const status: SupplyStatus = options.some((option) => option.status === "on_sale") ? "on_sale" : options.some((option) => option.status === "season_ended") ? "season_ended" : "sold_out";
  // "N원 부터": 판매중 옵션이 있으면 그중 가장 낮은 값, 없으면 전체에서 가장 낮은 값
  const pool = options.filter((option) => option.status === "on_sale");
  const candidates = pool.length > 0 ? pool : options;
  const generalBasis = candidates.reduce((lowest, option) => option.general < lowest.general ? option : lowest, candidates[0]);
  const studentBasis = candidates.reduce((lowest, option) => option.student < lowest.student ? option : lowest, candidates[0]);
  const varies = new Set(options.map((option) => option.general)).size > 1 || new Set(options.map((option) => option.student)).size > 1;
  return { options, status, generalBasis, studentBasis, varies };
}

type GridProps = {
  cards: CatalogCard[];
  categories: CatalogData["categories"];
  policyById: Map<string, PublicShippingPolicy>;
  currentMonth: number;
  onShipping: (info: { product: Product; policy?: PublicShippingPolicy }) => void;
  renderBadge?: (product: Product) => ReactNode;
};

// 상품 카드 목록(PC 4칸 → 태블릿 2~3칸 → 모바일 1칸). 단가표·신규상품·백과사전이 같이 씁니다.
export function CatalogProductGrid({ cards, categories, policyById, currentMonth, onShipping, renderBadge }: GridProps) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openCard = cards.find((card) => card.key === openKey) ?? null;
  // 닫기 함수는 매번 새로 만들지 않습니다(단가표는 시계 때문에 1초마다 다시 그려짐).
  const closeOptions = useCallback(() => setOpenKey(null), []);
  useEffect(() => {
    if (openKey && !cards.some((card) => card.key === openKey)) setOpenKey(null);
  }, [cards, openKey]);
  return (
    <>
      <div className="product-card-grid">
        {cards.map((card) => (
          <ProductCard key={card.key} card={card} categories={categories} policyById={policyById} currentMonth={currentMonth} onOpen={() => setOpenKey(card.key)} onShipping={onShipping} renderBadge={renderBadge} />
        ))}
      </div>
      {openCard && (
        <ProductOptionsModal card={openCard} categories={categories} policyById={policyById} currentMonth={currentMonth} onShipping={onShipping} onClose={closeOptions} />
      )}
    </>
  );
}

function ProductCard({ card, categories, policyById, currentMonth, onOpen, onShipping, renderBadge }: Omit<GridProps, "cards"> & { card: CatalogCard; onOpen: () => void }) {
  const summary = summarizeOptions(card, categories, currentMonth);
  const first = card.options[0];
  const categoryName = categories.find((category) => category.id === card.categoryId)?.name ?? categories.find((category) => category.id === first.categoryId)?.name;
  const policy = first.shippingPolicyId ? policyById.get(first.shippingPolicyId) : undefined;
  const shipping = shippingFeeSummary(first, policy);
  const multi = card.options.length > 1;
  const basis = summary.studentBasis.product;
  const allAutonomous = card.options.every((option) => option.salePriceMode !== "fixed");
  const margin = !multi && first.salePriceMode === "fixed" ? saleMargin(summary.studentBasis.student, first.salePrice) : null;
  const saleText = allAutonomous ? "자율" : multi ? "옵션별 지정" : salePriceLabel(first.salePriceMode, first.salePrice).main;
  const origins = [...new Set(card.options.map((option) => option.origin?.trim()).filter(Boolean))];
  const unavailable = summary.status !== "on_sale";
  // 가격 잠금(2026-12-19): 로그인 전이면 가격·판매가·마진·계산 대신 '로그인하고 가격 보기'
  const pricesLocked = usePricesLocked();
  return (
    <article className={`product-card is-${summary.status}${pricesLocked ? " is-price-locked" : ""}`}>
      <button type="button" className="product-card-media" onClick={onOpen} aria-label={`${card.name} 옵션·가격 보기`}>
        <ProductThumb product={card.imageProduct} src={card.group?.imageUrl} className="product-card-image" size={360} alt="" />
        <span className={`product-card-status is-${summary.status}`}>{summary.status === "sold_out" && <Ban size={12} strokeWidth={2.6} aria-hidden="true" />}{SUPPLY_STATUS_LABELS[summary.status]}{summary.status !== "on_sale" && <em> · 주문 불가</em>}</span>
        {multi && <span className="product-card-count"><Layers size={12} aria-hidden="true" /> 옵션 {card.options.length}</span>}
      </button>
      <div className="product-card-body">
        <div className="product-card-tags">
          {renderBadge?.(card.lead)}
          <span className={`delivery-badge ${first.shippingType}`}>{first.shippingType === "domestic" ? "국내배송" : "해외배송"}</span>
          {categoryName && <span className="product-card-category">{categoryName}</span>}
        </div>
        <h3 className="product-card-title"><button type="button" onClick={onOpen}>{card.name}</button></h3>
        {origins.length > 0 && <p className="product-card-origin">{origins.join(" · ")}</p>}
        <div className="product-card-meta">
          <button type="button" className={`shipping-fee-button ${shipping.kind}`} onClick={() => onShipping({ product: first, policy })} aria-label={`${card.name} 배송비 안내 보기`}><span className="shipping-fee-text">배송비 <b>{shipping.text}</b></span><CircleHelp size={14} aria-hidden="true" /></button>
          <span className="season-badge"><CalendarRange size={12} aria-hidden="true" /> {seasonLabel(first, categoryName)}</span>
        </div>
        {pricesLocked ? <PriceLockedBlock /> : <>
        <dl className={`product-card-prices${unavailable ? " is-muted" : ""}`}>
          <div className="is-general">
            <dt>{GENERAL_PRICE_LABEL}</dt>
            <dd><b>{summary.generalBasis.general.toLocaleString("ko-KR")}</b>원{summary.varies && <small>부터</small>}</dd>
            {multi && <p>{summary.generalBasis.label} 기준</p>}
          </div>
          <div className="is-student">
            <dt>{STUDENT_PRICE_LABEL}</dt>
            <dd><b>{summary.studentBasis.student.toLocaleString("ko-KR")}</b>원{summary.varies && <small>부터</small>}</dd>
            {multi && <p>{summary.studentBasis.label} 기준</p>}
          </div>
        </dl>
        <div className="product-card-sale">
          <span>판매가 <b className={allAutonomous ? "is-autonomous" : ""}>{saleText}</b></span>
          {margin && <span className={`product-card-margin${margin.rate < 0 ? " is-negative" : ""}`}>마진 <b>{formatMarginRate(margin.rate)}</b></span>}
          <button
            type="button"
            className="margin-calc-button"
            onClick={() => openMarginCalculator({ productId: basis.id, name: multi ? `${card.name} · ${summary.studentBasis.label}` : card.name, aPrice: summary.studentBasis.student, generalPrice: basis.generalPrice, salePrice: basis.salePriceMode === "fixed" ? basis.salePrice : null, shippingOut: policy ? representativeFee(policy) : null })}
            aria-label={`${card.name} 마진계산기로 계산하기`}
          >
            <Calculator size={13} aria-hidden="true" /> 계산
          </button>
        </div>
        </>}
        <button type="button" className="product-card-open" onClick={onOpen}>
          <span>{multi ? `전체 옵션 ${card.options.length}개 · 상품 안내` : "가격 흐름 · 상품 안내 보기"}</span><ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      {card.group?.materialsUrl && (
        <a className="product-card-foot" href={card.group.materialsUrl} target="_blank" rel="noopener noreferrer">상세페이지 · 사진 자료 <ArrowUpRight size={15} aria-hidden="true" /></a>
      )}
    </article>
  );
}

// ── 옵션 팝업 ────────────────────────────────────────────────────────

function seoulDay(value: string) {
  const normalized = value.length === 10 ? `${value}T00:00:00+09:00` : value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const time = new Date(normalized).getTime();
  return Number.isNaN(time) ? "" : new Date(time + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function downloadName(header: string | null, fallback: string) {
  const match = header?.match(/filename\*=UTF-8''([^;]+)/i);
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

type ModalProps = {
  card: CatalogCard;
  categories: CatalogData["categories"];
  policyById: Map<string, PublicShippingPolicy>;
  currentMonth: number;
  onShipping: (info: { product: Product; policy?: PublicShippingPolicy }) => void;
  onClose: () => void;
};

export function ProductOptionsModal({ card, categories, policyById, currentMonth, onShipping, onClose }: ModalProps) {
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const summary = useMemo(() => summarizeOptions(card, categories, currentMonth), [card, categories, currentMonth]);
  const [selectedId, setSelectedId] = useState(() => summary.generalBasis.product.id);
  const [detail, setDetail] = useState<ProductOptionsDetail | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const first = card.options[0];
  const categoryName = categories.find((category) => category.id === card.categoryId)?.name;
  const policy = first.shippingPolicyId ? policyById.get(first.shippingPolicyId) : undefined;

  useEffect(() => {
    let active = true;
    setLoadState("loading");
    void apiFetch(`/catalog/options/${encodeURIComponent(card.lead.id)}`, { silent: true })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: ProductOptionsDetail & { pricesLocked?: boolean } } | null;
        if (!active) return;
        if (response.ok && payload?.ok && payload.data) {
          if (payload.data.pricesLocked) notePricesLocked(true);
          setDetail(payload.data);
          setLoadState("ready");
        } else {
          setLoadState("failed");
        }
      })
      .catch(() => { if (active) setLoadState("failed"); });
    return () => { active = false; };
  }, [card.lead.id, reloadKey]);

  // 열려 있는 동안 뒤 화면이 스크롤되지 않게 하고, 닫으면 원래대로 돌립니다. Esc는 맨 위 팝업일 때만 닫습니다.
  // 처음 열 때 한 번만 팝업으로 포커스를 옮깁니다(2026-11-22 수정: 예전에는 닫기 함수가 바뀔 때마다 = 단가표가 1초마다
  // 다시 그려질 때마다 포커스를 옮겨, 휴대폰에서 "확인할 옵션" 목록을 열면 1초 안에 닫혔음). 닫기 함수는 ref로 듭니다.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sectionRef.current?.focus({ preventScroll: true });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const dialogs = Array.from(document.querySelectorAll('[aria-modal="true"]'));
      if (dialogs[dialogs.length - 1] === sectionRef.current || dialogs.length === 0) onCloseRef.current();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const pricesLocked = usePricesLocked();
  const download = async () => {
    if (pricesLocked) {
      openSellerLogin("price");
      return;
    }
    setDownloading(true);
    try {
      const response = await apiFetch(`/catalog/options/${encodeURIComponent(card.lead.id)}/export`, { silent: true });
      if (!response.ok) throw new Error("상품 엑셀을 만들지 못했습니다.");
      const blob = await response.blob();
      const filename = downloadName(response.headers.get("Content-Disposition"), `두고푸드_${card.name}_공급가.xlsx`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("상품 엑셀을 내려받았습니다.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "상품 엑셀을 내려받지 못했습니다.");
    } finally {
      setDownloading(false);
    }
  };

  const group = detail?.group ?? null;
  const description = group?.description?.trim()
    || [first.notes?.trim(), first.packaging?.trim() ? `포장: ${first.packaging.trim()}` : ""].filter(Boolean).join("\n");
  const shippingNote = group?.shippingNote?.trim() ?? "";
  const shippingTiles = shippingTilesOf(shippingInfoRows(first, policy), first.releaseInfo);
  const materialsUrl = group?.materialsUrl ?? card.group?.materialsUrl ?? null;
  const selected = summary.options.find((option) => option.product.id === selectedId) ?? summary.options[0];
  const trend = detail?.trends[selected.product.id];
  const days = detail?.days ?? [];
  const anyFixedSale = card.options.some((option) => option.salePriceMode === "fixed");

  return createPortal(
    <div className="public-modal-backdrop product-options-backdrop" role="presentation" onMouseDown={onClose}>
      <section ref={sectionRef} tabIndex={-1} className="product-options-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onMouseDown={(event) => event.stopPropagation()}>
        <header className="product-options-head">
          <ProductThumb product={card.imageProduct} src={card.group?.imageUrl} className="product-options-thumb" size={56} alt="" />
          <div className="product-options-title">
            <span>{[first.shippingType === "domestic" ? "국내배송" : "해외배송", categoryName].filter(Boolean).join(" · ")}</span>
            <h2 id={titleId}>{card.name}</h2>
          </div>
          <button type="button" className="product-options-close" onClick={onClose} aria-label="옵션 팝업 닫기">닫기 <X size={16} aria-hidden="true" /></button>
        </header>
        <div className="product-options-body">
          <section className="product-options-section" aria-labelledby={`${titleId}-options`}>
            <div className="product-options-section-head">
              <h3 id={`${titleId}-options`}>전체 옵션 <small>전체 {card.options.length}개</small></h3>
              <button type="button" className="product-options-excel" onClick={() => void download()} disabled={downloading}>
                {pricesLocked ? <Lock size={15} aria-hidden="true" /> : <Download size={15} aria-hidden="true" />} {pricesLocked ? "로그인하고 엑셀 받기" : downloading ? "만드는 중…" : "이 상품 엑셀 다운로드"}
              </button>
            </div>
            <div className="product-options-table-wrap">
              <table className="product-options-table">
                <thead><tr><th scope="col">옵션</th><th scope="col">{GENERAL_PRICE_LABEL}</th><th scope="col">{STUDENT_PRICE_LABEL}</th><th scope="col">상태</th></tr></thead>
                <tbody>
                  {summary.options.map((option) => {
                    const fixedMargin = option.product.salePriceMode === "fixed" ? saleMargin(option.student, option.product.salePrice) : null;
                    const isSelected = option.product.id === selected.product.id;
                    return (
                      <tr key={option.product.id} className={`${isSelected ? "is-selected " : ""}is-${option.status}`} onClick={() => setSelectedId(option.product.id)}>
                        <th scope="row">
                          <button type="button" className="product-option-name" aria-pressed={isSelected} onClick={(event) => { event.stopPropagation(); setSelectedId(option.product.id); }}>{option.label}</button>
                          {option.product.salePriceMode === "fixed" && !pricesLocked && (
                            <span className="product-option-sale">
                              <span className="product-option-sale-price"><em>지정 판매가</em><b>{salePriceLabel("fixed", option.product.salePrice).main}</b></span>
                              {fixedMargin && <span className={`product-option-sale-margin${fixedMargin.rate < 0 ? " is-negative" : ""}`}><em>마진</em><b>{formatMarginRate(fixedMargin.rate)}</b></span>}
                            </span>
                          )}
                        </th>
                        <td className="is-general">{pricesLocked ? <span className="price-locked-cell">로그인 후</span> : formatPrice(option.general)}</td>
                        <td className="is-student">{pricesLocked ? <span className="price-locked-cell">로그인 후</span> : formatPrice(option.student)}</td>
                        <td><span className={`product-option-status is-${option.status}`}>{SUPPLY_STATUS_LABELS[option.status]}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {pricesLocked && <PriceLockedBlock variant="panel" />}
            <p className="product-options-hint">{anyFixedSale ? "지정 판매가가 있는 옵션은 옵션 이름 아래에 적었어요." : "판매가는 판매자가 자율로 정합니다."} 옵션을 누르면 아래 가격 흐름이 그 옵션으로 바뀝니다.</p>
          </section>

          {/* 아래쪽(상품 안내·배송 안내·자료·가격 흐름)은 두고푸드 카드 모양(2026-12-21 관리자 요청 — 참고했던 사이트와 다르게) */}
          <div className="pox">
            <div className="pox-info">
              <section className="pox-card pox-note" aria-labelledby={`${titleId}-note`}>
                <header className="pox-head">
                  <span className="pox-icon" aria-hidden="true"><NotebookText size={17} /></span>
                  <div className="pox-head-title"><h3 id={`${titleId}-note`}>상품 안내 및 참고사항</h3></div>
                </header>
                {loadState === "loading" && !description
                  ? <p className="pox-muted">불러오는 중…</p>
                  : description ? <p className="pox-note-text">{description}</p> : <p className="pox-muted">등록된 상품 안내가 없습니다.</p>}
              </section>

              <section className="pox-card pox-ship" aria-labelledby={`${titleId}-ship`}>
                <header className="pox-head">
                  <span className="pox-icon" aria-hidden="true"><Truck size={17} /></span>
                  <div className="pox-head-title"><h3 id={`${titleId}-ship`}>배송 안내</h3></div>
                  <button type="button" className="pox-head-link" onClick={() => onShipping({ product: first, policy })}>배송비 자세히 <ChevronRight size={14} aria-hidden="true" /></button>
                </header>
                {shippingNote && <p className="pox-ship-note"><Info size={15} aria-hidden="true" /><span>{shippingNote}</span></p>}
                <dl className="pox-ship-grid">
                  {shippingTiles.map(({ label, value, Icon, tone }) => (
                    <div key={label} className={`pox-ship-tile${tone ? ` is-${tone}` : ""}`}>
                      <dt><Icon size={14} aria-hidden="true" />{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </div>

            {materialsUrl && (
              <a className="pox-materials" href={materialsUrl} target="_blank" rel="noopener noreferrer">
                <span className="pox-icon" aria-hidden="true"><FileImage size={17} /></span>
                <span className="pox-materials-text"><b>상세페이지·사진 자료 열기</b><small>상품 사진과 상세페이지를 새 창에서 봐요</small></span>
                <ArrowUpRight className="pox-materials-arrow" size={18} aria-hidden="true" />
              </a>
            )}

            <section className="pox-card pox-trend" aria-labelledby={`${titleId}-trend`}>
              <header className="pox-head">
                <span className="pox-icon" aria-hidden="true"><CalendarRange size={17} /></span>
                <div className="pox-head-title">
                  <h3 id={`${titleId}-trend`}>최근 7일 시세판</h3>
                  {days.length > 0 && <small>{rangeText(days[0], days[days.length - 1])}<span className="pox-trend-basis"> · 하루 마감 가격</span></small>}
                </div>
              </header>
              {card.options.length > 1 && (
                <OptionStepper
                  options={summary.options.map((option) => ({ id: option.product.id, label: option.label }))}
                  selectedId={selected.product.id}
                  onSelect={setSelectedId}
                />
              )}
              {pricesLocked ? (
                <PriceLockedBlock variant="panel" label="가격 흐름은 로그인 후 보여요" />
              ) : loadState === "failed" ? (
                <div className="pox-error" role="status">
                  <span>가격 흐름을 불러오지 못했어요.</span>
                  <button type="button" onClick={() => setReloadKey((value) => value + 1)}><RefreshCw size={14} aria-hidden="true" /> 다시 불러오기</button>
                </div>
              ) : !trend ? (
                <p className="pox-muted">가격 흐름을 불러오는 중…</p>
              ) : (
                <>
                  <TodayPrice trend={trend} today={detail?.today || days[days.length - 1] || ""} />
                  <PriceRunBoard days={days} trend={trend} />
                  <p className="pox-footnote">칸마다 그날 마감 때 적용된 공급가예요. 같은 가격이 이어진 날은 한 칸으로 묶었어요.</p>
                </>
              )}
            </section>
          </div>
        </div>
      </section>
    </div>,
    document.body
  );
}

// ── 옵션 팝업 아래쪽 도우미(2026-12-21 두고푸드 카드 모양) ──

type ShippingTile = { label: string; value: string; Icon: LucideIcon; tone?: "lead" | "wide" };

// 배송 안내 칸 = shippingInfoRows의 [이름, 값](배송비 유형은 배송비 칸 이름에 이미 들어 있어 뺌) + 출고 안내.
// 배송비 칸은 맨 앞 넓은 칸, 여러 줄(금액별 구간)·긴 글(출고 안내)도 넓은 칸입니다.
function shippingTilesOf(rows: Array<[string, string]>, releaseInfo: string | null | undefined): ShippingTile[] {
  const tiles: ShippingTile[] = rows
    .filter(([label]) => label !== "배송비 유형")
    .map(([label, value]) => ({ label, value, Icon: shippingIconOf(label), tone: label.endsWith("배송비") && !label.includes("추가") && !label.includes("반품") && !label.includes("교환") ? "lead" : value.includes("\n") || value.length > 24 ? "wide" : undefined }));
  const release = releaseInfo?.trim();
  if (release) tiles.push({ label: "출고 안내", value: release, Icon: Clock, tone: "wide" });
  return tiles;
}

function shippingIconOf(label: string): LucideIcon {
  if (label.startsWith("제주")) return Plane;
  if (label.startsWith("도서산간")) return Ship;
  if (label.startsWith("반품")) return Undo2;
  if (label.startsWith("교환")) return ArrowLeftRight;
  if (label === "택배사") return Package;
  if (label.endsWith("배송비")) return Receipt;
  return Info;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

// "2026-12-15" → "화"
function weekdayOf(day: string) {
  return day ? WEEKDAYS[new Date(`${day}T12:00:00+09:00`).getUTCDay()] ?? "" : "";
}

// "2026-12-15" → "12.15(화)"
function weekdayDay(day: string) {
  if (!day) return "";
  const weekday = weekdayOf(day);
  return `${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}${weekday ? `(${weekday})` : ""}`;
}

// "2026-12-15" → "12월 15일"
function longDay(day: string) {
  return day ? `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일` : "";
}

type PriceKey = "general" | "student";
type PriceMove = { key: PriceKey; label: string; diff: number; rate: number | null };

// 마지막 변경 직전 가격 → 지금 가격: 바뀐 가격만(일반공급가 먼저)
export function priceMoves(previous: Record<PriceKey, number>, current: Record<PriceKey, number>): PriceMove[] {
  const moves: PriceMove[] = [];
  for (const [key, label] of [["general", GENERAL_PRICE_LABEL], ["student", STUDENT_PRICE_LABEL]] as const) {
    const diff = current[key] - previous[key];
    if (!diff) continue;
    moves.push({ key, label, diff, rate: previous[key] > 0 ? (diff / previous[key]) * 100 : null });
  }
  return moves;
}

// 6.25 → "+6.3%", -3.2 → "−3.2%"
export function rateText(rate: number) {
  return `${rate > 0 ? "+" : "−"}${Math.abs(rate).toFixed(1)}%`;
}

// ── 최근 7일 시세판(2026-12-21 두 번째 요청 "가격 흐름이 참고했던 사이트와 너무 비슷하니 두고푸드식으로") ──
// 축 있는 선 그래프·범례·날짜별 표 대신 ① 옵션 넘기기(‹ 옵션 이름 1/3 ›) ② 오늘 시세(진한 숲초록 칸: 지금 가격·마지막 변경 폭·
// 이전 가격·며칠째 같은 가격·7일 상태 칩) ③ 가격 구간 띠(하루 마감 가격이 같은 날을 한 칸으로 묶어 계산 — 넓은 화면은 요일 칸에
// 맞춘 띠이고 비싼 구간이 조금 위로 올라간 계단, 좁은 화면은 위에서 아래로 구간 목록)로 보여 줍니다.

export type PriceRun = { start: number; end: number; general: number; student: number };

// 하루 마감 가격(일반공급가·수강생 단가)이 같은 날을 이어 한 구간으로 묶습니다(둘 중 하나라도 바뀌면 새 구간).
export function priceRuns(general: number[], student: number[]): PriceRun[] {
  const runs: PriceRun[] = [];
  general.forEach((value, index) => {
    const studentValue = student[index] ?? value;
    const last = runs[runs.length - 1];
    if (last && last.general === value && last.student === studentValue) last.end = index;
    else runs.push({ start: index, end: index, general: value, student: studentValue });
  });
  return runs;
}

export type TrendTone = "steady" | "up" | "down" | "mixed";

// 7일 상태: 바뀐 적 없음 = 가격 안정 · 첫 구간보다 지금이 비싸면 올랐어요(일반공급가가 같으면 수강생 단가로) · 다시 같아졌으면 오르내렸어요
export function trendStatus(runs: PriceRun[]): { tone: TrendTone; label: string; changes: number } {
  const changes = Math.max(0, runs.length - 1);
  if (changes === 0) return { tone: "steady", label: "가격 안정", changes };
  const first = runs[0];
  const last = runs[runs.length - 1];
  const net = last.general - first.general || last.student - first.student;
  if (net > 0) return { tone: "up", label: "일주일 새 올랐어요", changes };
  if (net < 0) return { tone: "down", label: "일주일 새 내렸어요", changes };
  return { tone: "mixed", label: "일주일 새 오르내렸어요", changes };
}

const STATUS_ICONS: Record<TrendTone, LucideIcon> = { steady: ShieldCheck, up: TrendingUp, down: TrendingDown, mixed: ArrowUpDown };
const DAY_MS = 24 * 60 * 60 * 1000;

// 두 한국 날짜("YYYY-MM-DD") 사이 날 수
function dayDiff(from: string, to: string) {
  const start = Date.parse(`${from}T12:00:00+09:00`);
  const end = Date.parse(`${to}T12:00:00+09:00`);
  return Number.isFinite(start) && Number.isFinite(end) ? Math.round((end - start) / DAY_MS) : 0;
}

// "2026-12-15" → "12.15"
function dotDay(day: string) {
  return day ? `${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}` : "";
}

// 머리 기간: "12월 15일(화) ~ 21일(월)" · 달이 바뀌면 "11월 28일(토) ~ 12월 4일(금)"
function rangeText(first: string, last: string) {
  if (!first || !last) return "";
  const end = first.slice(0, 7) === last.slice(0, 7) ? `${Number(last.slice(8, 10))}일` : longDay(last);
  return `${longDay(first)}(${weekdayOf(first)}) ~ ${end}(${weekdayOf(last)})`;
}

// 옵션 넘기기: ‹ · 옵션 이름(누르면 목록) · 몇 번째 · › — 위 옵션 표에서 줄을 눌러도 같은 옵션으로 바뀝니다.
// 끝에서도 단추가 포커스를 잃지 않게 disabled 대신 aria-disabled를 씁니다.
function OptionStepper({ options, selectedId, onSelect }: { options: Array<{ id: string; label: string }>; selectedId: string; onSelect: (id: string) => void }) {
  const index = Math.max(0, options.findIndex((option) => option.id === selectedId));
  const go = (next: number) => {
    const option = options[next];
    if (option) onSelect(option.id);
  };
  return (
    <div className="pox-picker">
      <button type="button" className="pox-picker-step" aria-label="이전 옵션" aria-disabled={index === 0} onClick={() => go(index - 1)}><ChevronLeft size={18} aria-hidden="true" /></button>
      <span className="pox-picker-field">
        <select aria-label="확인할 옵션" value={selectedId} onChange={(event) => onSelect(event.target.value)}>
          {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
        <span className="pox-picker-count" aria-hidden="true">{index + 1}/{options.length}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </span>
      <button type="button" className="pox-picker-step" aria-label="다음 옵션" aria-disabled={index >= options.length - 1} onClick={() => go(index + 1)}><ChevronRight size={18} aria-hidden="true" /></button>
    </div>
  );
}

// 오늘 시세(두고푸드 숲초록 칸 + 연두 숫자): 지금 일반공급가(크게)·수강생 단가 · 마지막 변경 폭(▲/▼ + 글자, 색만으로 알리지 않음)·
// 이전 가격 · 며칠째 같은 가격 · 7일 상태 칩(아이콘 + 글자)
function TodayPrice({ trend, today }: { trend: ProductOptionTrend; today: string }) {
  const { current, previous } = trend;
  const moves = previous ? priceMoves(previous, current) : [];
  const changedDay = previous ? seoulDay(previous.changedAt) : "";
  const since = current.since || changedDay;
  const held = since && today ? Math.max(1, dayDiff(since, today) + 1) : 0;
  const status = trendStatus(priceRuns(trend.general, trend.student));
  const StatusIcon = STATUS_ICONS[status.tone];
  const note = changedDay
    ? changedDay === today ? "오늘 가격이 바뀌었어요" : `${longDay(changedDay)} 가격 변경 · 오늘까지 ${held}일째 이 가격`
    : since && since !== today ? `${longDay(since)}부터 같은 가격 · ${held}일째` : "오늘부터 이 가격이에요";
  const prices = [
    { key: "general" as const, label: GENERAL_PRICE_LABEL, now: current.general, was: previous?.general },
    { key: "student" as const, label: STUDENT_PRICE_LABEL, now: current.student, was: previous?.student }
  ];
  return (
    <div className="pox-today">
      <div className="pox-today-top">
        <span className="pox-today-tag"><i aria-hidden="true" />오늘 시세</span>
        <span className={`pox-status is-${status.tone}`}><StatusIcon size={14} aria-hidden="true" />{status.label}</span>
      </div>
      <div className="pox-today-prices">
        {prices.map((price) => {
          const move = moves.find((item) => item.key === price.key);
          return (
            <div key={price.key} className={`pox-today-price is-${price.key}`}>
              <span className="pox-today-label">{price.label}</span>
              <strong>{formatPrice(price.now)}</strong>
              {move ? (
                <span className="pox-today-move">
                  <span className={`pox-delta is-${move.diff > 0 ? "up" : "down"}`}>
                    <span aria-hidden="true">{move.diff > 0 ? "▲" : "▼"}</span>
                    {formatPrice(Math.abs(move.diff))}
                    <span className="pox-sr"> {move.diff > 0 ? "올랐어요" : "내렸어요"}</span>
                  </span>
                  {move.rate !== null && <span className="pox-today-rate">{rateText(move.rate)}</span>}
                  {price.was !== undefined && <span className="pox-today-was">이전 {formatPrice(price.was)}</span>}
                </span>
              ) : moves.length > 0 ? (
                <span className="pox-today-move"><span className="pox-today-was">변동 없음</span></span>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="pox-today-note"><CalendarClock size={14} aria-hidden="true" />{note}</p>
    </div>
  );
}

const RUN_GAP = 6;
const RUN_MIN_COLUMN = 92; // 하루 칸이 이보다 좁으면(휴대폰·작은 태블릿) 위에서 아래로 구간 목록
const RUN_STEP = 14; // 계단 높이(가장 싼 구간이 이만큼 아래)

// 칸 너비 — 그리기 전에 재서(useLayoutEffect) 목록 ↔ 띠가 한 번 바뀌어 보이는 깜빡임이 없게 합니다.
function useBoxWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(Math.round(element.getBoundingClientRect().width));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// 구간 날짜: "12.18(금)" · "12.15(화) ~ 12.17(목)" · 마지막 날은 "오늘"
function runWhen(days: string[], run: PriceRun) {
  const last = days.length - 1;
  const label = (index: number) => (index === last ? "오늘" : weekdayDay(days[index]));
  return run.start === run.end ? label(run.start) : `${label(run.start)} ~ ${label(run.end)}`;
}

// 가격 구간 띠: 같은 가격이 이어진 날 = 한 칸. 바뀐 칸 위에 ▲/▼ 바뀐 폭, 지금 구간은 연두.
// 넓은 화면(하루 칸 92px 이상)은 요일 머리 아래 날 수만큼 넓은 칸 + 계단, 좁은 화면은 구간 목록(날짜 글자를 칸 안에).
function PriceRunBoard({ days, trend }: { days: string[]; trend: ProductOptionTrend }) {
  const [ref, width] = useBoxWidth<HTMLDivElement>();
  const runs = priceRuns(trend.general, trend.student);
  const count = days.length;
  const last = count - 1;
  const board = count > 1 && (width - (count - 1) * RUN_GAP) / count >= RUN_MIN_COLUMN;
  const key: PriceKey = runs.some((run) => run.general !== runs[0].general) ? "general" : "student";
  const low = Math.min(...runs.map((run) => run[key]));
  const high = Math.max(...runs.map((run) => run[key]));
  const drop = (run: PriceRun) => (high > low ? Math.round(((high - run[key]) / (high - low)) * RUN_STEP) : 0);
  return (
    <div ref={ref} className={`pox-runs ${board ? "is-board" : "is-list"}`}>
      {board && (
        <div className="pox-runs-days" aria-hidden="true">
          {days.map((day, index) => (
            <span key={day} className={index === last ? "is-today" : undefined}>
              <b>{index === last ? "오늘" : weekdayOf(day)}</b>
              <small>{dotDay(day)}</small>
            </span>
          ))}
        </div>
      )}
      <ol className="pox-runs-list" aria-label="최근 7일 가격 구간">
        {runs.map((run, index) => {
          const before = runs[index - 1];
          const span = run.end - run.start + 1;
          const isNow = index === runs.length - 1;
          const generalDiff = before ? run.general - before.general : 0;
          const studentDiff = before ? run.student - before.student : 0;
          const diff = generalDiff || studentDiff;
          const direction = diff > 0 ? "up" : diff < 0 ? "down" : "";
          const spoken = [
            generalDiff ? `${GENERAL_PRICE_LABEL} ${formatPrice(Math.abs(generalDiff))} ${generalDiff > 0 ? "올랐어요" : "내렸어요"}` : "",
            studentDiff ? `${STUDENT_PRICE_LABEL} ${formatPrice(Math.abs(studentDiff))} ${studentDiff > 0 ? "올랐어요" : "내렸어요"}` : ""
          ].filter(Boolean).join(", ");
          const style = board ? ({ gridColumn: `${run.start + 1} / span ${span}`, "--pox-drop": `${drop(run)}px` } as CSSProperties) : undefined;
          return (
            <li key={run.start} className={`pox-run${isNow ? " is-now" : ""}${direction ? ` is-${direction}` : ""}${span >= 3 ? " is-wide" : ""}`} style={style}>
              <span className="pox-run-when">{runWhen(days, run)}</span>
              {direction && (
                <span className={`pox-run-badge is-${direction}`}>
                  <span aria-hidden="true">{direction === "up" ? "▲" : "▼"} {generalDiff ? "" : "수강생 "}{formatPrice(Math.abs(diff))}</span>
                  <span className="pox-sr">{longDay(days[run.start])} {spoken}</span>
                </span>
              )}
              <span className="pox-run-price">
                <strong>{formatPrice(run.general)}</strong>
                <span className="pox-run-student"><em>수강생</em> <b>{formatPrice(run.student)}</b></span>
              </span>
              <span className="pox-run-meta">{isNow ? (span === count ? `${count}일 내내 같은 가격` : "지금 가격") : `${span}일`}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
