"use client";

import { useEffect, useMemo, useState } from "react";
import {
  type PortfolioItem,
  PHOTO_CAT_EN,
  isPlaceholder,
  placeholderGradient,
  thumbOf,
  youtubeId,
} from "@/lib/portfolio-shared";
import { useSiteUI } from "./SiteUI";

function PlayIcon() {
  return (
    <span className="play" aria-hidden="true">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="#fff">
        <path d="M8 5v14l11-7z" />
      </svg>
    </span>
  );
}

function Tile({ item, onOpen, extra = "" }: { item: PortfolioItem; onOpen: () => void; extra?: string }) {
  const ph = isPlaceholder(item);
  const thumb = thumbOf(item);
  const label = item.brand ? `${item.brand} · ${item.title}` : item.title;
  if (ph || !thumb) {
    return (
      <button type="button" className={`tile ph${extra}`} style={{ background: placeholderGradient(item.id) }} onClick={onOpen} aria-label={`${label} (교체 예정)`}>
        <span className="ph-in">
          <span className="ph-t">{item.kind === "film" ? "VIDEO" : PHOTO_CAT_EN[item.category] || "PHOTO"} · 교체 예정</span>
          <span className="ph-s">{item.title}</span>
        </span>
        {item.kind === "film" ? <PlayIcon /> : <img className="ph-mark" src="/brand/symbol-white.svg" alt="" />}
      </button>
    );
  }
  return (
    <button type="button" className={`tile${extra}`} onClick={onOpen} aria-label={label}>
      <img src={thumb} alt={label} loading="lazy" />
      {item.kind === "film" ? <PlayIcon /> : <span className="badge">{PHOTO_CAT_EN[item.category] || "PHOTO"}</span>}
      <span className="cap">{label}</span>
    </button>
  );
}

function Lightbox({ items, index, onClose, onIndex }: { items: PortfolioItem[]; index: number; onClose: () => void; onIndex: (i: number) => void }) {
  const { openQuote } = useSiteUI();
  const item = items[index];
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onIndex((index + 1) % items.length);
      if (e.key === "ArrowLeft") onIndex((index - 1 + items.length) % items.length);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [index, items.length, onClose, onIndex]);
  if (!item) return null;
  const label = item.brand ? `${item.brand} · ${item.title}` : item.title;
  const yt = item.media_type === "youtube" ? youtubeId(item.media_url) : null;

  let stage: React.ReactNode;
  if (isPlaceholder(item)) {
    stage = (
      <div className="phbox" style={{ background: placeholderGradient(item.id) }}>
        <strong style={{ fontSize: 20 }}>{item.title}</strong>
        <span style={{ opacity: 0.85, fontSize: 14 }}>이 자리는 두고미디어 작업물로 교체될 예정이에요.</span>
      </div>
    );
  } else if (item.kind === "photo" || item.media_type === "image") {
    stage = <img src={item.media_url || thumbOf(item)} alt={label} />;
  } else if (yt) {
    stage = (
      <div className={`frame${item.vertical ? " v" : ""}`}>
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&rel=0&playsinline=1`}
          title={label}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      </div>
    );
  } else {
    stage = (
      <div className={`frame${item.vertical ? " v" : ""}`}>
        <video src={item.media_url} poster={item.thumb_url || undefined} controls autoPlay playsInline />
      </div>
    );
  }

  return (
    <div className="lb" role="dialog" aria-modal="true" aria-label={label}>
      <div className="lb-top">
        <span className="t">{label}</span>
        <span className="r">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              onClose();
              openQuote({
                services: item.kind === "photo" ? [item.category === "모델" ? "모델 화보" : "제품 연출"] : [item.category === "숏폼·콘텐츠" ? "숏폼·SNS 영상" : "브랜드필름·TVC"],
                ref: { title: label, thumb: thumbOf(item) || undefined, kind: item.kind },
                from: "lightbox",
              });
            }}
          >
            이 작업으로 문의하기
          </button>
          <button type="button" className="lb-x" aria-label="닫기" onClick={onClose}>
            ×
          </button>
        </span>
      </div>
      <div className="lb-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {stage}
        {items.length > 1 && (
          <>
            <button type="button" className="lb-nav prev" aria-label="이전" onClick={() => onIndex((index - 1 + items.length) % items.length)}>
              ‹
            </button>
            <button type="button" className="lb-nav next" aria-label="다음" onClick={() => onIndex((index + 1) % items.length)}>
              ›
            </button>
          </>
        )}
      </div>
      <div className="lb-count">
        {index + 1} / {items.length}
      </div>
    </div>
  );
}

/** 영상 그리드 (홈: 일부, 전체 페이지: 카테고리 탭 + 더 보기) */
export function FilmGrid({
  items,
  categories,
  pageSize,
  ctaEvery,
  ctaText,
  home,
}: {
  items: PortfolioItem[];
  categories?: readonly string[];
  pageSize?: number;
  ctaEvery?: number;
  ctaText?: string;
  /** 홈 화면: 휴대폰에서는 큰 칸 1개 + 작은 칸 4개만 보여요 */
  home?: boolean;
}) {
  return <Grid kind="film" items={items} categories={categories} pageSize={pageSize} ctaEvery={ctaEvery} ctaText={ctaText} home={home} />;
}

export function PhotoGrid({
  items,
  categories,
  pageSize,
  ctaEvery,
  ctaText,
  tabsSlot,
}: {
  items: PortfolioItem[];
  categories?: readonly string[];
  pageSize?: number;
  ctaEvery?: number;
  ctaText?: string;
  tabsSlot?: "inline" | "header";
}) {
  return <Grid kind="photo" items={items} categories={categories} pageSize={pageSize} ctaEvery={ctaEvery} ctaText={ctaText} tabsSlot={tabsSlot} />;
}

function Grid({
  kind,
  items,
  categories,
  pageSize,
  ctaEvery,
  ctaText,
  home,
}: {
  kind: "film" | "photo";
  items: PortfolioItem[];
  categories?: readonly string[];
  pageSize?: number;
  ctaEvery?: number;
  ctaText?: string;
  tabsSlot?: "inline" | "header";
  home?: boolean;
}) {
  const { openQuote } = useSiteUI();
  const [cat, setCat] = useState("전체");
  const [limit, setLimit] = useState(pageSize || items.length);
  const [open, setOpen] = useState<number | null>(null);
  const filtered = useMemo(() => (cat === "전체" ? items : items.filter((i) => i.category === cat)), [items, cat]);
  const visible = filtered.slice(0, limit);

  const nodes: React.ReactNode[] = [];
  visible.forEach((item, i) => {
    nodes.push(<Tile key={item.id} item={item} onOpen={() => setOpen(i)} />);
    if (ctaEvery && ctaText && (i + 1) % ctaEvery === 0 && i + 1 < visible.length) {
      nodes.push(
        <div className="pf-cta" key={`cta-${i}`}>
          <p>{ctaText}</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openQuote({ from: `portfolio-${kind}` })}>
            1분 견적 받기 →
          </button>
        </div>,
      );
    }
  });

  return (
    <div>
      {categories && (
        <div className="pf-sub" style={{ marginTop: -6 }}>
          <span className="lbl">
            <em>{filtered.length}</em>개의 작업
          </span>
          <div className="tabs" role="tablist">
            {["전체", ...categories].map((c) => (
              <button
                key={c}
                type="button"
                role="tab"
                aria-selected={cat === c}
                className={cat === c ? "on" : ""}
                onClick={() => {
                  setCat(c);
                  setLimit(pageSize || items.length);
                }}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={`${kind === "film" ? "film-grid" : "photo-grid"}${home ? " home" : ""}`}>{nodes}</div>
      {filtered.length === 0 && <p style={{ textAlign: "center", color: "var(--muted)", padding: "40px 0" }}>등록된 작업이 없어요.</p>}
      {pageSize && limit < filtered.length && (
        <div className="pf-more">
          <button type="button" className="btn btn-ghost" onClick={() => setLimit((l) => l + pageSize)}>
            더 보기
          </button>
        </div>
      )}
      {open !== null && <Lightbox items={visible} index={open} onClose={() => setOpen(null)} onIndex={setOpen} />}
    </div>
  );
}

/** 홈 화면 사진 영역: 오른쪽 상단 탭(전체/제품/모델) */
export function HomePhotoSection({ items }: { items: PortfolioItem[] }) {
  const [cat, setCat] = useState("전체");
  const [open, setOpen] = useState<number | null>(null);
  const filtered = cat === "전체" ? items : items.filter((i) => i.category === cat);
  return (
    <>
      <div className="pf-sub">
        <span className="lbl">
          <em className="g">02</em>PHOTO
        </span>
        <div className="tabs" role="tablist">
          {["전체", "제품", "모델"].map((c) => (
            <button key={c} type="button" role="tab" aria-selected={cat === c} className={cat === c ? "on" : ""} onClick={() => setCat(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className="photo-grid">
        {filtered.map((item, i) => (
          <Tile key={item.id} item={item} onOpen={() => setOpen(i)} extra={i >= 6 ? " m-hide" : ""} />
        ))}
      </div>
      {open !== null && <Lightbox items={filtered} index={open} onClose={() => setOpen(null)} onIndex={setOpen} />}
    </>
  );
}
