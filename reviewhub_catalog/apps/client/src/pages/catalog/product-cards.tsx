// 공개 단가표 상품 카드 + 옵션 팝업(2026-11-21 관리자 요청).
// 두고푸드는 사이즈·등급마다 상품을 따로 등록하고(발주오라 상품코드 1:1), 관리자 "옵션 묶음"으로 묶은 상품은
// 카드 하나로 보여 줍니다. 카드를 누르면 팝업에서 전체 옵션(일반공급가·수강생 단가·상태), 상품 안내, 배송 안내,
// 상세페이지·사진 자료, 최근 7일 가격 흐름(이전·현재 공급가 + 그래프), 이 상품 엑셀 다운로드를 봅니다.
// 묶지 않은 상품은 옵션 1개짜리 카드입니다. 원가·매입처는 다루지 않습니다.
import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, ArrowUpRight, Ban, CalendarDays, CalendarRange, Calculator, ChartLine, ChevronDown, ChevronRight, CircleHelp, Clock, Download, FileImage, Info, Layers, Lock, Minus, NotebookText, Package, Plane, Receipt, RefreshCw, Ship, Table2, TrendingDown, TrendingUp, Truck, Undo2, X, type LucideIcon } from "lucide-react";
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

export type OptionSummary = { index: number; product: Product; label: string; status: SupplyStatus; general: number; student: number };

// 카드 가격·상태 요약(이번 달 추천 상품 카드도 같이 씀)
export function summarizeOptions(card: CatalogCard, categories: CatalogData["categories"], currentMonth: number) {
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

function shortDay(day: string) {
  return day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}` : "";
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
                <span className="pox-icon" aria-hidden="true"><ChartLine size={17} /></span>
                <div className="pox-head-title">
                  <h3 id={`${titleId}-trend`}>최근 7일 가격 흐름</h3>
                  {days.length > 0 && <small><CalendarDays size={12} aria-hidden="true" />{weekdayDay(days[0])} ~ {weekdayDay(days[days.length - 1])}</small>}
                </div>
              </header>
              {card.options.length > 1 && (
                <label className="pox-option">
                  <span>확인할 옵션</span>
                  <span className="pox-option-field">
                    <select value={selected.product.id} onChange={(event) => setSelectedId(event.target.value)}>
                      {summary.options.map((option) => <option key={option.product.id} value={option.product.id}>{option.label}</option>)}
                    </select>
                    <ChevronDown size={16} aria-hidden="true" />
                  </span>
                </label>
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
                  <PriceTicket trend={trend} />
                  <PriceTrendChart
                    days={days}
                    series={[
                      { key: "general", label: GENERAL_PRICE_LABEL, values: trend.general },
                      { key: "student", label: STUDENT_PRICE_LABEL, values: trend.student }
                    ]}
                  />
                  <p className="pox-footnote">계단 그래프는 날마다 실제로 적용된 마감 가격이에요. 이전 가격은 마지막으로 바뀌기 직전 가격입니다.</p>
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

// "2026-12-15" → "12.15(월)"
function weekdayDay(day: string) {
  if (!day) return "";
  const weekday = WEEKDAYS[new Date(`${day}T12:00:00+09:00`).getUTCDay()] ?? "";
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

// 선 견본(범례·가격 표·툴팁): 일반공급가 실선 · 수강생 단가 점선 — 색만으로 나누지 않음
function LineSwatch({ seriesKey, width = 20 }: { seriesKey: PriceKey; width?: number }) {
  return <svg className="pox-swatch" width={width} height="8" viewBox={`0 0 ${width} 8`} aria-hidden="true"><line className={`pox-chart-line is-${seriesKey}`} x1="1" y1="4" x2={width - 1} y2="4" /></svg>;
}

function MoveIcon({ diff, size = 14 }: { diff: number; size?: number }) {
  return diff > 0 ? <TrendingUp size={size} aria-hidden="true" /> : <TrendingDown size={size} aria-hidden="true" />;
}

// 지금 가격 표: 왼쪽 일반공급가(크게) · 오른쪽 수강생 단가 · 아래 마지막 변경(올랐어요/내렸어요 + 화살표 + 글자, 색만으로 알리지 않음)
function PriceTicket({ trend }: { trend: ProductOptionTrend }) {
  const { current, previous } = trend;
  const moves = previous ? priceMoves(previous, current) : [];
  const changedDay = previous ? seoulDay(previous.changedAt) : "";
  const prices = [
    { key: "general" as const, label: `지금 ${GENERAL_PRICE_LABEL}`, now: current.general, was: previous?.general },
    { key: "student" as const, label: STUDENT_PRICE_LABEL, now: current.student, was: previous?.student }
  ];
  return (
    <div className="pox-now">
      <div className="pox-ticket">
        {prices.map((price) => (
          <div key={price.key} className={`pox-ticket-price is-${price.key}`}>
            <span className="pox-ticket-label"><LineSwatch seriesKey={price.key} />{price.label}</span>
            <strong>{formatPrice(price.now)}</strong>
            {price.was !== undefined && price.was !== price.now && <span className="pox-ticket-was">이전 <s>{formatPrice(price.was)}</s></span>}
          </div>
        ))}
      </div>
      <div className="pox-ticket-foot">
        {moves.length > 0 ? (
          <>
            {changedDay && <span className="pox-ticket-when"><CalendarDays size={13} aria-hidden="true" />{longDay(changedDay)} 가격 변경</span>}
            {moves.map((move) => (
              <span key={move.key} className={`pox-move is-${move.diff > 0 ? "up" : "down"}`}>
                <MoveIcon diff={move.diff} />
                {move.label} {formatPrice(Math.abs(move.diff))} {move.diff > 0 ? "올랐어요" : "내렸어요"}{move.rate !== null ? ` (${rateText(move.rate)})` : ""}
              </span>
            ))}
          </>
        ) : (
          <span className="pox-move is-flat">
            <Minus size={14} aria-hidden="true" />
            최근 공급가 변동이 없어요{current.since ? ` · ${longDay(current.since)}부터 같은 가격` : ""}
          </span>
        )}
      </div>
    </div>
  );
}

// ── 가격 흐름 그래프(SVG): 하루 마감 가격 계단선(일반공급가 실선 + 옅은 면 · 수강생 단가 점선), 바뀐 날 표시, 십자선 + 툴팁 ──
// 선 색은 CSS 변수(--pox-general·--pox-student, 다크 모드는 따로 고른 값 — 색약 구분 검사 통과)

type TrendSeries = { key: PriceKey; label: string; values: number[] };

function niceStep(raw: number) {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const base = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / base;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10) * base;
}

export function niceScale(minValue: number, maxValue: number, count = 4) {
  if (!Number.isFinite(minValue) || !Number.isFinite(maxValue)) return { min: 0, max: 1, ticks: [0, 1] };
  let low = minValue;
  let high = maxValue;
  if (low === high) {
    const pad = Math.max(100, niceStep(Math.abs(low) * 0.03));
    low -= pad;
    high += pad;
  }
  const step = niceStep((high - low) / (count - 1));
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let value = min; value <= max + step / 2; value += step) ticks.push(Math.round(value));
  return { min, max: max === min ? min + step : max, ticks };
}

function useElementWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const measured = Math.round(element.getBoundingClientRect().width);
      setWidth(measured > 0 ? Math.max(220, measured) : fallback);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fallback]);
  return [ref, width] as const;
}

function PriceTrendChart({ days, series }: { days: string[]; series: TrendSeries[] }) {
  const [wrapRef, width] = useElementWidth(320);
  const [active, setActive] = useState<number | null>(null);
  const areaId = `pox-area-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const narrow = width < 420;
  const height = narrow ? 188 : 212;
  const values = series.flatMap((item) => item.values);
  // 선이 위·아래 테두리에 붙지 않게 위아래로 조금 띄워 눈금을 잡습니다.
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low) * 0.15;
  const scale = niceScale(low - pad, high + pad);
  const tickLabels = scale.ticks.map((tick) => tick.toLocaleString("ko-KR"));
  const margin = { top: 26, right: 16, bottom: 30, left: Math.max(40, Math.max(...tickLabels.map((label) => label.length)) * 6.6 + 14) };
  const plotWidth = Math.max(120, width - margin.left - margin.right);
  const plotHeight = height - margin.top - margin.bottom;
  const baseline = margin.top + plotHeight;
  const last = days.length - 1;
  const x = (index: number) => margin.left + (days.length <= 1 ? plotWidth / 2 : (index * plotWidth) / (days.length - 1));
  const y = (value: number) => margin.top + plotHeight - ((value - scale.min) / (scale.max - scale.min)) * plotHeight;
  // 계단: 하루 가격이 다음 날 자리까지 이어지고, 바뀐 날 자리에서 꺾입니다.
  const stepPath = (list: number[]) => list.map((value, index) => (index === 0 ? `M${x(0).toFixed(1)},${y(value).toFixed(1)}` : `H${x(index).toFixed(1)}V${y(value).toFixed(1)}`)).join("");
  const general = series.find((item) => item.key === "general");
  const changed = days.map((_, index) => index > 0 && series.some((item) => item.values[index] !== item.values[index - 1]));
  const labelEvery = plotWidth / Math.max(1, days.length) < 40 ? 2 : 1;
  // 오늘 칸 옅은 띠(오른쪽 여백까지만)
  const todayHalf = Math.min(16, margin.right, days.length > 1 ? plotWidth / (days.length - 1) / 2 : 16);
  const pickFromPointer = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = event.clientX - rect.left;
    let nearest = 0;
    for (let index = 1; index < days.length; index += 1) if (Math.abs(x(index) - offset) < Math.abs(x(nearest) - offset)) nearest = index;
    setActive(nearest);
  };
  const onKeyDown = (event: ReactKeyboardEvent<SVGSVGElement>) => {
    if (event.key === "ArrowLeft") { event.preventDefault(); setActive((value) => Math.max(0, (value ?? last) - 1)); }
    if (event.key === "ArrowRight") { event.preventDefault(); setActive((value) => Math.min(last, (value ?? last) + 1)); }
  };
  const describe = series.map((item) => `${item.label} ${formatPrice(item.values[0])}에서 ${formatPrice(item.values[last])}`).join(", ");
  const changedCount = changed.filter(Boolean).length;
  const tooltipWidth = 196;
  const tooltipLeft = active === null ? 0 : Math.min(Math.max(0, x(active) - tooltipWidth / 2), Math.max(0, width - tooltipWidth));
  return (
    <div className="pox-chart">
      <div className="pox-legend" aria-hidden="true">
        {series.map((item) => (
          <span key={item.key} className="pox-legend-item">
            <LineSwatch seriesKey={item.key} width={22} />
            {item.label}
          </span>
        ))}
        {changedCount > 0 && <span className="pox-legend-item is-change"><i aria-hidden="true" />가격 바뀐 날</span>}
        <small>단위: 원</small>
      </div>
      <div className="pox-plot" ref={wrapRef}>
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`최근 7일 가격 흐름: ${describe}${changedCount > 0 ? `, 가격이 바뀐 날 ${changedCount}번` : ", 7일 동안 같은 가격"}. 좌우 화살표로 날짜별 가격을 볼 수 있어요.`}
          tabIndex={0}
          onPointerMove={pickFromPointer}
          onPointerDown={pickFromPointer}
          // 손가락은 떼는 순간 pointerleave가 와서(툴팁이 바로 사라짐) 마우스만 지우고, 손가락은 다른 곳을 누를 때(blur) 닫습니다.
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
          // 누른 날을 그대로(눌러서 생긴 포커스가 '오늘'로 바꾸지 않게) — Tab으로 들어오면 오늘부터
          onFocus={() => setActive((value) => value ?? last)}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          <defs>
            <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: "var(--pox-general)", stopOpacity: 0.2 }} />
              <stop offset="100%" style={{ stopColor: "var(--pox-general)", stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <rect className="pox-chart-today" x={x(last) - todayHalf} y={margin.top - 6} width={todayHalf * 2} height={plotHeight + 6} rx={8} />
          {scale.ticks.map((tick, index) => (
            <g key={tick}>
              <line className="pox-chart-grid" x1={margin.left} x2={margin.left + plotWidth} y1={y(tick)} y2={y(tick)} />
              <text className="pox-chart-tick" x={margin.left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">{tickLabels[index]}</text>
            </g>
          ))}
          {days.map((day, index) => ((last - index) % labelEvery === 0 ? (
            <text key={day} className={`pox-chart-tick${index === last ? " is-today" : ""}`} x={x(index)} y={height - 9} textAnchor={index === last ? "end" : "middle"} dx={index === last ? 6 : 0}>{index === last ? "오늘" : shortDay(day)}</text>
          ) : null))}
          {changed.map((isChanged, index) => (isChanged ? (
            <g key={`change-${days[index]}`} className="pox-chart-change">
              <line x1={x(index)} x2={x(index)} y1={margin.top - 4} y2={baseline} />
              <rect x={x(index) - 15} y={margin.top - 22} width={30} height={16} rx={8} />
              <text x={x(index)} y={margin.top - 11} textAnchor="middle">변경</text>
            </g>
          ) : null))}
          {general && <path className="pox-chart-area" d={`${stepPath(general.values)}V${baseline.toFixed(1)}H${x(0).toFixed(1)}Z`} fill={`url(#${areaId})`} />}
          {active !== null && <line className="pox-chart-crosshair" x1={x(active)} x2={x(active)} y1={margin.top} y2={baseline} />}
          {series.map((item) => (
            <path key={item.key} className={`pox-chart-line is-${item.key}`} d={stepPath(item.values)} />
          ))}
          {series.map((item) => (
            <circle key={`${item.key}-end`} className={`pox-chart-dot is-${item.key}`} cx={x(active ?? last)} cy={y(item.values[active ?? last])} r={active === null ? 4.5 : 5.5} />
          ))}
        </svg>
        {active !== null && (
          <div className="pox-tip" style={{ left: tooltipLeft, width: tooltipWidth }} role="status">
            <strong>{longDay(days[active])}{active === last ? " · 오늘" : ""}{changed[active] && <span className="pox-tip-badge">가격 변경</span>}</strong>
            {series.map((item) => {
              const diff = active > 0 ? item.values[active] - item.values[active - 1] : 0;
              return (
                <span key={item.key} className="pox-tip-row">
                  <LineSwatch seriesKey={item.key} width={16} />
                  <em>{item.label}</em>
                  <b>{diff !== 0 && <i className={`pox-tip-move is-${diff > 0 ? "up" : "down"}`} aria-label={diff > 0 ? "올랐어요" : "내렸어요"}>{diff > 0 ? "▲" : "▼"}</i>}{formatPrice(item.values[active])}</b>
                </span>
              );
            })}
          </div>
        )}
      </div>
      <details className="pox-table">
        <summary><Table2 size={14} aria-hidden="true" />날짜별 가격 표로 보기<ChevronDown className="pox-table-chevron" size={15} aria-hidden="true" /></summary>
        <div className="pox-table-scroll">
        <table>
          <thead><tr><th scope="col">날짜</th>{series.map((item) => <th scope="col" key={item.key}>{item.label}</th>)}</tr></thead>
          <tbody>
            {days.map((day, index) => (
              <tr key={day} className={index === last ? "is-today" : undefined}>
                <th scope="row">{weekdayDay(day)}{index === last && <em className="pox-today-tag">오늘</em>}</th>
                {series.map((item) => {
                  const diff = index > 0 ? item.values[index] - item.values[index - 1] : 0;
                  return (
                    <td key={item.key}>
                      {formatPrice(item.values[index])}
                      {diff !== 0 && <span className={`pox-table-move is-${diff > 0 ? "up" : "down"}`}><span aria-hidden="true">{diff > 0 ? "▲" : "▼"}</span><span className="pox-sr">{diff > 0 ? "올랐어요" : "내렸어요"}</span></span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </details>
    </div>
  );
}
