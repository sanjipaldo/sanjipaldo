// 팝업 한 장(2026-12-14 관리자 요청 — 두고클래스(두잉고) 첫 런칭 팝업처럼): 작은 꼬리표 · 큰 제목 · 내용 · 버튼(링크는 새 창) ·
// 이미지(오른쪽 아래 작은 그림 또는 위쪽 큰 그림) · 닫기(X) · 아래 '오늘 하루 안 보기'. 색은 두고푸드 초록·검정·흰색.
// 띄우기는 SitePopupHost(공개 단가표·공급사 센터), 관리자 '팝업 관리'는 SitePopupCard로 미리보기.
// 팝업마다 정한 색이라 사이트의 다크 모드와 상관없이 같은 색으로 보입니다(색 규칙 선택자에 data-theme-popup — 다크 자동 규칙이 건너뜀).
import { type Ref, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, X } from "lucide-react";
import type { SitePopupView } from "@repo/shared/site-popups";
import "./site-popup.css";

type CardProps = {
  popup: Pick<SitePopupView, "badge" | "title" | "body" | "imageUrl" | "imageLayout" | "buttonLabel" | "linkUrl" | "theme">;
  titleId?: string;
  /** 닫기(X) — 없으면 X를 그리지 않음(관리자 미리보기 칸) */
  onClose?: () => void;
  /** 버튼(링크)을 눌렀을 때 — 링크는 새 창으로 열리고 이 탭의 팝업은 닫힘 */
  onLink?: () => void;
  closeRef?: Ref<HTMLButtonElement>;
  /** 좁은 칸(관리자 편집 창 미리보기)에서 휴대폰과 같은 크기로 — 그림 칸이 잘리지 않게 */
  compact?: boolean;
};

export function SitePopupCard({ popup, titleId, onClose, onLink, closeRef, compact = false }: CardProps) {
  const image = popup.imageUrl;
  const banner = image && popup.imageLayout === "banner";
  const tile = image && popup.imageLayout !== "banner";
  const actions = Boolean(popup.linkUrl || tile);
  return (
    <div className={`sp-card${banner ? " has-banner" : ""}${tile ? " has-tile" : ""}${actions ? " has-actions" : ""}${compact ? " is-compact" : ""}`} data-theme-popup={popup.theme}>
      {banner && <div className="sp-banner"><img src={image} alt="" loading="eager" decoding="async" /></div>}
      {onClose && <button ref={closeRef} type="button" className="sp-close" onClick={onClose} aria-label="팝업 닫기"><X size={19} aria-hidden="true" /></button>}
      <div className="sp-content">
        {popup.badge && <span className="sp-badge">{popup.badge}</span>}
        <h2 className="sp-title" id={titleId}>{popup.title}</h2>
        {popup.body && <p className="sp-body">{popup.body}</p>}
      </div>
      {actions && (
        <div className="sp-actions">
          {popup.linkUrl
            ? <a className="sp-button" href={popup.linkUrl} target="_blank" rel="noopener noreferrer" onClick={onLink}>{popup.buttonLabel || "자세히 보기"}<ArrowUpRight size={17} aria-hidden="true" /></a>
            : <span />}
          {tile && <span className="sp-tile"><img src={image} alt="" loading="eager" decoding="async" /></span>}
        </div>
      )}
    </div>
  );
}

/** 화면 위에 띄우는 팝업(뒤 화면 어둡게 · Esc·바깥 누르기 = 닫기) */
export default function SitePopupDialog({ popup, position, onClose, onHideToday, onLink }: {
  popup: SitePopupView;
  position?: { index: number; total: number };
  onClose: () => void;
  onHideToday: () => void;
  onLink: () => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ onClose });
  handlers.current = { onClose };

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") handlers.current.onClose(); };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [popup.id]);

  return createPortal(
    <div className="sp-backdrop" data-theme-popup={popup.theme} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="sp-wrap" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <SitePopupCard popup={popup} titleId={titleId} onClose={onClose} onLink={onLink} closeRef={closeRef} />
        <div className="sp-foot">
          <button type="button" className="sp-today" onClick={onHideToday}>오늘 하루 안 보기</button>
          {position && position.total > 1 && <span className="sp-count" aria-label={`팝업 ${position.total}개 중 ${position.index + 1}번째`}>{position.index + 1} / {position.total}</span>}
        </div>
      </div>
    </div>,
    document.body
  );
}
