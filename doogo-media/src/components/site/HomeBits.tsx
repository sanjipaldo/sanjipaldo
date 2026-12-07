"use client";

import { useState } from "react";
import { useSiteUI } from "./SiteUI";

export function HeroButtons() {
  const { openQuote } = useSiteUI();
  return (
    <div className="btns">
      <button type="button" className="btn btn-primary" onClick={() => openQuote({ from: "hero" })}>
        1분 견적 받기
      </button>
      <a className="btn btn-ghost-light" href="#portfolio">
        포트폴리오 보기
      </a>
    </div>
  );
}

/** 자주 묻는 질문: 휴대폰에서는 4개만 보이고 '질문 더 보기'로 펼쳐요 */
export function FaqList({ items }: { items: { q: string; a: string }[] }) {
  const [folded, setFolded] = useState(true);
  const rest = Math.max(0, items.length - 4);
  return (
    <>
      <div className={`faq-list${folded && rest > 0 ? " folded" : ""}`}>
        {items.map((f) => (
          <details key={f.q}>
            <summary>{f.q}</summary>
            <div className="a">{f.a}</div>
          </details>
        ))}
      </div>
      {folded && rest > 0 && (
        <button type="button" className="more-q" onClick={() => setFolded(false)}>
          + 질문 더 보기 ({rest})
        </button>
      )}
    </>
  );
}
