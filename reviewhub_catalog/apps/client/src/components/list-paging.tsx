// 목록 쪽 나누기 공용 부품(2026-11-26 공급사 센터 '내 상품·변경 요청 내역'에서 처음 만듦 — 2026-12-11 관리자 요청
// "세금계산서 발급 내역도 10개씩, 몇 개씩 볼지 오른쪽 위에서 고르고, 밑에 1/2/3/4/5 쪽"으로 세금계산서 화면도 같이 쓰려고 이곳으로 옮김).
//  · 기본 10개씩 · 페이지당 개수는 목록 위 오른쪽에서 직접 넣거나 5·10·20·30·50 중에서 고름(이 브라우저에 기억)
//  · 목록 아래 "1–10개 / 총 157개" + ‹ 1 2 3 … 16 ›(첫 쪽·마지막 쪽·지금 쪽 앞뒤 2쪽)
// 목록을 한 번에 받는 화면은 useListPaging, 서버가 쪽을 나눠 주는 화면은 ListPaging 모양({page, pageCount, …})을 직접 만들어 씁니다.
import { Fragment, useCallback, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PageSizeInput, readStoredPageSize } from "@/components/PageSizeInput";

export const LIST_PAGE_SIZE = 10;
export const LIST_PAGE_SIZE_MAX = 200;
const LIST_PAGE_PRESETS = [5, 10, 20, 30, 50];

/** 보이는 쪽 번호: 첫 쪽 · 마지막 쪽 · 지금 쪽 앞뒤 2쪽(사이가 비면 화면에서 …) */
export function buildPageNumbers(total: number, current: number) {
  const visible = new Set<number>([1, total]);
  for (let value = Math.max(1, current - 2); value <= Math.min(total, current + 2); value += 1) visible.add(value);
  return Array.from(visible).sort((first, second) => first - second);
}

/** 아래 쪽 번호를 눌렀으면 목록 맨 위로 올려 줍니다(목록 위가 이미 보이면 그대로 둡니다). */
export function scrollListIntoView(element: HTMLElement | null) {
  if (element && element.getBoundingClientRect().top < 80 && typeof element.scrollIntoView === "function") element.scrollIntoView({ block: "start", behavior: "smooth" });
}

/** 아래 쪽 번호 칸이 쓰는 값 */
export type ListPaging = { page: number; pageCount: number; pageSize: number; total: number; goPage: (page: number) => void };
/** 위 오른쪽 '페이지당 N개씩 보기'가 쓰는 값 */
export type ListPageSizeState = { pageSize: number; setPageSize: (value: number) => void; storageKey?: string };

/** 목록을 한 번에 받는 화면의 쪽 나누기 상태. 페이지당 개수(기본 10개 — fallback으로 바꿀 수 있음, 입/출금 계좌 조회는 20개)는
 *  이 브라우저에 기억합니다(storageKey). */
export function useListPaging<T>(items: T[], storageKey: string, max = LIST_PAGE_SIZE_MAX, fallback = LIST_PAGE_SIZE) {
  const [pageSize, setPageSizeState] = useState(() => readStoredPageSize(storageKey, fallback, max));
  const [page, setPage] = useState(1);
  const listRef = useRef<HTMLDivElement>(null);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(page, pageCount);
  const goPage = (next: number) => {
    setPage(Math.max(1, Math.min(next, pageCount)));
    scrollListIntoView(listRef.current);
  };
  const resetPage = useCallback(() => setPage(1), []);
  return {
    storageKey,
    page: current,
    pageSize,
    pageCount,
    total: items.length,
    shown: items.slice((current - 1) * pageSize, current * pageSize),
    listRef,
    goPage,
    resetPage,
    setPageSize: (value: number) => { setPageSizeState(value); setPage(1); }
  };
}

/** 목록 위 오른쪽: "페이지당 [10] 개씩 보기"(숫자를 직접 넣거나 5·10·20·30·50 중에서 고름) */
export function ListPageSize({ paging, label, max = LIST_PAGE_SIZE_MAX, className = "" }: { paging: ListPageSizeState; label: string; max?: number; className?: string }) {
  return <PageSizeInput className={className ? `page-size-select ${className}` : "page-size-select"} value={paging.pageSize} onChange={paging.setPageSize} label={label} presets={LIST_PAGE_PRESETS} max={max} suffix="개씩 보기" storageKey={paging.storageKey} />;
}

/** 목록 아래: "1–10개 / 총 157개" + ‹ 1 2 3 … 16 › — 한 쪽뿐이어도 몇 개인지는 보여 줍니다(목록이 비면 그리지 않음). */
export function ListPager({ paging, label, unit = "개", className = "" }: { paging: ListPaging; label: string; unit?: string; className?: string }) {
  const { page, pageCount, pageSize, total, goPage } = paging;
  if (total === 0) return null;
  const numbers = buildPageNumbers(pageCount, page);
  return (
    <div className={className ? `catalog-pagination admin-product-pagination ${className}` : "catalog-pagination admin-product-pagination"}>
      <span>{((page - 1) * pageSize + 1).toLocaleString("ko-KR")}–{Math.min(page * pageSize, total).toLocaleString("ko-KR")}{unit} <small>/ 총 {total.toLocaleString("ko-KR")}{unit}</small></span>
      <nav aria-label={label}>
        <button type="button" onClick={() => goPage(page - 1)} disabled={page === 1} aria-label="이전 페이지"><ChevronLeft size={15} /></button>
        {numbers.map((value, index) => (
          <Fragment key={value}>
            {index > 0 && numbers[index - 1] !== value - 1 ? <span aria-hidden="true">…</span> : null}
            <button type="button" className={value === page ? "active" : ""} aria-current={value === page ? "page" : undefined} onClick={() => goPage(value)}>{value}</button>
          </Fragment>
        ))}
        <button type="button" onClick={() => goPage(page + 1)} disabled={page === pageCount} aria-label="다음 페이지"><ChevronRight size={15} /></button>
      </nav>
    </div>
  );
}
