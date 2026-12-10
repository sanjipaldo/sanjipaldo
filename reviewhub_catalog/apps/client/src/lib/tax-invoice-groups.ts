// 세금계산서 메뉴 발행 칸(2026-12-05 두 번째 요청 "한 사업자가 과세·면세를 각각 샀으면 그 사업자에 줄이 하나 더 · 전체 선택(체크)"):
// 같은 거래처(partnerKey)의 세금계산서(과세)·계산서(면세)를 한 묶음으로 — 거래처는 합계 큰 순, 묶음 안은 과세 → 면세 → 판매 수수료.
import type { TaxInvoiceKind, TaxInvoiceStatus } from "@repo/shared/tax-invoice-records";

export type GroupableTaxItem = {
  kind: TaxInvoiceKind;
  partnerKey: string;
  partnerName: string;
  businessNumber: string | null;
  ceoName: string | null;
  email: string | null;
  total: number;
  status: TaxInvoiceStatus | null;
};
export type TaxPartnerGroup<T extends GroupableTaxItem> = { key: string; name: string; businessNumber: string | null; ceoName: string | null; email: string | null; total: number; items: T[] };

/** 발행 칸 거르기: 전체 · 발행 전(기록 없음) · 발행 대기(바로빌 발행 전·홈택스 올리기 전) · 발행 완료 */
export const TAX_ISSUE_FILTERS = ["all", "todo", "waiting", "done"] as const;
export type TaxIssueFilter = (typeof TAX_ISSUE_FILTERS)[number];
export const TAX_ISSUE_FILTER_LABELS: Record<TaxIssueFilter, string> = { all: "전체", todo: "발행 전", waiting: "발행 대기", done: "발행 완료" };

const KIND_ORDER: Record<TaxInvoiceKind, number> = { taxable: 0, exempt: 1, commission: 2 };

export const taxItemKey = (item: { kind: TaxInvoiceKind; partnerKey: string }) => `${item.kind}\u0000${item.partnerKey}`;

/**
 * 발행할 수 있는 것: 아직 발행 완료가 아닌 것(발행 전·발행 대기). 체크는 모든 줄이 됩니다 —
 * 2026-12-06 관리자 요청("실수로 발행완료를 누르면 돌릴 수 없다")부터 발행 완료한 줄도 골라 '발행 완료 되돌리기'를 할 수 있어요.
 */
export const isIssuableTaxItem = (item: { status: TaxInvoiceStatus | null }) => item.status !== "issued";

export function taxIssueFilterOf(item: { status: TaxInvoiceStatus | null }): Exclude<TaxIssueFilter, "all"> {
  return item.status === "issued" ? "done" : item.status === "prepared" ? "waiting" : "todo";
}

export function groupTaxItemsByPartner<T extends GroupableTaxItem>(items: T[]): Array<TaxPartnerGroup<T>> {
  const groups = new Map<string, TaxPartnerGroup<T>>();
  for (const item of items) {
    const group = groups.get(item.partnerKey) ?? { key: item.partnerKey, name: item.partnerName, businessNumber: item.businessNumber, ceoName: item.ceoName, email: item.email, total: 0, items: [] };
    group.items.push(item);
    group.total += item.total;
    groups.set(item.partnerKey, group);
  }
  for (const group of groups.values()) group.items.sort((first, second) => KIND_ORDER[first.kind] - KIND_ORDER[second.kind]);
  return [...groups.values()].sort((first, second) => second.total - first.total || first.name.localeCompare(second.name, "ko"));
}

/** 검색(상호·사업자등록번호·대표자) + 상태 거르기 — 묶음 안에서 맞는 줄만 남기고, 남은 줄이 없는 거래처는 뺌 */
export function filterTaxGroups<T extends GroupableTaxItem>(groups: Array<TaxPartnerGroup<T>>, query: string, filter: TaxIssueFilter): Array<TaxPartnerGroup<T>> {
  const text = query.trim().toLowerCase();
  const digits = query.replace(/\D/g, "");
  return groups.flatMap((group) => {
    const matches = !text
      || group.name.toLowerCase().includes(text)
      || (group.ceoName ?? "").toLowerCase().includes(text)
      || (digits.length >= 3 && (group.businessNumber ?? "").replace(/\D/g, "").includes(digits));
    if (!matches) return [];
    const items = filter === "all" ? group.items : group.items.filter((item) => taxIssueFilterOf(item) === filter);
    return items.length > 0 ? [{ ...group, items }] : [];
  });
}

export function countTaxFilters(items: Array<{ status: TaxInvoiceStatus | null }>): Record<TaxIssueFilter, number> {
  const counts: Record<TaxIssueFilter, number> = { all: items.length, todo: 0, waiting: 0, done: 0 };
  for (const item of items) counts[taxIssueFilterOf(item)] += 1;
  return counts;
}
