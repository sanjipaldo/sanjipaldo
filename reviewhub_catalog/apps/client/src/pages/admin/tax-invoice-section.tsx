// 세금계산서 화면 칸 머리(2026-12-11 관리자 요청 "모든 영역이 디자인적으로 다 똑같이 생겨서 윤곽도 없고 가독성이 너무 안 좋아 —
// 윤곽을 정확하게 만들어서 위에서부터 섹션별로 눈에 확 뜨이게"). 칸마다 색 하나(section 의 data-sec — tax-invoice-sections.css)로
// 위쪽 색 띠 · 왼쪽 옅은 색 네모 + 2D 선 아이콘 · 하는 일 꼬리표(준비·발행·받기·안내·기록) · 제목 · 설명 · 오른쪽 숫자/버튼.
// 칸 안 목록은 TixListHead(왼쪽 칸 색 막대 + 제목 + 건수 · 오른쪽 '페이지당 N개씩 보기')로 묶음을 나눕니다.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function TixSectionHead({ icon: Icon, tag, eyebrow, title, description, aside }: {
  icon: LucideIcon;
  /** 이 칸이 하는 일(준비·발행·받기·안내·기록) */
  tag: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** 오른쪽(휴대폰은 아래): 숫자 카드·버튼 */
  aside?: ReactNode;
}) {
  return (
    <div className="tix-sec-head">
      <span className="tix-sec-icon" aria-hidden="true"><Icon size={20} strokeWidth={2.2} /></span>
      <div className="tix-sec-title">
        <span className="tix-sec-meta"><em className="tix-sec-tag">{tag}</em>{eyebrow ? <span className="tix-eyebrow">{eyebrow}</span> : null}</span>
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      {aside ? <div className="tix-sec-aside">{aside}</div> : null}
    </div>
  );
}

/** 칸 안 묶음 머리: 왼쪽 칸 색 막대 + 제목 + 작은 글씨(건수) · 오른쪽 도구('페이지당 N개씩 보기' 등) */
export function TixListHead({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="tix-list-head">
      <h3>{title}{note ? <small>{note}</small> : null}</h3>
      {children ? <div className="tix-list-tools">{children}</div> : null}
    </div>
  );
}
