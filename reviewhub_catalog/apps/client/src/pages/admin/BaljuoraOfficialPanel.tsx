// 발주오라 대시보드 숫자(2026-11-27 관리자 신고 "주문 동기화를 최신으로 했는데 나도건강 금액이 발주오라 대시보드와 다르다 — 발주오라 102건
// 4,257,500 · DB센터 110건 385만원. 주문 동기화를 누르면 대시보드의 최근 7일 주문 현황·기간별 매출·매출처 TOP 5·상품별 매출까지 똑같이"):
// 마지막 주문 동기화 때 책갈피(1.11.0)가 읽은 발주오라 대시보드 숫자를 보여 주고, 칸마다 같은 기준으로 계산한 DB센터 숫자가 같으면 ✓,
// 다르면 "DB센터 …"를 주황으로 붙입니다. 운영 홈 칸 '발주오라 대시보드'와 판매 현황 화면이 함께 씁니다.
// 2026-11-29 다시 그림(관리자 신고 "휴대폰에서 기간별 매출 표의 마진 칸이 잘리고 DB센터 숫자가 넘친다 — 깔끔하게, 7일 주문 현황을 누르면 어떤 상품이
// 누구한테 어떻게 배송되는지"): 기간별 매출은 기간 탭 + 발주오라 월별 통계와 같은 줄(주문건수·취소/반품건수·매출·배송비·취소/반품·실매출·매입…·마진),
// 최근 7일 주문 현황은 누르면 그 상태의 주문 목록 팝업(SalesOrdersModal)이 열리는 칸, 매출처·상품 TOP은 이름 줄 + 숫자 줄로 — 360px까지 가로 넘침 없음.
// 2026-12-02 관리자 요청 "너무 밋밋해 — 조금 더 3D 느낌으로 깔끔하게": 상태 칸마다 색 + 3D 그림·입체 카드였다가, 2026-12-06 관리자 요청
// ("3D로 바꾸고 나서 버벅거린다 — 메뉴만 3D, 나머지는 예전 2D로")으로 칸 색은 그대로 두고 2D 선 아이콘(Icon2D)·평평한 카드로(baljuora-official.css).
// 숫자·누르는 곳·✓ 규칙은 그대로.
// 2026-12-02 두 번째 요청 "운영 홈에서 하나로 합쳐진 칸을 3개로 쪼개 화면 편집에서 각각 옮길 수 있게 · 기간별 매출·매출처 TOP도 첫 화면(최근 7일)처럼
// 3D로 깔끔하게": 숫자는 한 번만 불러오고(useOfficialDashboard) 부분마다 따로 그립니다 — 운영 홈은 부분별 칸 4개(OfficialPartWidget: 최근 7일간
// 주문 현황 · 기간별 매출 · 매출처 TOP · 상품별 매출), 판매 현황 화면은 예전처럼 한 칸(BaljuoraOfficialPanel). 기간별 매출은 주문건수·실매출·실매입·마진
// 큰 숫자 카드 + 실매출·실매입 내역, 매출처 TOP·상품별 매출은 1~3등 금·은·동 번호 카드(2026-12-06 3D 메달 → 2D 번호) + 1등 대비 막대.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronRight, LayoutDashboard, RefreshCw } from "lucide-react";
import type { BaljuoraDashboardView, DashboardCompare, DashboardPeriodKey, OfficialRankPeriod, SalesBasis } from "@repo/shared/baljuora-dashboard";
import { addDays, seoulDateKey } from "@repo/shared/supplier-portal";
import { apiFetchPrefetched } from "@/lib/admin-prefetch";
import { dashboardPeriodRange, displayRange, koreanDate, koreanRange } from "@/lib/date-range-text";
import { formatDateTime, readData } from "./sales-admin-shared";
import { Icon2D, type Icon3DName } from "@/components/icon3d/Icon3D";
import { SalesOrdersModal, salesOrderTabFor, type SalesOrderTab } from "./sales-orders-modal";
import { SalesThumb } from "./sales-widgets";
import "./sales-admin.css";
import "./baljuora-official.css";

type RecentOurs = { from: string; to: string; since?: string | null; total: number; orders: number; cancelled: number; csLines?: number; byStatus: Array<{ status: string; label: string; lines: number }>; rule?: "hide" | "cs" | "order" | "item"; window?: string };
type Calibration = { basis: SalesBasis; at: string; score: number; total: number } | null;
// 기간마다 셀 줄 수와 그중 발주오라 취소·반품 요청 금액을 읽은 줄 수(2026-11-29 3차, 책갈피 1.13.0 이후 동기화)
type CsCoverage = Partial<Record<DashboardPeriodKey, { lines: number; exact: number }>>;
export type OfficialDashboardData =
  | { available: false; basis: SalesBasis; basisText: string; calibration: Calibration }
  | { available: true; today: string; view: BaljuoraDashboardView; ours: DashboardCompare; recentOurs: RecentOurs | null; basis: SalesBasis; basisText: string; csRuleText?: string; recentText?: string | null; productCountText?: string | null; calibration: Calibration; csCoverage?: CsCoverage };
type Available = Extract<OfficialDashboardData, { available: true }>;

type PeriodRow = DashboardCompare["periods"][number];
type Verdict = "same" | "diff" | null;
type Num = number | null | undefined;

/** 운영 홈에서 따로 칸으로 보이는 부분(2026-12-02) */
export type OfficialPart = "recent" | "periods" | "sellers" | "products";
export const OFFICIAL_PARTS: OfficialPart[] = ["recent", "periods", "sellers", "products"];
const PART_NAMES: Record<OfficialPart, string> = { recent: "최근 7일간 주문 현황", periods: "기간별 매출", sellers: "매출처 TOP", products: "상품별 매출" };
const PART_ENDPOINTS: Record<OfficialPart, string> = { recent: "statistics/recent-orders", periods: "statistics/summary-by-period", sellers: "statistics/top-sellers", products: "statistics/top-products" };

const count = (value: number) => value.toLocaleString("ko-KR");
const has = (value: Num): value is number => value !== undefined && value !== null;
const FLOW_KEYS = ["total", "pending", "accepted", "purchased", "preparing", "shipping", "delivered"] as const;
const CS_KEYS = ["cancelled", "returned", "exchanged"] as const;
const FLOW_LABELS: Record<(typeof FLOW_KEYS)[number], string> = { total: "전체주문", pending: "주문대기", accepted: "주문접수", purchased: "발주완료", preparing: "배송준비중", shipping: "배송중", delivered: "배송완료" };
// 상태 칸 아이콘(2D 선 아이콘 — Icon3D.tsx ICON_2D 이름)
export const FLOW_ICONS: Record<(typeof FLOW_KEYS)[number], Icon3DName> = { total: "shopping-cart", pending: "hourglass", accepted: "inbox-tray", purchased: "memo", preparing: "package", shipping: "delivery-truck", delivered: "house-garden" };
export const CS_ICONS: Record<(typeof CS_KEYS)[number], Icon3DName> = { cancelled: "cross-mark", returned: "return-arrow", exchanged: "repeat" };
// 기간별 매출 큰 숫자 카드(2026-12-02 두 번째 요청)
export const KPI_ICONS = { orders: "receipt", sales: "money-bag", purchase: "package", margin: "chart-increasing" } as const satisfies Record<string, Icon3DName>;
type KpiKey = keyof typeof KPI_ICONS;

function BodIcon({ name, size }: { name: Icon3DName; size: number }) {
  return <Icon2D name={name} size={size} className="bod-ic" />;
}
const PERIOD_ORDER: DashboardPeriodKey[] = ["today", "yesterday", "thisMonth", "lastMonth"];

function verdictOf(official: Num, ours: Num): Verdict {
  if (official === null || official === undefined || ours === null || ours === undefined) return null;
  return official === ours ? "same" : "diff";
}

function Check({ official, ours, short = false }: { official: Num; ours: Num; short?: boolean }) {
  const verdict = verdictOf(official, ours);
  if (verdict === null) return null;
  if (verdict === "same") return <span className="bod-check is-same" title="DB센터 계산과 같아요"><CheckCircle2 size={13} aria-hidden="true" /><span className="sr-only">DB센터와 같음</span></span>;
  return <span className="bod-check is-diff" title="DB센터 계산이 달라요">{short ? "DB " : "DB센터 "}{count(ours as number)}</span>;
}

function amountText(value: Num) {
  return value === null || value === undefined ? "-" : value.toLocaleString("ko-KR");
}

// 2026-12-02 관리자 요청 "이번달이면 12월 1일 ~ 12월 31일처럼 정확하게": 매출처 TOP·상품별 매출 기간 글자
function rankRangeText(period: OfficialRankPeriod) {
  const range = displayRange(period.key, period.from, period.to);
  return koreanRange(range.from, range.to, { year: true });
}

// ── 숫자 한 번 불러오기 ─────────────────────────────────────────────

/** 발주오라 대시보드 숫자. stamp가 바뀌면(주문 동기화가 끝남) 다시 불러오고, enabled가 false면(운영 홈에 칸이 없음) 부르지 않습니다. */
export function useOfficialDashboard(stamp = 0, enabled = true) {
  const [data, setData] = useState<OfficialDashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      // 운영 홈을 열 때 index.html 첫 스크립트가 미리 보낸 응답이 있으면 그것을 한 번 씁니다(2026-12-06 속도 개선, lib/admin-prefetch.ts).
      const next = await readData<OfficialDashboardData>(await apiFetchPrefetched("/baljuora/admin/sales/official", { silent: true }));
      if (id === seq.current) setData(next);
    } catch (failure) {
      if (id === seq.current) setError(failure instanceof Error ? failure.message : "발주오라 대시보드 숫자를 불러오지 못했어요.");
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, []);
  useEffect(() => { if (enabled) void reload(); }, [reload, stamp, enabled]);
  return { data, error, loading, reload };
}
export type OfficialDashboardState = ReturnType<typeof useOfficialDashboard>;

// ── 부분별 계산 ─────────────────────────────────────────────────────

function recentModel(data: Available) {
  const recentOurs = data.recentOurs;
  const oursByKey = new Map<string, number>((recentOurs?.byStatus ?? []).map((item) => [item.status, item.lines]));
  if (recentOurs) oursByKey.set("total", recentOurs.total);
  const officialItems = data.view.recentOrders?.items ?? [];
  const officialByKey = new Map(officialItems.map((item) => [item.key, item.count]));
  // 발주오라 숫자가 없으면(예전 기록) DB센터 주문 줄로 센 숫자만
  const tiles = FLOW_KEYS
    .map((key) => ({ key, label: FLOW_LABELS[key], official: officialByKey.get(key) ?? null, ours: oursByKey.get(key) ?? null }))
    .filter((tile) => tile.official !== null || (officialItems.length === 0 && tile.ours !== null));
  const cs = CS_KEYS.map((key) => ({ key, label: key === "cancelled" ? "취소" : key === "returned" ? "반품" : "교환", value: officialByKey.get(key) ?? null })).filter((tile) => tile.value !== null);
  return {
    tiles,
    cs,
    csLines: recentOurs?.csLines,
    from: recentOurs?.from ?? addDays(data.today, -6),
    to: recentOurs?.to ?? data.today,
    since: recentOurs?.since ?? null
  };
}
type RecentModel = ReturnType<typeof recentModel>;

type Kpi = { key: KpiKey; label: string; official: Num; ours: Num; unit?: "건"; sub?: { label: string; official: Num; ours: Num } };
type StatementLine = { key: string; label: string; official: Num; ours: Num; sign?: "+" | "−"; note?: string };
type BreakdownGroup = { key: "sales" | "purchase"; title: string; lines: StatementLine[] };

/** 기간별 매출 큰 숫자 카드: 주문건수(취소·반품건수) · 실매출 · 실매입 · 마진 */
function periodKpis(row: PeriodRow): Kpi[] {
  const ours = row.ours;
  const kpis: Kpi[] = [];
  if (has(row.orders)) kpis.push({ key: "orders", label: "주문건수", official: row.orders, ours: ours.orders, unit: "건", sub: has(row.cs) ? { label: "취소·반품", official: row.cs, ours: ours.csLines } : undefined });
  else if (has(row.cs)) kpis.push({ key: "orders", label: "취소·반품건수", official: row.cs, ours: ours.csLines, unit: "건" });
  kpis.push(
    { key: "sales", label: "실매출", official: row.sales, ours: ours.sales },
    { key: "purchase", label: "실매입", official: row.purchase, ours: ours.purchase },
    { key: "margin", label: "마진", official: row.margin, ours: ours.margin }
  );
  return kpis;
}

/** 실매출·실매입 내역(발주오라 월별 통계와 같은 줄, 발주오라가 주지 않은 칸은 뺌) */
function breakdownGroups(row: PeriodRow): BreakdownGroup[] {
  const ours = row.ours;
  const sales: StatementLine[] = [
    { key: "gross", label: "매출", official: row.gross, ours: ours.gross },
    { key: "shipping", label: "배송비", official: row.shipping, ours: ours.shipping, sign: "+" },
    { key: "csAmount", label: "취소·반품", official: row.csAmount, ours: ours.csAmount, sign: "−" },
    ...(row.voucher ? [{ key: "voucher", label: "매출전표", official: row.voucher, ours: null, note: "발주오라 전표 · DB센터에 그대로 더함" }] : [])
  ];
  const purchase: StatementLine[] = [
    { key: "purchaseGross", label: "매입", official: row.purchaseGross, ours: ours.purchaseGross },
    { key: "purchaseShipping", label: "매입 배송비", official: row.purchaseShipping, ours: ours.purchaseShipping, sign: "+" },
    { key: "purchaseCs", label: "매입 취소·반품", official: row.purchaseCs, ours: ours.purchaseCs, sign: "−" },
    ...(row.purchaseVoucher ? [{ key: "purchaseVoucher", label: "매입전표", official: row.purchaseVoucher, ours: null, note: "발주오라 전표 · DB센터에 그대로 더함" }] : [])
  ];
  const groups: BreakdownGroup[] = [
    { key: "sales", title: "실매출 내역", lines: sales.filter((line) => has(line.official)) },
    { key: "purchase", title: "실매입 내역", lines: purchase.filter((line) => has(line.official)) }
  ];
  return groups.filter((group) => group.lines.length > 0);
}

function periodLines(row: PeriodRow): Array<{ official: Num; ours: Num }> {
  const kpis = periodKpis(row);
  return [...kpis, ...kpis.flatMap((kpi) => (kpi.sub ? [kpi.sub] : [])), ...breakdownGroups(row).flatMap((group) => group.lines)];
}

function periodVerdict(row: PeriodRow): Verdict {
  const verdicts = periodLines(row).map((line) => verdictOf(line.official, line.ours)).filter(Boolean);
  if (verdicts.length === 0) return null;
  return verdicts.includes("diff") ? "diff" : "same";
}

/** 부분마다 발주오라 ↔ DB센터 칸별 같음/다름 */
function partVerdicts(data: Available, part: OfficialPart): Verdict[] {
  if (part === "recent") return recentModel(data).tiles.map((tile) => verdictOf(tile.official, tile.ours));
  if (part === "periods") return data.ours.periods.flatMap((row) => periodLines(row).map((line) => verdictOf(line.official, line.ours)));
  if (part === "sellers") return data.ours.sellers.flatMap((row) => [verdictOf(row.orders, row.ours ? row.ours.orders : 0), verdictOf(row.amount, row.ours ? row.ours.amount : 0)]);
  return data.ours.products.flatMap((row) => [verdictOf(row.quantity ?? row.orders, row.ours ? (row.quantity === null ? row.ours.orders : row.ours.quantity) : 0), verdictOf(row.amount, row.ours ? row.ours.amount : 0)]);
}

function partRead(data: Available, part: OfficialPart) {
  if (part === "recent") return recentModel(data).tiles.length > 0;
  if (part === "periods") return data.ours.periods.length > 0;
  if (part === "sellers") return Boolean(data.view.topSellers);
  return Boolean(data.view.topProducts);
}

function unreadText(data: Available, part: OfficialPart) {
  const errors = data.view.errors.filter((item) => item.endpoint === PART_ENDPOINTS[part]);
  const failed = errors.length > 0 ? ` 발주오라 응답 오류 ${errors.length}건(${errors.map((item) => item.status || "연결").join(", ")}).` : "";
  return `${PART_NAMES[part]}은(는) 발주오라 응답을 아직 읽지 못했어요.${failed} 다음 주문 동기화 때 다시 읽어요.`;
}

// ── 그리는 조각 ─────────────────────────────────────────────────────

function StatusChip({ verdicts }: { verdicts: Verdict[] }) {
  const known = verdicts.filter(Boolean);
  if (known.length === 0) return null;
  const diff = known.filter((item) => item === "diff").length;
  return (
    <span className={`bod-status ${diff === 0 ? "is-same" : "is-diff"}`}>
      {diff === 0 ? <><CheckCircle2 size={14} aria-hidden="true" /> DB센터와 모두 같음 · {count(known.length)}칸</> : <><AlertTriangle size={14} aria-hidden="true" /> {count(diff)}칸이 DB센터와 달라요 · {count(known.length)}칸 중</>}
    </span>
  );
}

function RefreshButton({ loading, onClick, label = "다시 불러오기" }: { loading: boolean; onClick: () => void; label?: string }) {
  return <button type="button" className="bod-refresh" onClick={onClick} disabled={loading} aria-label={label} title="다시 불러오기"><RefreshCw size={15} className={loading ? "is-spinning" : undefined} /></button>;
}

/** 최근 7일간 주문 현황: 누르면 그 상태의 주문 목록 */
function RecentTiles({ model, onOpen }: { model: RecentModel; onOpen: (tab: SalesOrderTab) => void }) {
  return (
    <>
      <div className="bod-tiles">
        {model.tiles.map((tile) => (
          <button key={tile.key} type="button" className={`bod-tile is-${tile.key}${tile.key === "total" ? " is-total" : ""}`} onClick={() => onOpen(salesOrderTabFor(tile.key))} title={`${tile.label} 주문 목록 보기`}>
            <span className="bod-tile-icon"><BodIcon name={FLOW_ICONS[tile.key]} size={tile.key === "total" ? 22 : 18} /></span>
            <em>{tile.label}</em>
            <b>{count(tile.official ?? tile.ours ?? 0)}</b>
            {tile.official !== null ? <Check official={tile.official} ours={tile.ours} /> : <span className="bod-check is-muted">DB센터</span>}
            <ChevronRight size={14} className="bod-tile-go" aria-hidden="true" />
          </button>
        ))}
      </div>
      {(model.cs.length > 0 || (model.csLines ?? 0) > 0) && (
        <div className="bod-cs">
          <span className="bod-cs-title">취소·반품·교환 접수</span>
          {model.cs.map((tile) => (
            <button key={tile.key} type="button" className={`bod-cs-chip is-${tile.key}`} onClick={() => onOpen("cs")} title="취소·반품 처리된 주문 목록 보기">
              <BodIcon name={CS_ICONS[tile.key]} size={15} />{tile.label}<b>{count(tile.value ?? 0)}</b>
            </button>
          ))}
          {model.csLines !== undefined && <span className="bod-cs-ours">DB센터 취소·반품 처리 {count(model.csLines)}줄</span>}
        </div>
      )}
    </>
  );
}

/** 기간별 매출: 큰 숫자 카드(주문건수·실매출·실매입·마진) + 실매출·실매입 내역 */
function Statement({ row }: { row: PeriodRow }) {
  const kpis = periodKpis(row);
  const groups = breakdownGroups(row);
  return (
    <div className="bod-stmt" role="tabpanel" aria-label={`${row.label} 매출`}>
      <div className="bod-kpis">
        {kpis.map((kpi) => (
          <div key={kpi.key} className={`bod-kpi is-${kpi.key}`}>
            <span className="bod-kpi-icon"><BodIcon name={KPI_ICONS[kpi.key]} size={18} /></span>
            <em>{kpi.label}</em>
            <b>{amountText(kpi.official)}{kpi.unit ?? ""}</b>
            <Check official={kpi.official} ours={kpi.ours} />
            {kpi.sub && (
              <small className="bod-kpi-sub">
                {kpi.sub.label} <b>{amountText(kpi.sub.official)}건</b>
                <Check official={kpi.sub.official} ours={kpi.sub.ours} short />
              </small>
            )}
          </div>
        ))}
      </div>
      {groups.length > 0 && (
        <div className="bod-breakdown">
          {groups.map((group) => (
            <div key={group.key} className={`bod-breakdown-card is-${group.key}`}>
              <h4>{group.title}</h4>
              <dl>
                {group.lines.map((line) => (
                  <div key={line.key} className="bod-stmt-row">
                    <dt>{line.sign && <i aria-hidden="true">{line.sign}</i>}{line.label}{line.note && <small>{line.note}</small>}</dt>
                    <dd>
                      <b>{line.sign === "−" && line.official ? "−" : ""}{amountText(line.official)}</b>
                      <Check official={line.official} ours={line.ours} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 기간 탭 + 고른 기간의 정확한 날짜 + 숫자 카드·내역 */
function PeriodsView({ data }: { data: Available }) {
  const [periodKey, setPeriodKey] = useState<DashboardPeriodKey | null>(null);
  const periods = data.ours.periods;
  const selectedKey = periodKey && periods.some((row) => row.key === periodKey) ? periodKey : periods.find((row) => row.key === "thisMonth")?.key ?? periods[0]?.key ?? null;
  const selected = periods.find((row) => row.key === selectedKey) ?? null;
  if (!selected) return null;
  // 고른 기간의 정확한 날짜(이번달·저번달은 1일 ~ 마지막 날). 날짜는 발주오라 숫자를 읽은 날(data.today) 기준이라, 그날이 오늘이 아니면 알려 줍니다.
  const range = dashboardPeriodRange(selected.key, data.today);
  const stale = data.today !== seoulDateKey();
  // 취소·반품 금액이 다르고 그 기간 줄을 예전 동기화로만 받았으면(발주오라 취소·반품 요청 금액 없음) 다음 주문 동기화 때 맞춘다고 알려 줍니다.
  const coverage = data.csCoverage?.[selected.key];
  const csDiff = verdictOf(selected.csAmount, selected.ours.csAmount) === "diff" || verdictOf(selected.purchaseCs, selected.ours.purchaseCs) === "diff";
  const csNote = coverage && coverage.lines > 0 && coverage.exact < coverage.lines && csDiff
    ? "취소·반품 금액은 다음 주문 동기화 때 발주오라 금액(배송비 환불·회수비 포함)을 그대로 가져와 맞춰요."
    : null;
  return (
    <div className="bod-periods-view">
      <div className="bod-period-tabs" role="tablist" aria-label="기간">
        {PERIOD_ORDER.map((key) => periods.find((row) => row.key === key)).filter((row): row is PeriodRow => Boolean(row)).map((row) => {
          const verdict = periodVerdict(row);
          return (
            <button key={row.key} type="button" role="tab" aria-selected={row.key === selectedKey} className={`bod-period-tab${row.key === selectedKey ? " is-active" : ""}`} onClick={() => setPeriodKey(row.key)}>
              {row.label}
              {verdict && <><i className={`bod-dot is-${verdict}`} aria-hidden="true" /><span className="sr-only">{verdict === "same" ? "DB센터와 같음" : "DB센터와 다른 칸 있음"}</span></>}
            </button>
          );
        })}
      </div>
      {range && (
        <p className="bod-period-range">
          <CalendarDays size={14} aria-hidden="true" />
          <b>{koreanRange(range.from, range.to, { year: true })}</b>
          {stale && <span>발주오라 숫자를 읽은 날({koreanDate(data.today)}) 기준</span>}
        </p>
      )}
      <Statement row={selected} />
      {csNote && <p className="bod-cs-note"><AlertTriangle size={13} aria-hidden="true" /> {csNote}</p>}
    </div>
  );
}

/** 순위 번호: 1~3등은 금·은·동 색 번호(2026-12-06 3D 메달 → 2D) */
function Rank({ index }: { index: number }) {
  return <span className={`bod-no${index < 3 ? ` is-top is-${index + 1}` : ""}`} aria-label={`${index + 1}위`}>{index + 1}</span>;
}

/** 1등 금액 대비 막대 */
function Share({ value, max }: { value: Num; max: number }) {
  const percent = max > 0 && value && value > 0 ? Math.max(4, Math.min(100, Math.round((value / max) * 100))) : 0;
  return <span className="bod-share" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>;
}

function SellersList({ data, limit }: { data: Available; limit: number }) {
  const rows = data.ours.sellers.slice(0, limit);
  if (rows.length === 0) return <p className="bod-empty">이 기간 발주오라 매출처 TOP에 매출처가 없어요.</p>;
  const max = Math.max(0, ...rows.map((row) => row.amount ?? 0));
  return (
    <ol className="bod-rank">
      {rows.map((row, index) => (
        <li key={`${row.name}-${index}`} className={index < 3 ? `is-top is-top-${index + 1}` : undefined}>
          <Rank index={index} />
          <div className="bod-rank-body">
            <strong>{row.name}</strong>
            <div className="bod-rank-nums">
              <span className="bod-num"><em>주문</em><b>{row.orders === null ? "-" : `${count(row.orders)}건`}</b><Check official={row.orders} ours={row.ours ? row.ours.orders : 0} /></span>
              <span className="bod-num is-amount"><b>{amountText(row.amount)}</b><Check official={row.amount} ours={row.ours ? row.ours.amount : 0} /></span>
            </div>
            <Share value={row.amount} max={max} />
          </div>
        </li>
      ))}
    </ol>
  );
}

function ProductsList({ data, limit }: { data: Available; limit: number }) {
  const rows = data.ours.products.slice(0, limit);
  if (rows.length === 0) return <p className="bod-empty">이 기간 발주오라 상품별 매출에 상품이 없어요.</p>;
  const max = Math.max(0, ...rows.map((row) => row.amount ?? 0));
  return (
    <ol className="bod-rank is-products">
      {rows.map((row, index) => {
        const byOrders = row.quantity === null && row.orders !== undefined && row.orders !== null;
        const officialSmall = byOrders ? row.orders ?? null : row.quantity;
        const oursSmall = row.ours ? (byOrders ? row.ours.orders : row.ours.quantity) : 0;
        return (
          <li key={`${row.name}-${index}`} className={index < 3 ? `is-top is-top-${index + 1}` : undefined}>
            <Rank index={index} />
            <SalesThumb src={row.imageUrl} size={40} />
            <div className="bod-rank-body">
              <strong>{row.name}</strong>
              <div className="bod-rank-nums">
                <span className="bod-num"><em>{byOrders ? "주문" : "판매량"}</em><b>{officialSmall === null ? "-" : `${count(officialSmall)}${byOrders ? "건" : ""}`}</b><Check official={officialSmall} ours={oursSmall} /></span>
                <span className="bod-num is-amount"><b>{amountText(row.amount)}</b><Check official={row.amount} ours={row.ours ? row.ours.amount : 0} /></span>
              </div>
              <Share value={row.amount} max={max} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function BasisDetails({ data }: { data: Available }) {
  return (
    <details className="bod-basis">
      <summary>DB센터 계산 기준 · ✓ = DB센터 계산과 같음, 주황 = 다름</summary>
      <p className="bod-basis-text">DB센터 계산 기준: {data.basisText}{data.calibration ? ` · 발주오라 숫자 ${count(data.calibration.total)}개 중 ${count(data.calibration.score)}개와 같은 기준으로 맞춤(${formatDateTime(data.calibration.at)})` : ""}. 주황 칸이 남으면 운영 홈 주문 동기화를 한 번 더 눌러 주세요(그날 새 주문·취소까지 다시 읽어 맞춰요).</p>
      {(data.csRuleText || data.recentText) && <p className="bod-basis-text">{data.csRuleText ? `취소·반품 금액: ${data.csRuleText}` : ""}{data.csRuleText && data.recentText ? " · " : ""}{data.recentText ? `최근 7일: ${data.recentText}` : ""} — 주문 동기화 때마다 발주오라 숫자와 가장 많이 같은 규칙으로 다시 골라요.</p>}
      {data.productCountText && <p className="bod-basis-text">상품별 매출 '주문' 숫자: {data.productCountText} — 발주오라 상품별 매출과 같은 방식이에요.</p>}
    </details>
  );
}

// ── 판매 현황 화면: 한 칸에 모두 ────────────────────────────────────

/** 발주오라 대시보드 숫자 칸(판매 현황 화면). stamp가 바뀌면(주문 동기화가 끝남) 다시 불러옵니다. */
// icon: 다른 화면에서 3D 아이콘을 넘겨 줄 수 있습니다(없으면 예전 아이콘). 운영 홈은 2026-12-02부터 부분별 칸(OfficialPartWidget).
export function BaljuoraOfficialPanel({ stamp = 0, compact = false, icon }: { stamp?: number; compact?: boolean; icon?: ReactNode }) {
  const { data, error, loading, reload } = useOfficialDashboard(stamp);
  const [ordersTab, setOrdersTab] = useState<SalesOrderTab | null>(null);
  const closeOrders = useCallback(() => setOrdersTab(null), []);
  const verdicts = useMemo(() => (data?.available ? OFFICIAL_PARTS.flatMap((part) => partVerdicts(data, part)) : []), [data]);

  const head = (
    <div className="bod-head">
      {icon ?? <span className="bod-head-icon"><LayoutDashboard size={18} aria-hidden="true" /></span>}
      <div className="bod-head-text">
        <h2>발주오라 대시보드</h2>
        <p>{data?.available ? `${formatDateTime(data.view.at)} 업데이트 · 주문 동기화 때 발주오라에서 그대로 읽음` : "주문 동기화 때 발주오라 대시보드 숫자를 그대로 읽어 와요"}</p>
        <StatusChip verdicts={verdicts} />
      </div>
      <RefreshButton loading={loading} onClick={() => void reload()} />
    </div>
  );

  if (error && !data) return <section className="admin-card bod-panel">{head}<p className="bod-empty"><AlertTriangle size={15} aria-hidden="true" /> {error}</p></section>;
  if (!data) return <section className="admin-card bod-panel">{head}<p className="bod-empty">불러오는 중…</p></section>;
  if (!data.available) {
    return (
      <section className="admin-card bod-panel">
        {head}
        <p className="bod-empty">운영 홈 <b>주문 동기화</b>를 한 번 누르면 발주오라 대시보드의 최근 7일 주문 현황·기간별 매출·매출처 TOP 5·상품별 매출이 여기 그대로 보이고, DB센터 숫자와 칸마다 맞춰 봐요.</p>
        <p className="bod-basis-text">DB센터 계산 기준: {data.basisText}</p>
      </section>
    );
  }
  const { view } = data;
  const recent = recentModel(data);
  const hasPeriods = data.ours.periods.length > 0;
  const unread = [
    !view.recentOrders && "최근 7일간 주문 현황",
    !view.periods && "기간별 매출",
    !view.topSellers && "매출처 TOP",
    !view.topProducts && "상품별 매출"
  ].filter(Boolean) as string[];
  const limit = compact ? 5 : 10;
  return (
    <section className={`admin-card bod-panel${loading ? " is-loading" : ""}`}>
      {head}
      {recent.tiles.length > 0 && (
        <div className="bod-section bod-recent" aria-label="최근 7일간 주문 현황">
          <div className="bod-section-head">
            <h3>최근 7일간 주문 현황</h3>
            <small>{koreanRange(recent.from, recent.to)} · 누르면 주문 목록</small>
          </div>
          <RecentTiles model={recent} onOpen={setOrdersTab} />
        </div>
      )}
      <div className={`bod-grid is-n${[hasPeriods, view.topSellers, view.topProducts].filter(Boolean).length}${compact ? " is-compact" : ""}`}>
        {hasPeriods && (
          <div className="bod-block bod-periods">
            <div className="bod-section-head">
              <h3>기간별 매출</h3>
              <small>주문일자 기준 · 배송비 포함</small>
            </div>
            <PeriodsView data={data} />
          </div>
        )}
        {view.topSellers && (
          <div className="bod-block bod-sellers">
            <div className="bod-section-head">
              <h3>매출처 TOP {view.topSellers.rows.length}</h3>
              <small>{rankRangeText(view.topSellers.period)} · 실매출(배송비 포함)</small>
            </div>
            <SellersList data={data} limit={limit} />
          </div>
        )}
        {view.topProducts && (
          <div className="bod-block bod-products">
            <div className="bod-section-head">
              <h3>상품별 매출</h3>
              <small>{rankRangeText(view.topProducts.period)} · 실매출(배송비 포함)</small>
            </div>
            <ProductsList data={data} limit={limit} />
          </div>
        )}
      </div>
      {(unread.length > 0 || view.errors.length > 0) && (
        <p className="bod-warn"><AlertTriangle size={14} aria-hidden="true" /> {unread.length > 0 ? `${unread.join("·")}은(는) 발주오라 응답을 아직 읽지 못했어요.` : ""}{view.errors.length > 0 ? ` 발주오라 응답 오류 ${view.errors.length}건(${view.errors.map((item) => item.status || "연결").join(", ")}).` : ""} 다음 주문 동기화 때 다시 읽어요.</p>
      )}
      <BasisDetails data={data} />
      {ordersTab && <SalesOrdersModal from={recent.from} to={recent.to} since={recent.since} initialTab={ordersTab} onClose={closeOrders} />}
    </section>
  );
}

// ── 운영 홈: 부분마다 따로 칸 ───────────────────────────────────────

function partSubtitle(part: OfficialPart, data: Available | null, recent: RecentModel | null) {
  if (part === "recent") return recent ? `${koreanRange(recent.from, recent.to)} · 누르면 주문 목록` : "발주오라 대시보드 · 누르면 주문 목록";
  if (part === "periods") return "주문일자 기준 · 배송비 포함 (발주오라 월별 통계)";
  const rank = part === "sellers" ? data?.view.topSellers : data?.view.topProducts;
  return rank ? `${rankRangeText(rank.period)} · 실매출(배송비 포함)` : "실매출(배송비 포함)";
}

/**
 * 운영 홈 칸 하나 = 발주오라 대시보드의 한 부분(2026-12-02 두 번째 요청 "3개로 쪼개서 각각 화면 편집할 수 있게").
 * 숫자는 운영 홈이 한 번 불러온 state(useOfficialDashboard)를 칸끼리 나눠 쓰고, 칸마다 같음/다름 알약과 다시 불러오기 버튼이 있습니다.
 */
export function OfficialPartWidget({ part, state, icon }: { part: OfficialPart; state: OfficialDashboardState; icon?: ReactNode }) {
  const { data, error, loading, reload } = state;
  const [ordersTab, setOrdersTab] = useState<SalesOrderTab | null>(null);
  const closeOrders = useCallback(() => setOrdersTab(null), []);
  const available = data?.available ? data : null;
  const recent = useMemo(() => (available && part === "recent" ? recentModel(available) : null), [available, part]);
  const verdicts = useMemo(() => (available ? partVerdicts(available, part) : []), [available, part]);
  const view = available?.view ?? null;
  const title = part === "sellers" && view?.topSellers ? `매출처 TOP ${view.topSellers.rows.length}` : PART_NAMES[part];

  let body: ReactNode;
  if (error && !data) body = <p className="bod-empty"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>;
  else if (!data) body = <p className="bod-empty">불러오는 중…</p>;
  else if (!available) body = <p className="bod-empty">운영 홈 <b>주문 동기화</b>를 한 번 누르면 발주오라 대시보드의 {PART_NAMES[part]} 숫자가 여기 그대로 보이고, DB센터 숫자와 칸마다 맞춰 봐요.</p>;
  else if (!partRead(available, part)) body = <p className="bod-empty"><AlertTriangle size={15} aria-hidden="true" /> {unreadText(available, part)}</p>;
  else if (part === "recent" && recent) body = <RecentTiles model={recent} onOpen={setOrdersTab} />;
  else if (part === "periods") body = <><PeriodsView data={available} /><BasisDetails data={available} /></>;
  else if (part === "sellers") body = <SellersList data={available} limit={5} />;
  else body = <ProductsList data={available} limit={5} />;

  return (
    <section className={`admin-card bod-panel bod-widget is-${part}${loading ? " is-loading" : ""}`}>
      <div className="bod-head">
        {icon ?? <span className="bod-head-icon"><LayoutDashboard size={18} aria-hidden="true" /></span>}
        <div className="bod-head-text">
          <h2>{title}</h2>
          <p>{partSubtitle(part, available, recent)}</p>
        </div>
        <RefreshButton loading={loading} onClick={() => void reload()} label={`${title} 다시 불러오기`} />
        {/* 같음/다름 알약 · 업데이트 시각: 넓으면 제목 아래, 좁은 휴대폰이면 칸 폭 전체 한 줄(baljuora-official.css) */}
        {(view || verdicts.some(Boolean)) && (
          <div className="bod-meta">
            <StatusChip verdicts={verdicts} />
            {view && <small className="bod-updated">발주오라 {formatDateTime(view.at)} 업데이트</small>}
          </div>
        )}
      </div>
      {body}
      {ordersTab && recent && <SalesOrdersModal from={recent.from} to={recent.to} since={recent.since} initialTab={ordersTab} onClose={closeOrders} />}
    </section>
  );
}
