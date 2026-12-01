// 발주오라 대시보드 숫자(2026-11-27 관리자 신고 "주문 동기화를 최신으로 했는데 나도건강 금액이 발주오라 대시보드와 다르다 — 발주오라 102건
// 4,257,500 · DB센터 110건 385만원. 주문 동기화를 누르면 대시보드의 최근 7일 주문 현황·기간별 매출·매출처 TOP 5·상품별 매출까지 똑같이"):
// 마지막 주문 동기화 때 책갈피(1.11.0)가 읽은 발주오라 대시보드 숫자를 보여 주고, 칸마다 같은 기준으로 계산한 DB센터 숫자가 같으면 ✓,
// 다르면 "DB센터 …"를 주황으로 붙입니다. 운영 홈 칸 '발주오라 대시보드'와 판매 현황 화면이 함께 씁니다.
// 2026-11-29 다시 그림(관리자 신고 "휴대폰에서 기간별 매출 표의 마진 칸이 잘리고 DB센터 숫자가 넘친다 — 깔끔하게, 7일 주문 현황을 누르면 어떤 상품이
// 누구한테 어떻게 배송되는지"): 기간별 매출은 기간 탭 + 발주오라 월별 통계와 같은 줄(주문건수·취소/반품건수·매출·배송비·취소/반품·실매출·매입…·마진),
// 최근 7일 주문 현황은 누르면 그 상태의 주문 목록 팝업(SalesOrdersModal)이 열리는 칸, 매출처·상품 TOP은 이름 줄 + 숫자 줄로 — 360px까지 가로 넘침 없음.
// 2026-12-02 관리자 요청 "너무 밋밋해 — 조금 더 3D 느낌으로 깔끔하게": 상태 칸마다 색 + 운영 홈과 같은 3D 그림(public/assets/icons3d),
// 입체 카드·알약(baljuora-official.css). 숫자·누르는 곳·✓ 규칙은 그대로.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronRight, LayoutDashboard, RefreshCw } from "lucide-react";
import type { BaljuoraDashboardView, DashboardCompare, DashboardPeriodKey, OfficialRankPeriod, SalesBasis } from "@repo/shared/baljuora-dashboard";
import { addDays, seoulDateKey } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { dashboardPeriodRange, displayRange, koreanDate, koreanRange } from "@/lib/date-range-text";
import { formatDateTime, readData } from "./sales-admin-shared";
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

type PeriodRow = DashboardCompare["periods"][number];
type Verdict = "same" | "diff" | null;

const count = (value: number) => value.toLocaleString("ko-KR");
const FLOW_KEYS = ["total", "pending", "accepted", "purchased", "preparing", "shipping", "delivered"] as const;
const CS_KEYS = ["cancelled", "returned", "exchanged"] as const;
const FLOW_LABELS: Record<(typeof FLOW_KEYS)[number], string> = { total: "전체주문", pending: "주문대기", accepted: "주문접수", purchased: "발주완료", preparing: "배송준비중", shipping: "배송중", delivered: "배송완료" };
// 상태 칸 3D 그림(운영 홈 칸과 같은 Fluent Emoji 3D — public/assets/icons3d/LICENSE.txt)
export const FLOW_ICONS: Record<(typeof FLOW_KEYS)[number], string> = { total: "shopping-cart", pending: "hourglass", accepted: "inbox-tray", purchased: "memo", preparing: "package", shipping: "delivery-truck", delivered: "house-garden" };
export const CS_ICONS: Record<(typeof CS_KEYS)[number], string> = { cancelled: "cross-mark", returned: "return-arrow", exchanged: "repeat" };

function Icon3d({ name, size }: { name: string; size: number }) {
  return <img className="bod-3d" src={`/assets/icons3d/${name}.webp`} alt="" width={size} height={size} loading="lazy" decoding="async" draggable={false} aria-hidden="true" />;
}
const PERIOD_ORDER: DashboardPeriodKey[] = ["today", "yesterday", "thisMonth", "lastMonth"];

function verdictOf(official: number | null | undefined, ours: number | null | undefined): Verdict {
  if (official === null || official === undefined || ours === null || ours === undefined) return null;
  return official === ours ? "same" : "diff";
}

function Check({ official, ours, short = false }: { official: number | null | undefined; ours: number | null | undefined; short?: boolean }) {
  const verdict = verdictOf(official, ours);
  if (verdict === null) return null;
  if (verdict === "same") return <span className="bod-check is-same" title="DB센터 계산과 같아요"><CheckCircle2 size={13} aria-hidden="true" /><span className="sr-only">DB센터와 같음</span></span>;
  return <span className="bod-check is-diff" title="DB센터 계산이 달라요">{short ? "DB " : "DB센터 "}{count(ours as number)}</span>;
}

function amountText(value: number | null | undefined) {
  return value === null || value === undefined ? "-" : value.toLocaleString("ko-KR");
}

// 2026-12-02 관리자 요청 "이번달이면 12월 1일 ~ 12월 31일처럼 정확하게": 매출처 TOP·상품별 매출 기간 글자
function rankRangeText(period: OfficialRankPeriod) {
  const range = displayRange(period.key, period.from, period.to);
  return koreanRange(range.from, range.to, { year: true });
}

type StatementLine = { key: string; label: string; official: number | null | undefined; ours: number | null | undefined; tone: "count" | "sub" | "total" | "margin"; sign?: "+" | "−"; unit?: "건"; note?: string };

/** 발주오라 월별 통계와 같은 줄(발주오라가 주지 않은 칸은 뺌) */
function statementGroups(row: PeriodRow): StatementLine[][] {
  const ours = row.ours;
  const has = (value: number | null | undefined) => value !== undefined && value !== null;
  const orders: StatementLine[] = [
    { key: "orders", label: "주문건수", official: row.orders, ours: ours.orders, tone: "count", unit: "건" },
    { key: "cs", label: "취소·반품건수", official: row.cs, ours: ours.csLines, tone: "sub", unit: "건" }
  ].filter((line) => has(line.official)) as StatementLine[];
  const sales: StatementLine[] = [
    { key: "gross", label: "매출", official: row.gross, ours: ours.gross, tone: "sub" },
    { key: "shipping", label: "배송비", official: row.shipping, ours: ours.shipping, tone: "sub", sign: "+" },
    { key: "csAmount", label: "취소·반품", official: row.csAmount, ours: ours.csAmount, tone: "sub", sign: "−" },
    ...(row.voucher ? [{ key: "voucher", label: "매출전표", official: row.voucher, ours: null, tone: "sub", note: "발주오라 전표 · DB센터에 그대로 더함" } as StatementLine] : [])
  ].filter((line) => has(line.official)) as StatementLine[];
  sales.push({ key: "sales", label: "실매출", official: row.sales, ours: ours.sales, tone: "total" });
  const purchase: StatementLine[] = [
    { key: "purchaseGross", label: "매입", official: row.purchaseGross, ours: ours.purchaseGross, tone: "sub" },
    { key: "purchaseShipping", label: "매입 배송비", official: row.purchaseShipping, ours: ours.purchaseShipping, tone: "sub", sign: "+" },
    { key: "purchaseCs", label: "매입 취소·반품", official: row.purchaseCs, ours: ours.purchaseCs, tone: "sub", sign: "−" },
    ...(row.purchaseVoucher ? [{ key: "purchaseVoucher", label: "매입전표", official: row.purchaseVoucher, ours: null, tone: "sub", note: "발주오라 전표 · DB센터에 그대로 더함" } as StatementLine] : [])
  ].filter((line) => has(line.official)) as StatementLine[];
  purchase.push({ key: "purchase", label: "실매입", official: row.purchase, ours: ours.purchase, tone: "total" });
  const margin: StatementLine[] = [{ key: "margin", label: "마진", official: row.margin, ours: ours.margin, tone: "margin" }];
  return [orders, sales, purchase, margin].filter((group) => group.length > 0);
}

function periodVerdict(row: PeriodRow): Verdict {
  const verdicts = statementGroups(row).flat().map((line) => verdictOf(line.official, line.ours)).filter(Boolean);
  if (verdicts.length === 0) return null;
  return verdicts.includes("diff") ? "diff" : "same";
}

function Statement({ row }: { row: PeriodRow }) {
  return (
    <div className="bod-stmt" role="tabpanel" aria-label={`${row.label} 매출`}>
      {statementGroups(row).map((group, index) => (
        <dl key={index} className="bod-stmt-group">
          {group.map((line) => (
            <div key={line.key} className={`bod-stmt-row is-${line.tone}`}>
              <dt>{line.sign && <i aria-hidden="true">{line.sign}</i>}{line.label}{line.note && <small>{line.note}</small>}</dt>
              <dd>
                <b>{line.sign === "−" && line.official ? "−" : ""}{amountText(line.official)}{line.unit ?? ""}</b>
                <Check official={line.official} ours={line.ours} />
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  );
}

/** 발주오라 대시보드 숫자 칸. stamp가 바뀌면(주문 동기화가 끝남) 다시 불러옵니다. */
// icon: 운영 홈 칸에서는 다른 칸과 같은 3D 아이콘(AdminHomeBoard HomeIcon)을 넘겨 줍니다(판매 현황 화면은 예전 아이콘).
export function BaljuoraOfficialPanel({ stamp = 0, compact = false, icon }: { stamp?: number; compact?: boolean; icon?: ReactNode }) {
  const [data, setData] = useState<OfficialDashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [periodKey, setPeriodKey] = useState<DashboardPeriodKey | null>(null);
  const [ordersTab, setOrdersTab] = useState<SalesOrderTab | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await readData<OfficialDashboardData>(await apiFetch("/baljuora/admin/sales/official", { silent: true })));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "발주오라 대시보드 숫자를 불러오지 못했어요.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load, stamp]);
  const closeOrders = useCallback(() => setOrdersTab(null), []);

  const summary = useMemo(() => {
    if (!data?.available) return null;
    const verdicts: Verdict[] = [];
    const recentOurs = data.recentOurs;
    const oursByKey = new Map<string, number>((recentOurs?.byStatus ?? []).map((item) => [item.status, item.lines]));
    if (recentOurs) oursByKey.set("total", recentOurs.total);
    for (const item of data.view.recentOrders?.items ?? []) if ((FLOW_KEYS as readonly string[]).includes(item.key)) verdicts.push(verdictOf(item.count, oursByKey.get(item.key)));
    for (const row of data.ours.periods) for (const line of statementGroups(row).flat()) verdicts.push(verdictOf(line.official, line.ours));
    for (const row of data.ours.sellers) verdicts.push(verdictOf(row.orders, row.ours ? row.ours.orders : 0), verdictOf(row.amount, row.ours ? row.ours.amount : 0));
    for (const row of data.ours.products) verdicts.push(verdictOf(row.quantity ?? row.orders, row.ours ? (row.quantity === null ? row.ours.orders : row.ours.quantity) : 0), verdictOf(row.amount, row.ours ? row.ours.amount : 0));
    const known = verdicts.filter(Boolean);
    return { oursByKey, total: known.length, diff: known.filter((item) => item === "diff").length };
  }, [data]);

  const head = (
    <div className="bod-head">
      {icon ?? <span className="bod-head-icon"><LayoutDashboard size={18} aria-hidden="true" /></span>}
      <div className="bod-head-text">
        <h2>발주오라 대시보드</h2>
        <p>{data?.available ? `${formatDateTime(data.view.at)} 업데이트 · 주문 동기화 때 발주오라에서 그대로 읽음` : "주문 동기화 때 발주오라 대시보드 숫자를 그대로 읽어 와요"}</p>
        {summary && summary.total > 0 && (
          <span className={`bod-status ${summary.diff === 0 ? "is-same" : "is-diff"}`}>
            {summary.diff === 0 ? <><CheckCircle2 size={14} aria-hidden="true" /> DB센터와 모두 같음 · {count(summary.total)}칸</> : <><AlertTriangle size={14} aria-hidden="true" /> {count(summary.diff)}칸이 DB센터와 달라요 · {count(summary.total)}칸 중</>}
          </span>
        )}
      </div>
      <button type="button" className="bod-refresh" onClick={() => void load()} disabled={loading} aria-label="다시 불러오기"><RefreshCw size={15} className={loading ? "is-spinning" : undefined} /></button>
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
  const { view, ours, recentOurs } = data;
  const oursByKey = summary?.oursByKey ?? new Map<string, number>();
  const officialItems = view.recentOrders?.items ?? [];
  const officialByKey = new Map(officialItems.map((item) => [item.key, item.count]));
  // 발주오라 숫자가 없으면(예전 기록) DB센터 주문 줄로 센 숫자만
  const flowTiles = FLOW_KEYS
    .map((key) => ({ key, label: FLOW_LABELS[key], official: officialByKey.get(key) ?? null, ours: oursByKey.get(key) ?? null }))
    .filter((tile) => tile.official !== null || (officialItems.length === 0 && tile.ours !== null));
  const csTiles = CS_KEYS.map((key) => ({ key, label: key === "cancelled" ? "취소" : key === "returned" ? "반품" : "교환", value: officialByKey.get(key) ?? null })).filter((tile) => tile.value !== null);
  const recentFrom = recentOurs?.from ?? addDays(data.today, -6);
  const recentTo = recentOurs?.to ?? data.today;
  const periods = ours.periods;
  const selectedKey = periodKey && periods.some((row) => row.key === periodKey) ? periodKey : periods.find((row) => row.key === "thisMonth")?.key ?? periods[0]?.key ?? null;
  const selected = periods.find((row) => row.key === selectedKey) ?? null;
  // 고른 기간의 정확한 날짜(이번달·저번달은 1일 ~ 마지막 날). 날짜는 발주오라 숫자를 읽은 날(data.today) 기준이라, 그날이 오늘이 아니면 알려 줍니다.
  const selectedRange = selected ? dashboardPeriodRange(selected.key, data.today) : null;
  const stale = data.today !== seoulDateKey();
  // 취소·반품 금액이 다르고 그 기간 줄을 예전 동기화로만 받았으면(발주오라 취소·반품 요청 금액 없음) 다음 주문 동기화 때 맞춘다고 알려 줍니다.
  const coverage = selected ? data.csCoverage?.[selected.key] : undefined;
  const csDiff = selected ? verdictOf(selected.csAmount, selected.ours.csAmount) === "diff" || verdictOf(selected.purchaseCs, selected.ours.purchaseCs) === "diff" : false;
  const csNote = selected && coverage && coverage.lines > 0 && coverage.exact < coverage.lines && csDiff
    ? "취소·반품 금액은 다음 주문 동기화 때 발주오라 금액(배송비 환불·회수비 포함)을 그대로 가져와 맞춰요."
    : null;
  const unread = [
    !view.recentOrders && "최근 7일간 주문 현황",
    !view.periods && "기간별 매출",
    !view.topSellers && "매출처 TOP",
    !view.topProducts && "상품별 매출"
  ].filter(Boolean) as string[];
  const sellers = ours.sellers.slice(0, compact ? 5 : 10);
  const products = ours.products.slice(0, compact ? 5 : 10);
  return (
    <section className={`admin-card bod-panel${loading ? " is-loading" : ""}`}>
      {head}
      {flowTiles.length > 0 && (
        <div className="bod-section bod-recent" aria-label="최근 7일간 주문 현황">
          <div className="bod-section-head">
            <h3>최근 7일간 주문 현황</h3>
            <small>{koreanRange(recentFrom, recentTo)} · 누르면 주문 목록</small>
          </div>
          <div className="bod-tiles">
            {flowTiles.map((tile) => (
              <button key={tile.key} type="button" className={`bod-tile is-${tile.key}${tile.key === "total" ? " is-total" : ""}`} onClick={() => setOrdersTab(salesOrderTabFor(tile.key))} title={`${tile.label} 주문 목록 보기`}>
                <span className="bod-tile-icon"><Icon3d name={FLOW_ICONS[tile.key]} size={tile.key === "total" ? 30 : 24} /></span>
                <em>{tile.label}</em>
                <b>{count(tile.official ?? tile.ours ?? 0)}</b>
                {tile.official !== null ? <Check official={tile.official} ours={tile.ours} /> : <span className="bod-check is-muted">DB센터</span>}
                <ChevronRight size={14} className="bod-tile-go" aria-hidden="true" />
              </button>
            ))}
          </div>
          {(csTiles.length > 0 || (recentOurs?.csLines ?? 0) > 0) && (
            <div className="bod-cs">
              <span className="bod-cs-title">취소·반품·교환 접수</span>
              {csTiles.map((tile) => (
                <button key={tile.key} type="button" className={`bod-cs-chip is-${tile.key}`} onClick={() => setOrdersTab("cs")} title="취소·반품 처리된 주문 목록 보기">
                  <Icon3d name={CS_ICONS[tile.key]} size={16} />{tile.label}<b>{count(tile.value ?? 0)}</b>
                </button>
              ))}
              {recentOurs && recentOurs.csLines !== undefined && <span className="bod-cs-ours">DB센터 취소·반품 처리 {count(recentOurs.csLines)}줄</span>}
            </div>
          )}
        </div>
      )}
      <div className={`bod-grid is-n${[selected, view.topSellers, view.topProducts].filter(Boolean).length}${compact ? " is-compact" : ""}`}>
        {selected && (
          <div className="bod-block bod-periods">
            <div className="bod-section-head">
              <h3>기간별 매출</h3>
              <small>주문일자 기준 · 배송비 포함</small>
            </div>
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
            {selectedRange && (
              <p className="bod-period-range">
                <CalendarDays size={14} aria-hidden="true" />
                <b>{koreanRange(selectedRange.from, selectedRange.to, { year: true })}</b>
                {stale && <span>발주오라 숫자를 읽은 날({koreanDate(data.today)}) 기준</span>}
              </p>
            )}
            <Statement row={selected} />
            {csNote && <p className="bod-cs-note"><AlertTriangle size={13} aria-hidden="true" /> {csNote}</p>}
          </div>
        )}
        {view.topSellers && (
          <div className="bod-block">
            <div className="bod-section-head">
              <h3>매출처 TOP {view.topSellers.rows.length}</h3>
              <small>{rankRangeText(view.topSellers.period)} · 실매출(배송비 포함)</small>
            </div>
            <ol className="bod-rank">
              {sellers.map((row, index) => (
                <li key={`${row.name}-${index}`}>
                  <span className="bod-no">{index + 1}</span>
                  <div className="bod-rank-body">
                    <strong>{row.name}</strong>
                    <div className="bod-rank-nums">
                      <span className="bod-num"><em>주문</em><b>{row.orders === null ? "-" : `${count(row.orders)}건`}</b><Check official={row.orders} ours={row.ours ? row.ours.orders : 0} /></span>
                      <span className="bod-num is-amount"><b>{amountText(row.amount)}</b><Check official={row.amount} ours={row.ours ? row.ours.amount : 0} /></span>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
        {view.topProducts && (
          <div className="bod-block">
            <div className="bod-section-head">
              <h3>상품별 매출</h3>
              <small>{rankRangeText(view.topProducts.period)} · 실매출(배송비 포함)</small>
            </div>
            <ol className="bod-rank is-products">
              {products.map((row, index) => {
                const byOrders = row.quantity === null && row.orders !== undefined && row.orders !== null;
                const officialSmall = byOrders ? row.orders ?? null : row.quantity;
                const oursSmall = row.ours ? (byOrders ? row.ours.orders : row.ours.quantity) : 0;
                return (
                  <li key={`${row.name}-${index}`}>
                    <span className="bod-no">{index + 1}</span>
                    <SalesThumb src={row.imageUrl} size={40} />
                    <div className="bod-rank-body">
                      <strong>{row.name}</strong>
                      <div className="bod-rank-nums">
                        <span className="bod-num"><em>{byOrders ? "주문" : "판매량"}</em><b>{officialSmall === null ? "-" : `${count(officialSmall)}${byOrders ? "건" : ""}`}</b><Check official={officialSmall} ours={oursSmall} /></span>
                        <span className="bod-num is-amount"><b>{amountText(row.amount)}</b><Check official={row.amount} ours={row.ours ? row.ours.amount : 0} /></span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
      {(unread.length > 0 || view.errors.length > 0) && (
        <p className="bod-warn"><AlertTriangle size={14} aria-hidden="true" /> {unread.length > 0 ? `${unread.join("·")}은(는) 발주오라 응답을 아직 읽지 못했어요.` : ""}{view.errors.length > 0 ? ` 발주오라 응답 오류 ${view.errors.length}건(${view.errors.map((item) => item.status || "연결").join(", ")}).` : ""} 다음 주문 동기화 때 다시 읽어요.</p>
      )}
      <details className="bod-basis">
        <summary>DB센터 계산 기준 · ✓ = DB센터 계산과 같음, 주황 = 다름</summary>
        <p className="bod-basis-text">DB센터 계산 기준: {data.basisText}{data.calibration ? ` · 발주오라 숫자 ${count(data.calibration.total)}개 중 ${count(data.calibration.score)}개와 같은 기준으로 맞춤(${formatDateTime(data.calibration.at)})` : ""}. 주황 칸이 남으면 운영 홈 주문 동기화를 한 번 더 눌러 주세요(그날 새 주문·취소까지 다시 읽어 맞춰요).</p>
        {(data.csRuleText || data.recentText) && <p className="bod-basis-text">{data.csRuleText ? `취소·반품 금액: ${data.csRuleText}` : ""}{data.csRuleText && data.recentText ? " · " : ""}{data.recentText ? `최근 7일: ${data.recentText}` : ""} — 주문 동기화 때마다 발주오라 숫자와 가장 많이 같은 규칙으로 다시 골라요.</p>}
        {data.productCountText && <p className="bod-basis-text">상품별 매출 '주문' 숫자: {data.productCountText} — 발주오라 상품별 매출과 같은 방식이에요.</p>}
      </details>
      {ordersTab && <SalesOrdersModal from={recentFrom} to={recentTo} since={recentOurs?.since ?? null} initialTab={ordersTab} onClose={closeOrders} />}
    </section>
  );
}
