// 상품 수정 창 '함께 넣을 카테고리'(migration 040, 2026-11-30 관리자 요청 "한 상품이 국내/해외 건강식품과 브랜드별 두 카테고리에
// 있을 수 있게 — 발주오라와 똑같이, 전체 상품에서는 하나로"). 대표 카테고리(위 '카테고리' 칸)는 그대로 두고, 같은 상품을 더 넣을
// 카테고리(2차·3차 포함, 예: 🌏 브랜드별 > 국내 건강식품 > 광동365)를 칩으로 고릅니다. 고쳤을 때만 저장 본문에 넣습니다.
import { useMemo, useState } from "react";
import { Plus, Tags, X } from "lucide-react";
import { flattenTree } from "@repo/shared/category-tree";
import type { CategoryTreeIndex } from "@/lib/category-filter";
import "./product-category-links.css";

export function ProductCategoryLinksField({ tree, primaryId, chips, onChange, ready }: {
  tree: CategoryTreeIndex;
  primaryId: string;
  chips: string[];
  onChange: (next: string[]) => void;
  // false = DB 업데이트(040) 전(운영 DB를 쓰는 미리보기): 고를 수 없고 안내만
  ready: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const options = useMemo(() => flattenTree(tree).filter((node) => node.id !== primaryId && !chips.includes(node.id)), [chips, primaryId, tree]);
  const label = (id: string) => tree.nodes.get(id)?.path ?? "지운 카테고리";
  if (!ready) {
    return (
      <div className="full product-category-links is-waiting">
        <div className="pcl-head"><Tags size={15} aria-hidden="true" /><strong>함께 넣을 카테고리</strong></div>
        <p>한 상품을 여러 카테고리(브랜드별 등)에 넣는 칸은 운영 배포(DB 업데이트 040) 뒤에 쓸 수 있어요.</p>
      </div>
    );
  }
  return (
    <div className="full product-category-links">
      <div className="pcl-head">
        <Tags size={15} aria-hidden="true" />
        <strong>함께 넣을 카테고리</strong>
        <small>발주오라처럼 한 상품을 여러 카테고리에 넣어요(예: 브랜드별). 전체 상품에서는 한 번만 보여요.</small>
      </div>
      <div className="pcl-chips">
        {chips.length === 0 && <em>대표 카테고리에만 들어 있어요.</em>}
        {chips.map((id) => (
          <span key={id} className="pcl-chip">
            <span>{label(id)}</span>
            <button type="button" aria-label={`${label(id)} 빼기`} onClick={() => onChange(chips.filter((chip) => chip !== id))}><X size={13} /></button>
          </span>
        ))}
        {picking ? (
          <select
            autoFocus
            aria-label="함께 넣을 카테고리 고르기"
            value=""
            onChange={(event) => {
              if (event.target.value) onChange([...chips, event.target.value]);
              setPicking(false);
            }}
            onBlur={() => setPicking(false)}
          >
            <option value="">카테고리를 고르세요</option>
            {options.map((node) => <option key={node.id} value={node.id}>{`${node.depth > 1 ? `${"　".repeat(node.depth - 2)}└ ` : ""}${node.name}`}</option>)}
          </select>
        ) : (
          <button type="button" className="pcl-add" onClick={() => setPicking(true)} disabled={options.length === 0}><Plus size={14} /> 카테고리 추가</button>
        )}
      </div>
    </div>
  );
}
