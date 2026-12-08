"use client";

import Link from "next/link";
import { useState } from "react";
import { useSiteUI } from "./SiteUI";
import type { FaqGroup } from "@/lib/content";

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

/** 자주 묻는 질문: 사업 소개 5개 파트를 탭으로 나눠요 (검색에 잡히도록 모든 파트를 그려 두고 고른 파트만 보여요) */
export function FaqTabs({ groups }: { groups: FaqGroup[] }) {
  const [on, setOn] = useState(groups[0]?.id ?? "");
  return (
    <>
      <div className="faq-tabs" role="tablist" aria-label="자주 묻는 질문 분류">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            id={`faqtab-${g.id}`}
            aria-selected={on === g.id}
            aria-controls={`faqpanel-${g.id}`}
            className={on === g.id ? "on" : ""}
            onClick={() => setOn(g.id)}
          >
            <span>{g.label}</span>
            <small>{g.en}</small>
          </button>
        ))}
      </div>
      {groups.map((g) => (
        <div key={g.id} id={`faqpanel-${g.id}`} role="tabpanel" aria-labelledby={`faqtab-${g.id}`} hidden={on !== g.id}>
          <FaqList items={g.items} />
          <Link href={g.href} className="faq-go">
            {g.label} 자세히 보기 →
          </Link>
        </div>
      ))}
    </>
  );
}
