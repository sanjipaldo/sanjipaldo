// 관리자 > 공급사·입점 > 출금 대조(/admin/purchaseReconcile). 2026-12-14 관리자 요청 두 번째("메뉴를 따로 만들어서 실시간 월별로 쭉
// 대조 — 통장 출금 금액 = 공급사(매입처)한테 받은 세금계산서")로 만든 메뉴를, 2026-12-15 관리자 요청("클로브처럼 원페이지로 — 레이아웃을
// 복잡하게 하지 말고, 우리가 출금했으면 공급사한테 세금계산서를 받았냐 안 받았냐 · 출금됐는데 아직 못 받은 것을 체크하는 메뉴")으로
// 공급사 한 표로 다시 그렸습니다(예전 칸 다섯 개 — 달마다 · 공급사마다 · 통장 출금 · 받은 세금계산서 · 안내 — 를 한 페이지로).
//  · 위: 숫자 카드 3개(세금계산서 미수취(2026-12-15 다섯 번째 요청 전 이름 '세금계산서 못 받은 돈') · 기한 지남(미발행) · 누구에게 보낸 돈인지 모름) — 누르면 그 거르기
//  · 가운데 한 판: 검색(공급사 이름·사업자등록번호) · 기간(모든 달 / 달마다) · 상태(확인할 것 기본) → 누구에게 보낸 돈인지 모르는 출금 칸 →
//    공급사 표(보낸 돈 · 받은 세금계산서 · 세금계산서 미수취 · 세금계산서 상태) — 줄을 누르면 그 공급사 출금·받은 세금계산서가 펼쳐짐 → 쪽 · 합계
//  · 아래: 대조 규칙 · 처음 준비(접어 둠)
//  · 서버 GET /baljuora/admin/tax-invoices/reconcile?month=all|YYYY-MM&list=unknown(표) · &supplier=(펼치기) · &list=ignored(공급사 지급 아님)
//    · POST …/sync · …/decide · …/barobill-url (services/purchase-reconcile.ts · 규칙 packages/shared/src/purchase-reconcile.ts)
//  · 주소 ?month=YYYY-MM(없으면 모든 달) · ?supplier=공급사(펼친 줄)
//  · 실시간: 화면을 열 때 · 열어 둔 채 5분마다 · 다시 이 탭을 볼 때 새로 읽고, 바로빌에서 30분 넘게 가져오지 않았으면 한 번 저절로 가져옴(매일 아침 8시에도)
//  · 2026-12-15 두 번째 요청: 기간은 2026년 8월부터(사업 시작 — 네 번째 요청부터 1월부터) · 상태 고르기를 탭 6개로(표 판 맨 위) · 마지막 가져온 때 진하게 ·
//    출금 정하기에 '매출처(위탁셀러) 환불' · 출금 칸 탭 모름 / 공급사 지급 아님 / 매출처 환불 / 고친 출금(list=decided — '원래대로') ·
//    정하면 알림에 '되돌리기'(POST …/undo, 바로 전 값으로)
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ChevronDown, CircleHelp, ExternalLink, FileSearch, Landmark, Loader2, RefreshCw, Search, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  RECONCILE_ALL_MONTHS,
  reconcileOwedOf,
  type PurchaseReconcileView,
  type ReconcileDecideResult,
  type ReconcileInvoiceStatus,
  type ReconcileMonthRow,
  type ReconcileSupplierRow,
  type ReconcileSyncState,
  type ReconcileUndoResult,
  type ReconcileWithdrawalRow
} from "@repo/shared/purchase-reconcile";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { ListPager, useListPaging } from "@/components/list-paging";
import {
  DecideModal,
  DetailInvoice,
  DetailPayout,
  DetailWithdrawal,
  FixedWithdrawal,
  LooseWithdrawal,
  RECONCILE_API,
  StatusChip,
  SyncNotices,
  dayText,
  restoreValueOf,
  stampText,
  useBarobillOpener,
  type DecideValue
} from "./purchase-reconcile-parts";
import { ReconcileMonthStrip } from "./purchase-reconcile-months";
import { ReconcileImportModal } from "./purchase-reconcile-import";
import { jsonInit, monthLabel, readData, won } from "./sales-admin-shared";
import "./sales-admin.css";
import "./purchase-reconcile.css";

/** 열어 둔 채로 새로 읽는 간격 · 다시 볼 때 새로 읽는 최소 간격 · 저절로 가져오기를 다시 하지 않는 시간 */
const REFRESH_MS = 5 * 60_000;
const REVISIT_MS = 60_000;
const AUTO_SYNC_GAP_MS = 10 * 60_000;

type StatusFilter = "todo" | ReconcileInvoiceStatus | "all";
const STATUS_FILTERS: Array<{ key: StatusFilter; label: string }> = [
  { key: "todo", label: "확인할 것" },
  { key: "missing", label: "미발행(기한 지남)" },
  { key: "partial", label: "금액 다름" },
  { key: "waiting", label: "기다리는 중" },
  { key: "received", label: "모두 받음" },
  { key: "all", label: "전체" }
];

const isMonth = (value: string | null): value is string => Boolean(value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value));

/** 세금계산서 미수취 = 보낸 돈 − 받은 세금계산서(0 아래면 0 · '받음'은 0) — 공용 규칙(달마다 대조 줄과 같은 셈). 2026-12-15 다섯 번째 요청으로 화면 이름 '못 받은 돈' → '세금계산서 미수취' */
const owedOf = (row: ReconcileSupplierRow) => reconcileOwedOf(row);
const isTodo = (row: ReconcileSupplierRow) => row.status === "missing" || row.status === "partial" || row.status === "waiting";
const inFilter = (row: ReconcileSupplierRow, filter: StatusFilter) => (filter === "all" ? true : filter === "todo" ? isTodo(row) : row.status === filter);
const squash = (text: string) => text.toLowerCase().replace(/\s+/g, "");

function inQuery(row: ReconcileSupplierRow, query: string) {
  const text = squash(query);
  if (!text) return true;
  const digits = query.replace(/\D/g, "");
  return squash(row.supplierName).includes(text) || (digits.length >= 3 && (row.businessNumber ?? "").replace(/\D/g, "").includes(digits));
}

/** 세금계산서 칸 아래 작은 글자 */
function stateNote(row: ReconcileSupplierRow) {
  if (!row.status) {
    if (row.payoutsWithoutBank.count > 0) return "통장에서 못 찾은 지급만 있어요";
    if (row.invoices.count > 0) return "세금계산서만 받았어요";
    return "보낸 돈 없음";
  }
  if (row.status === "missing") return row.deadline ? `${dayText(row.deadline)} 기한 지남` : "기한 지남";
  if (row.status === "partial") return row.diff < 0 ? `${won(-row.diff)} 덜 받음` : row.diff > 0 ? `${won(row.diff)} 더 받음` : "금액이 달라요";
  if (row.status === "waiting") return row.deadline ? `${dayText(row.deadline)}까지 받으면 돼요` : "기다리는 중";
  return row.manual > 0 ? "직접 확인 포함" : "보낸 돈만큼 받음";
}

/** 보낸 돈 칸 아래 작은 글자 — 통장 내역 전 지급(바로빌 계좌조회를 등록하기 전)은 공급사 정산 입금 기록으로 셈 */
function sentNote(row: ReconcileSupplierRow) {
  const records = row.fromPayouts.count;
  const bank = row.sent.count - records;
  if (records === 0) return `출금 ${bank.toLocaleString("ko-KR")}건`;
  if (bank <= 0) return `지급 기록 ${records.toLocaleString("ko-KR")}건`;
  return `출금 ${bank.toLocaleString("ko-KR")}건 · 지급 기록 ${records.toLocaleString("ko-KR")}건`;
}

type DetailState = { view: PurchaseReconcileView | null; loading: boolean; error: string };

/** 출금 칸 탭: 모름(표와 같이 읽음) · 공급사 지급 아님 · 매출처(위탁셀러) 환불 · 고친 출금 — 뒤 셋은 고를 때 list=로 읽음 */
type LooseTab = "unknown" | "ignored" | "refund" | "decided";
type LooseListTab = Exclude<LooseTab, "unknown">;
const LOOSE_EMPTY: Record<LooseListTab, string> = {
  ignored: "공급사 지급 아님으로 뺀 출금이 없어요.",
  refund: "매출처(위탁셀러) 환불로 정한 출금이 없어요.",
  decided: "고친 출금이 없어요. 공급사를 정하거나 공급사 지급 아님·매출처 환불로 정한 출금이 여기 모여요."
};

function sumMonths(rows: ReconcileMonthRow[], pick: (row: ReconcileMonthRow) => { count: number; amount: number }) {
  return rows.reduce((sum, row) => ({ count: sum.count + pick(row).count, amount: sum.amount + pick(row).amount }), { count: 0, amount: 0 });
}

export function PurchaseReconcileAdmin() {
  const [params, setParams] = useSearchParams();
  const thisMonth = seoulDateKey().slice(0, 7);
  const monthParam = params.get("month");
  const period = isMonth(monthParam) && monthParam <= thisMonth ? monthParam : RECONCILE_ALL_MONTHS;
  const openSupplier = params.get("supplier")?.trim() || null;
  const [view, setView] = useState<PurchaseReconcileView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StatusFilter | null>(null);
  const [details, setDetails] = useState<Record<string, DetailState>>({});
  const [looseOpen, setLooseOpen] = useState(false);
  const [looseTab, setLooseTab] = useState<LooseTab>("unknown");
  /** 고른 출금 칸 탭의 목록(key = 기간|탭) — 공급사 지급 아님 · 매출처 환불 · 고친 출금 */
  const [looseList, setLooseList] = useState<DetailState & { key: string } | null>(null);
  const [deciding, setDeciding] = useState<ReconcileWithdrawalRow | null>(null);
  // 2026-12-15 네 번째 요청: 예전 통장 출금·매입 세금계산서 엑셀 올리기 창
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState("");
  const { opening, open: openBarobill } = useBarobillOpener();
  const requestRef = useRef(0);
  const syncingRef = useRef(false);
  const lastLoadRef = useRef(0);
  const lastAutoSyncRef = useRef(0);
  const looseRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  /** 표를 새로 읽을 때마다 +1 — 펼친 공급사·출금 칸 목록도 그때 함께 새로 읽음 */
  const [version, setVersion] = useState(0);
  const listTab: LooseListTab | null = looseOpen && looseTab !== "unknown" ? looseTab : null;

  const setParam = (changes: Record<string, string | null>) => {
    const copy = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) copy.delete(key);
      else copy.set(key, value);
    }
    setParams(copy, { replace: true });
  };

  const loadDetail = useCallback(async (name: string) => {
    const key = `${period}|${name}`;
    setDetails((current) => ({ ...current, [key]: { view: current[key]?.view ?? null, loading: true, error: "" } }));
    try {
      const next = await readData<PurchaseReconcileView>(await apiFetch(`${RECONCILE_API}?month=${period}&supplier=${encodeURIComponent(name)}`, { silent: true }));
      setDetails((current) => ({ ...current, [key]: { view: next, loading: false, error: "" } }));
    } catch (failure) {
      setDetails((current) => ({ ...current, [key]: { view: current[key]?.view ?? null, loading: false, error: failure instanceof Error ? failure.message : "이 공급사 출금을 읽지 못했어요." } }));
    }
  }, [period]);

  const loadLoose = useCallback(async (tab: LooseListTab) => {
    const key = `${period}|${tab}`;
    setLooseList((current) => ({ key, view: current?.key === key ? current.view : null, loading: true, error: "" }));
    try {
      const next = await readData<PurchaseReconcileView>(await apiFetch(`${RECONCILE_API}?month=${period}&list=${tab}`, { silent: true }));
      // 읽는 사이 다른 탭으로 옮겼으면 그 탭 것을 덮지 않음
      setLooseList((current) => (current && current.key !== key ? current : { key, view: next, loading: false, error: "" }));
    } catch (failure) {
      setLooseList((current) => (current && current.key !== key
        ? current
        : { key, view: current?.view ?? null, loading: false, error: failure instanceof Error ? failure.message : "출금을 읽지 못했어요." }));
    }
  }, [period]);

  /** 표(공급사마다 · 확인 필요 출금) */
  const load = useCallback(async (quiet = false) => {
    const request = ++requestRef.current;
    if (!quiet) setLoading(true);
    try {
      const next = await readData<PurchaseReconcileView>(await apiFetch(`${RECONCILE_API}?month=${period}&list=unknown`, { silent: true }));
      if (request !== requestRef.current) return;
      lastLoadRef.current = Date.now();
      setView(next);
      setError("");
      setVersion((value) => value + 1);
    } catch (failure) {
      if (request !== requestRef.current) return;
      setError(failure instanceof Error ? failure.message : "출금 대조를 읽지 못했어요.");
    } finally {
      // 조용히 새로 읽기(5분마다)가 기간 바꾸기와 겹쳐도 '새로 읽기' 버튼이 돌기만 하지 않게 — 화면에 쓰는 결과만 마지막 요청으로
      if (!quiet) setLoading(false);
    }
  }, [period]);
  useEffect(() => { void load(); }, [load]);

  // 펼친 공급사 출금 · 출금 칸 목록(공급사 지급 아님 · 매출처 환불 · 고친 출금): 펼치거나 고를 때와 표를 새로 읽을 때마다(읽는 동안 앞 내용은 그대로 보임)
  const detailKey = openSupplier ? `${period}|${openSupplier}` : null;
  const openDetail = detailKey ? details[detailKey] ?? null : null;
  useEffect(() => {
    if (openSupplier && version > 0) void loadDetail(openSupplier);
  }, [openSupplier, version, loadDetail]);
  useEffect(() => {
    if (listTab && version > 0) void loadLoose(listTab);
  }, [listTab, version, loadLoose]);

  const runSync = useCallback(async (trigger: "admin" | "view") => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const state = await readData<ReconcileSyncState>(await apiFetch(`${RECONCILE_API}/sync`, { ...jsonInit("POST", { trigger }), silent: true }));
      if (trigger === "admin") {
        const bankBad = Boolean(state.bank && !state.bank.ok);
        const invoicesBad = Boolean(state.invoices && !state.invoices.ok);
        const what = bankBad && invoicesBad ? "통장 출금·홈택스 매입 세금계산서를" : bankBad ? "통장 출금을" : invoicesBad ? "홈택스 매입 세금계산서를" : "";
        if (what) toast.error(`${what} 가져오지 못했어요. 맨 위 안내를 확인해 주세요.`);
        else {
          // 입금 수는 2026-12-17부터(바로빌 입금도 가져옴) — 예전 서버 응답에는 없음
          const deposits = typeof state.bank?.deposits === "number" ? ` · 입금 ${state.bank.deposits.toLocaleString("ko-KR")}건` : "";
          toast.success(`통장 출금 ${(state.bank?.rows ?? 0).toLocaleString("ko-KR")}건${deposits} · 세금계산서 ${(state.invoices?.rows ?? 0).toLocaleString("ko-KR")}장을 가져와 대조했어요.`);
        }
      }
      await load(true);
    } catch (failure) {
      if (trigger === "admin") toast.error(failure instanceof Error ? failure.message : "바로빌에서 가져오지 못했어요.");
      await load(true);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [load]);

  // 30분 넘게 바로빌에서 가져오지 않았으면 저절로 한 번(열어 둔 채 새로 읽을 때도 — 10분 안에 다시 하지는 않음)
  useEffect(() => {
    if (!view?.stale || syncingRef.current || Date.now() - lastAutoSyncRef.current < AUTO_SYNC_GAP_MS) return;
    lastAutoSyncRef.current = Date.now();
    void runSync("view");
  }, [view, runSync]);

  // 실시간: 열어 둔 채 5분마다 · 다른 탭·앱에 갔다가 돌아오면 새로 읽음(화면이 보일 때만)
  useEffect(() => {
    const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
    const timer = window.setInterval(() => { if (visible()) void load(true); }, REFRESH_MS);
    const onVisible = () => { if (visible() && Date.now() - lastLoadRef.current > REVISIT_MS) void load(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  /** 방금 정한 것 되돌리기(알림의 '되돌리기') — 서버가 바뀌기 전 값으로(그 뒤 다시 바뀌었으면 까닭만 알림) */
  const undo = async (action: string) => {
    try {
      // 실패하면 아래에서 까닭을 한 번만 알림(공용 오류 알림과 겹치지 않게 silent)
      await readData<ReconcileUndoResult>(await apiFetch(`${RECONCILE_API}/undo`, { ...jsonInit("POST", { action }), silent: true }));
      toast.success("되돌렸어요. 고치기 전으로 다시 대조해요.");
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "되돌리지 못했어요.");
    }
    await load(true);
  };

  const decide = async (row: ReconcileWithdrawalRow, value: DecideValue) => {
    setBusy(row.id);
    try {
      const result = await readData<ReconcileDecideResult>(await apiFetch(`${RECONCILE_API}/decide`, jsonInit("POST", { id: row.id, ...value })));
      const message = value.decision === "clear"
        ? (!value.remember
          ? "원래대로 되돌렸어요. 다시 저절로 대조해요."
          : row.decided
            ? "원래대로 되돌렸어요 — 같은 받는 분 규칙도 풀었어요. 다시 저절로 대조해요."
            : "같은 받는 분 규칙을 풀었어요. 다시 저절로 대조해요.")
        : value.decision === "ignore"
          ? `공급사 지급이 아닌 출금으로 정했어요${result.remembered ? " — 같은 받는 분의 다음 출금도 빼요" : ""}.`
          : value.decision === "refund"
            ? `매출처(위탁셀러) 환불로 정했어요 — 공급사 세금계산서를 받지 않아요${result.remembered ? " · 같은 받는 분의 다음 출금도" : ""}.`
            : `${value.supplierName}에 보낸 돈으로 정했어요${result.remembered ? " — 같은 받는 분의 다음 출금도 이 공급사로" : ""}.`;
      // 직원이 잘못 눌렀을 때 바로 되돌리게(10초 — 지나면 '고친 출금'에서 원래대로)
      const action = result.action;
      if (action) toast.success(message, { duration: 10_000, action: { label: "되돌리기", onClick: () => void undo(action) } });
      else toast.success(message);
      setDeciding(null);
      await load(true);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "저장하지 못했어요.");
    } finally {
      setBusy("");
    }
  };
  /** 고친 출금 '원래대로' — 직접 정한 것(과 이 받는 분 규칙)을 풀어 다시 저절로 대조 */
  const restore = (row: ReconcileWithdrawalRow) => void decide(row, restoreValueOf(row));

  // ── 고른 기간 자료 ──
  const summary = view && view.month === period ? view : null;
  const months = useMemo(() => view?.months ?? [], [view]);
  const periodMonths = period === RECONCILE_ALL_MONTHS ? months : months.filter((row) => row.month === period);
  const unknown = sumMonths(periodMonths, (row) => row.unknown);
  const ignoredSum = sumMonths(periodMonths, (row) => row.ignored);
  const refundSum = sumMonths(periodMonths, (row) => row.refunds);
  const decidedCount = summary?.totals.decided ?? 0;
  const looseAny = unknown.count > 0 || ignoredSum.count > 0 || refundSum.count > 0 || decidedCount > 0;
  const rows = useMemo(() => summary?.bySupplier ?? [], [summary]);
  const counts = useMemo(() => {
    const result: Record<StatusFilter, number> = { todo: 0, missing: 0, partial: 0, waiting: 0, received: 0, all: 0 };
    for (const row of rows) {
      if (!inQuery(row, query)) continue;
      result.all += 1;
      if (isTodo(row)) result.todo += 1;
      if (row.status) result[row.status] += 1;
    }
    return result;
  }, [rows, query]);
  // 읽는 동안에도 '확인할 것'(읽은 뒤 확인할 것이 없으면 '전체') — 읽기 전 '전체'로 갔다가 돌아오며 탭 줄이 흔들리지 않게
  const shownFilter: StatusFilter = filter ?? (!summary || rows.some(isTodo) ? "todo" : "all");
  const shown = useMemo(() => rows.filter((row) => inFilter(row, shownFilter) && inQuery(row, query)), [rows, shownFilter, query]);

  // 상태 탭: ←·→·Home·End로 옮기기(고르면 바로 그 탭) · 휴대폰에서 가로로 밀리면 고른 탭을 가운데로
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = STATUS_FILTERS.map((item) => item.key);
    const index = keys.indexOf(shownFilter);
    const next = event.key === "ArrowRight" ? (index + 1) % keys.length
      : event.key === "ArrowLeft" ? (index - 1 + keys.length) % keys.length
        : event.key === "Home" ? 0
          : event.key === "End" ? keys.length - 1
            : -1;
    if (next < 0) return;
    event.preventDefault();
    setFilter(keys[next]);
    tabsRef.current?.querySelector<HTMLButtonElement>(`#prc-tab-${keys[next]}`)?.focus();
  };
  // 고른 탭을 탭 줄 가운데로: 자료를 읽은 뒤에만(처음은 바로 · 그 뒤 고를 때는 부드럽게) — 5분마다 새로 읽어도 손으로 민 탭 줄은 그대로
  const hasSummary = Boolean(summary);
  const tabsPlacedRef = useRef(false);
  useEffect(() => {
    const bar = tabsRef.current;
    const tab = bar?.querySelector<HTMLElement>(".prc-tab.is-on");
    if (!hasSummary || !bar || !tab || bar.scrollWidth <= bar.clientWidth || typeof bar.scrollTo !== "function") return;
    const barBox = bar.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    const left = bar.scrollLeft + (tabBox.left - barBox.left) - (bar.clientWidth - tabBox.width) / 2;
    bar.scrollTo({ left: Math.max(0, left), behavior: tabsPlacedRef.current ? "smooth" : "auto" });
    tabsPlacedRef.current = true;
  }, [shownFilter, hasSummary]);
  const paging = useListPaging(shown, "purchase-reconcile-board");
  const { resetPage, goPage } = paging;
  useEffect(() => { resetPage(); }, [period, shownFilter, query, resetPage]);

  // 주소로 연 공급사(?supplier=)는 처음 한 번 그 줄이 보이게(거르기에 걸리면 전체로 · 다른 쪽이면 그 쪽으로)
  const revealedRef = useRef(false);
  useEffect(() => {
    if (revealedRef.current || !summary || !openSupplier) return;
    revealedRef.current = true;
    const row = rows.find((item) => item.supplierName === openSupplier);
    if (!row) return;
    if (!inFilter(row, shownFilter)) {
      setFilter("all");
      return;
    }
    const index = shown.findIndex((item) => item.supplierName === openSupplier);
    if (index >= paging.pageSize) window.setTimeout(() => goPage(Math.floor(index / paging.pageSize) + 1), 0);
  }, [summary, openSupplier, rows, shown, shownFilter, paging.pageSize, goPage]);

  const owedRows = rows.filter((row) => owedOf(row) > 0);
  const owedTotal = owedRows.reduce((sum, row) => sum + owedOf(row), 0);
  const lateRows = rows.filter((row) => row.statuses.missing.count > 0);
  const lateTotal = lateRows.reduce((sum, row) => sum + row.statuses.missing.amount, 0);
  const shownTotals = shown.reduce((sum, row) => ({ sent: sum.sent + row.sent.amount, received: sum.received + row.received, owed: sum.owed + owedOf(row) }), { sent: 0, received: 0, owed: 0 });

  const pickPeriod = (next: string) => {
    setFilter(null);
    setDetails({});
    setLooseList(null);
    setParam({ month: next === RECONCILE_ALL_MONTHS ? null : next, supplier: null });
  };
  const toggleSupplier = (name: string) => setParam({ supplier: openSupplier === name ? null : name });
  const openLoose = () => {
    setLooseOpen(true);
    setLooseTab(unknown.count > 0 ? "unknown" : ignoredSum.count > 0 ? "ignored" : refundSum.count > 0 ? "refund" : "decided");
    window.setTimeout(() => {
      const target = looseRef.current;
      if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 0);
  };

  const periodOptions = useMemo(() => {
    const list = months.map((row) => row.month);
    if (period !== RECONCILE_ALL_MONTHS && !list.includes(period)) list.unshift(period);
    return list;
  }, [months, period]);
  const oldest = months.length > 0 ? months[months.length - 1].month : null;

  const heading = (
    <div className="admin-page-heading prc-heading">
      <div>
        <span>WITHDRAWAL CHECK</span>
        <h1>출금 대조</h1>
        <p>통장에서 공급사(매입처)에 돈을 보냈으면 그 공급사한테 <b>세금계산서(면세는 계산서)</b>를 받았는지 확인해요. 바로빌이 하나은행 출금과 홈택스 매입 세금계산서를 가져와 저절로 맞춰요.</p>
      </div>
      <div className="prc-sync">
        <button type="button" className="outline-button" onClick={() => void runSync("admin")} disabled={syncing || !view?.barobill.ready}>
          <RefreshCw size={15} className={syncing ? "prc-spin" : ""} aria-hidden="true" /> 지금 가져오기
        </button>
        <button type="button" className="prc-sync-more" onClick={() => setImporting(true)} disabled={!view?.ready}>
          <Upload size={13} aria-hidden="true" /> 예전 내역 올리기
        </button>
        <small>
          {syncing ? "바로빌에서 가져오는 중…" : view?.sync.at ? `마지막 ${stampText(view.sync.at)}${view.sync.trigger === "cron" ? " · 아침 자동" : ""}` : "아직 가져오지 않았어요"}
          {view?.sync.env === "test" ? <em>바로빌 시험 서버 자료</em> : null}
        </small>
      </div>
    </div>
  );

  if (view && !view.ready) {
    return (
      <div className="sa-page prc-page">
        {heading}
        <p className="prc-notice"><AlertTriangle size={15} aria-hidden="true" /><span>운영 배포 뒤에 쓸 수 있어요(출금 대조 표가 아직 이 DB에 없음).</span></p>
      </div>
    );
  }

  const unknownList = summary?.withdrawals ?? [];
  // 고른 출금 칸 탭(공급사 지급 아님 · 매출처 환불 · 고친 출금) 목록 — 다른 기간·탭 것이면 아직 읽는 중으로
  const looseState = listTab && looseList?.key === `${period}|${listTab}` ? looseList : null;
  const looseRows = looseState?.view?.withdrawals ?? [];
  const looseTotal = looseState?.view?.withdrawalsTotal ?? 0;
  // 출금 칸 머리 글(모르는 출금이 없을 때): 공급사 지급 아님 · 매출처 환불 · 고친 출금 수
  const calmParts = [
    ignoredSum.count > 0 ? `공급사 지급 아님 ${ignoredSum.count.toLocaleString("ko-KR")}건` : "",
    refundSum.count > 0 ? `매출처 환불 ${refundSum.count.toLocaleString("ko-KR")}건` : "",
    decidedCount > 0 ? `고친 출금 ${decidedCount.toLocaleString("ko-KR")}건` : ""
  ].filter(Boolean);
  const emptyText = !summary
    ? ""
    : rows.length === 0
      ? (summary.hasBankData ? "이 기간에 공급사에 보낸 출금·받은 세금계산서가 없어요." : "이 기간에 공급사 정산 입금 기록·받은 세금계산서가 없어요. 아직 가져온 통장 출금도 없어요 — 바로빌 계좌조회에 하나은행 계좌를 등록하면 매일 아침 저절로 가져와요.")
      : shownFilter === "todo" && !query
        ? "확인할 공급사가 없어요 — 보낸 돈마다 세금계산서를 모두 받았어요."
        : "찾는 공급사가 없어요.";

  return (
    <div className="sa-page prc-page">
      {heading}
      {error && <p className="prc-notice"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {view && <SyncNotices view={view} syncing={syncing} onOpen={(page) => void openBarobill(page)} opening={opening} onImport={() => setImporting(true)} />}

      {/* 2026-12-15 세 번째 요청 — 달마다 대조(달 칸을 누르면 아래가 그 달로) */}
      <ReconcileMonthStrip
        months={months}
        period={period}
        thisMonth={thisMonth}
        bankFrom={view?.bankFrom ?? null}
        gaps={view?.bankGaps ?? []}
        allOwed={period === RECONCILE_ALL_MONTHS && summary ? owedTotal : null}
        oldBankImports={view?.bankImportsWithoutDeposits ?? 0}
        onImport={view?.ready ? () => setImporting(true) : undefined}
        onPick={pickPeriod}
      />

      {/* 숫자 카드 */}
      <div className="prc-cards">
        <button type="button" className={`prc-card is-owed${owedTotal === 0 ? " is-zero" : ""}${shownFilter === "todo" ? " is-on" : ""}`} aria-pressed={shownFilter === "todo"} onClick={() => setFilter("todo")}>
          <span>세금계산서 미수취 · 공급사 {owedRows.length.toLocaleString("ko-KR")}곳</span>
          <strong>{summary ? won(owedTotal) : "–"}</strong>
          <small>출금했는데 아직 세금계산서가 오지 않은 금액(기한 전 포함)</small>
        </button>
        <button type="button" className={`prc-card is-late${lateTotal === 0 ? " is-zero" : ""}${shownFilter === "missing" ? " is-on" : ""}`} aria-pressed={shownFilter === "missing"} onClick={() => setFilter("missing")}>
          <span>기한 지남(미발행) · 공급사 {lateRows.length.toLocaleString("ko-KR")}곳</span>
          <strong>{summary ? won(lateTotal) : "–"}</strong>
          <small>공급한 달 다음 달 10일이 지났어요 — 발행을 요청해 주세요</small>
        </button>
        <button type="button" className={`prc-card is-unknown${unknown.count === 0 ? " is-zero" : ""}`} onClick={openLoose} disabled={!looseAny}>
          <span>누구에게 보낸 돈인지 모름 · 출금 {unknown.count.toLocaleString("ko-KR")}건</span>
          <strong>{summary ? won(unknown.amount) : "–"}</strong>
          <small>공급사를 정하면 표에 들어가요</small>
        </button>
      </div>

      {/* 한 판: 상태 탭 · 거르기 · 모르는 출금 · 공급사 표 · 쪽 */}
      <section className="admin-card prc-board" aria-label="공급사마다 보낸 돈과 받은 세금계산서">
        {/* 2026-12-15 상태 고르기(예전 select)를 탭 6개로 — 휴대폰은 가로로 밀어 봄 */}
        <div className="prc-tabs" role="tablist" aria-label="세금계산서 상태" ref={tabsRef} onKeyDown={onTabKey}>
          {STATUS_FILTERS.map((item) => {
            const on = shownFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`prc-tab-${item.key}`}
                aria-selected={on}
                aria-controls="prc-board-table"
                tabIndex={on ? 0 : -1}
                className={`prc-tab is-${item.key}${on ? " is-on" : ""}${counts[item.key] === 0 ? " is-empty" : ""}`}
                onClick={() => setFilter(item.key)}
              >
                <span>{item.label}</span>{" "}<b>{counts[item.key].toLocaleString("ko-KR")}</b>
              </button>
            );
          })}
        </div>
        <div className="prc-tools">
          <label className="prc-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="공급사 이름, 사업자등록번호" aria-label="공급사 검색" maxLength={60} />
          </label>
          <label className="prc-select is-period">
            <span>기간</span>
            <select value={period} onChange={(event) => pickPeriod(event.target.value)} aria-label="기간">
              <option value={RECONCILE_ALL_MONTHS}>모든 달{oldest ? `(${monthLabel(oldest)}부터)` : ""}</option>
              {periodOptions.map((month) => {
                const row = months.find((item) => item.month === month);
                const late = row?.statuses.missing.count ?? 0;
                return <option key={month} value={month}>{monthLabel(month)}{month === thisMonth ? " · 진행 중" : ""}{late > 0 ? ` · 미발행 ${late}` : ""}</option>;
              })}
            </select>
          </label>
          <button type="button" className="prc-reload" onClick={() => void load()} disabled={loading} aria-label="새로 읽기" title="새로 읽기">
            <RefreshCw size={15} className={loading ? "prc-spin" : ""} aria-hidden="true" />
          </button>
        </div>

        {summary && looseAny && (
          <div className={`prc-loose${looseOpen ? " is-open" : ""}${unknown.count === 0 ? " is-calm" : ""}`} ref={looseRef}>
            <button type="button" className="prc-loose-head" aria-expanded={looseOpen} onClick={() => (looseOpen ? setLooseOpen(false) : openLoose())}>
              <CircleHelp size={16} aria-hidden="true" />
              {unknown.count > 0
                ? <span>누구에게 보낸 돈인지 모르는 출금 <b>{unknown.count.toLocaleString("ko-KR")}건 · {won(unknown.amount)}</b></span>
                : <span>대조에서 뺀 출금·고친 출금 <b>{calmParts.join(" · ")}</b></span>}
              <small>{unknown.count > 0 ? "공급사를 정하면 아래 표에 들어가요" : "임대료·카드값·위탁셀러 환불처럼 대조하지 않는 출금 · 잘못 고친 출금은 여기서 원래대로"}</small>
              <ChevronDown size={16} className="prc-caret" aria-hidden="true" />
            </button>
            {looseOpen && (
              <div className="prc-loose-body">
                <div className="prc-loose-tabs" role="group" aria-label="출금 고르기">
                  <button type="button" aria-pressed={looseTab === "unknown"} onClick={() => setLooseTab("unknown")}>모름 {unknown.count.toLocaleString("ko-KR")}</button>
                  <button type="button" aria-pressed={looseTab === "ignored"} onClick={() => setLooseTab("ignored")}>공급사 지급 아님 {ignoredSum.count.toLocaleString("ko-KR")}</button>
                  <button type="button" aria-pressed={looseTab === "refund"} onClick={() => setLooseTab("refund")}>매출처 환불 {refundSum.count.toLocaleString("ko-KR")}</button>
                  <button type="button" className="is-fixed" aria-pressed={looseTab === "decided"} onClick={() => setLooseTab("decided")}>고친 출금 {decidedCount.toLocaleString("ko-KR")}</button>
                </div>
                {looseTab === "unknown" ? (
                  unknownList.length === 0
                    ? <p className="prc-empty-line">누구에게 보낸 돈인지 모르는 출금이 없어요.</p>
                    : (
                      <>
                        <ul className="prc-d-list">{unknownList.map((row) => <LooseWithdrawal key={row.id} row={row} busy={busy === row.id} onDecide={setDeciding} />)}</ul>
                        {summary.withdrawalsTotal > unknownList.length && <p className="prc-empty-line">최근 {unknownList.length.toLocaleString("ko-KR")}건만 보여요(모두 {summary.withdrawalsTotal.toLocaleString("ko-KR")}건) — 기간을 달로 좁혀 보세요.</p>}
                      </>
                    )
                ) : !looseState || (looseState.loading && !looseState.view) ? (
                  <p className="prc-loading"><Loader2 size={15} className="prc-spin" aria-hidden="true" /> 읽는 중…</p>
                ) : looseState.error && !looseState.view ? (
                  <p className="prc-empty-line">{looseState.error}</p>
                ) : looseRows.length === 0 ? (
                  <p className="prc-empty-line">{LOOSE_EMPTY[looseTab]}</p>
                ) : (
                  <>
                    {looseTab === "decided" && <p className="prc-fixed-intro">직접 정하거나 같은 받는 분 규칙으로 정한 출금이에요(최근 고친 것부터). 잘못 고쳤으면 <b>원래대로</b>를 누르면 다시 저절로 대조해요.</p>}
                    <ul className="prc-d-list">
                      {looseRows.map((row) => (looseTab === "decided"
                        ? <FixedWithdrawal key={row.id} row={row} busy={busy === row.id} onDecide={setDeciding} onRestore={restore} />
                        : <LooseWithdrawal key={row.id} row={row} busy={busy === row.id} onDecide={setDeciding} />))}
                    </ul>
                    {looseTotal > looseRows.length && <p className="prc-empty-line">{looseTab === "decided" ? "최근 고친" : "최근"} {looseRows.length.toLocaleString("ko-KR")}건만 보여요(모두 {looseTotal.toLocaleString("ko-KR")}건) — 기간을 달로 좁혀 보세요.</p>}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <div className="prc-table" id="prc-board-table" role="tabpanel" aria-labelledby={`prc-tab-${shownFilter}`} ref={paging.listRef}>
          <div className="prc-thead" aria-hidden="true">
            <span>공급사</span><span>보낸 돈</span><span>받은 세금계산서</span><span>세금계산서 미수취</span><span>세금계산서</span>
          </div>
          {!summary ? (
            error ? null : <p className="prc-loading"><Loader2 size={16} className="prc-spin" aria-hidden="true" /> 통장 출금·세금계산서 대조를 읽는 중…</p>
          ) : shown.length === 0 ? (
            <div className="prc-empty"><Landmark size={22} aria-hidden="true" /><span>{emptyText}</span></div>
          ) : (
            <ul className="prc-tbody" aria-label="공급사마다 보낸 돈과 받은 세금계산서">
              {paging.shown.map((row) => {
                const isOpen = openSupplier === row.supplierName;
                const owed = owedOf(row);
                return (
                  <li key={row.supplierName} className={`prc-item${isOpen ? " is-open" : ""}`}>
                    <button type="button" className={`prc-line is-${row.status ?? "none"}`} aria-expanded={isOpen} onClick={() => toggleSupplier(row.supplierName)}>
                      <span className="prc-c-name">
                        <ChevronDown size={16} className="prc-caret" aria-hidden="true" />
                        <b>{row.supplierName}</b>
                        {row.businessNumber ? <small>{row.businessNumber}</small> : <small className="is-warn">사업자등록번호 없음<span className="prc-wide-only"> — 세금계산서를 찾을 수 없어요</span></small>}
                        {(row.fromInvoices || row.invoices.unmatched.count > 0 || row.payoutsWithoutBank.count > 0) && (
                          <span className="prc-tags">
                            {row.fromInvoices && <em className="prc-tag is-issuer" title="공급사 관리에는 없는 곳이에요. 받은 세금계산서의 상호·대표자 이름과 같은 받는 분에게 보낸 출금을 이곳으로 셌어요.">세금계산서 발행처</em>}
                            {row.invoices.unmatched.count > 0 && <em className="prc-tag is-warn">짝 없는 세금계산서 {row.invoices.unmatched.count}장</em>}
                            {row.payoutsWithoutBank.count > 0 && <em className="prc-tag">통장에서 못 찾은 지급 {row.payoutsWithoutBank.count}건</em>}
                          </span>
                        )}
                      </span>
                      <span className="prc-c-nums">
                        <span className="prc-c-num prc-c-sent"><i className="prc-label">보낸 돈</i><b>{won(row.sent.amount)}</b><small>{sentNote(row)}</small></span>
                        <span className="prc-c-num prc-c-got"><i className="prc-label">받은 세금계산서</i><b>{won(row.received)}</b><small>{row.manual > 0 ? "직접 확인 포함" : row.invoices.count > 0 ? `${row.invoices.count.toLocaleString("ko-KR")}장` : "없음"}</small></span>
                        <span className={`prc-c-num prc-c-owed${!row.status ? " is-none" : owed > 0 ? " is-owed" : row.diff > 0 ? " is-plus" : " is-zero"}`}>
                          <i className="prc-label">세금계산서 미수취</i>
                          <b>{!row.status ? "–" : won(owed)}</b>
                          <small>{!row.status ? "" : owed > 0 ? (row.statuses.missing.amount > 0 ? "기한 지난 것 있음" : "기한 전") : row.diff > 0 ? `${won(row.diff)} 더 받음` : "다 받음"}</small>
                        </span>
                      </span>
                      <span className={`prc-c-state is-${row.status ?? "none"}`}>
                        {row.status ? <StatusChip status={row.status} /> : <em className="prc-chip is-none">보낸 돈 없음</em>}
                        <small>{stateNote(row)}</small>
                      </span>
                    </button>
                    {isOpen && (
                      <SupplierDetail
                        name={row.supplierName}
                        state={openDetail}
                        busy={busy}
                        onDecide={setDeciding}
                        onRetry={() => void loadDetail(row.supplierName)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {summary && shown.length > 0 && (
          <div className="prc-foot">
            <ListPager paging={paging} label="공급사 쪽" unit="곳" className="prc-pager" />
            <span className="prc-foot-sum"><span>보낸 돈 {won(shownTotals.sent)}</span><span>받은 세금계산서 {won(shownTotals.received)}</span><b>세금계산서 미수취 {won(shownTotals.owed)}</b></span>
          </div>
        )}
      </section>

      <details className="prc-rules">
        <summary><CircleHelp size={15} aria-hidden="true" /> 어떻게 맞추나요? · 처음 준비</summary>
        <ol>
          <li><b>가져오기</b>: 바로빌이 하나은행 출금과 홈택스 매입 세금계산서·계산서를 매일 아침 8시에 가져와요. 이 화면을 열 때 30분이 지났으면 저절로 다시 가져오고, 오른쪽 위 '지금 가져오기'로 바로 가져올 수 있어요.</li>
          <li><b>출금 → 공급사</b>: 받는 분 글자에 공급사 이름·정산 계좌 예금주·대표자 이름이 있으면 그 공급사예요. 모르면 '누구에게 보낸 돈인지 모름'에서 공급사를 고르거나 공급사 지급이 아니라고 정해요(같은 받는 분은 다음부터 저절로).</li>
          <li><b>지급 → 세금계산서</b>: 공급사 정산의 지급(입금 기록)과 금액(±10원)·날짜(±7일)로 짝을 짓고, 공급사 사업자등록번호로 받은 세금계산서 중 승인번호 · 금액이 같은 한 장 · 과세 + 면세 두 장 합 · 같은 달 합계 · 여러 번 보낸 돈을 한 장으로(또는 한 번 보낸 돈을 여러 장으로, 150일 안) 순서로 맞춰요. 여러 공급사에 한 번에 보낸 대량이체는 지급 금액만큼 나눠요.</li>
          <li><b>기한</b>: 공급한 달 다음 달 10일까지 받아야 해요(입금일 + 7일이 더 늦으면 그날). 지나도 안 오면 <b>미발행</b>이에요. <b>세금계산서 미수취</b> = 보낸 돈 − 받은 세금계산서(아직 세금계산서를 받지 못한 금액 — 돈을 못 받았다는 뜻이 아니에요).</li>
          <li>운영 서버에서는 홈택스 세금계산서와 맞은 지급의 <b>물품 대금 세금계산서</b>를 저절로 '발행 확인'해요(<Link to="/admin/taxInvoices?tab=purchase">세금계산서 › 매입처</Link> · 공급사 센터).</li>
        </ol>
        <p>처음 한 번 준비: 바로빌 <b>계좌조회</b>에 공급사에 보낼 때 쓰는 하나은행 계좌를 등록하고(하나은행 <b>빠른조회</b> 등록 필요), 바로빌 <b>홈택스 매입매출 조회</b>를 신청해요(홈택스 '전자세금계산서 전용' 부서사용자 아이디). 둘 다 바로빌 월정액 서비스예요. 바로빌 아이디는 <Link to="/admin/taxInvoices">세금계산서 메뉴</Link>의 '바로빌 연결' 칸에서 넣어요.</p>
        {view && (
          <div className="prc-rules-actions">
            <button type="button" className="outline-button" onClick={() => void openBarobill("bank")} disabled={opening !== null || !view.barobill.ready}>{opening === "bank" ? <Loader2 size={14} className="prc-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 바로빌에서 계좌 등록</button>
            <button type="button" className="outline-button" onClick={() => void openBarobill("hometax")} disabled={opening !== null || !view.barobill.ready}>{opening === "hometax" ? <Loader2 size={14} className="prc-spin" aria-hidden="true" /> : <FileSearch size={14} aria-hidden="true" />} 홈택스 매입 조회 신청</button>
          </div>
        )}
      </details>

      {importing && <ReconcileImportModal onClose={() => setImporting(false)} onImported={() => void load(true)} />}

      {deciding && view && (
        <DecideModal
          row={deciding}
          suppliers={view.suppliers}
          busy={busy === deciding.id}
          onClose={() => setDeciding(null)}
          onSubmit={(value) => void decide(deciding, value)}
        />
      )}
    </div>
  );
}

/** 공급사 줄을 펼친 칸: 그 기간 통장 출금 · 통장에서 못 찾은 지급 · 통장 내역 전 지급(지급 기록으로 셈) · 받은 세금계산서 */
function SupplierDetail({ name, state, busy, onDecide, onRetry }: {
  name: string;
  state: DetailState | null;
  busy: string;
  onDecide: (row: ReconcileWithdrawalRow) => void;
  onRetry: () => void;
}) {
  if (!state || (!state.view && state.loading)) {
    return <div className="prc-detail"><p className="prc-loading"><Loader2 size={15} className="prc-spin" aria-hidden="true" /> {name} 출금·세금계산서를 읽는 중…</p></div>;
  }
  if (!state.view) {
    return (
      <div className="prc-detail">
        <p className="prc-notice"><AlertTriangle size={15} aria-hidden="true" /><span>{state.error || "읽지 못했어요."}</span><button type="button" className="outline-button" onClick={onRetry}>다시 읽기</button></p>
      </div>
    );
  }
  const { withdrawals, payoutsWithoutBank, payoutsBeforeBank, supplierInvoices, bankFrom } = state.view;
  const records = payoutsBeforeBank.length;
  return (
    <div className="prc-detail" aria-label={`${name} 출금과 세금계산서`}>
      <div className="prc-d-sec">
        {records === 0
          ? <h4>통장 출금 <small>{withdrawals.length.toLocaleString("ko-KR")}건</small></h4>
          : <h4>보낸 돈 <small>{withdrawals.length > 0 ? `통장 출금 ${withdrawals.length.toLocaleString("ko-KR")}건 · ` : ""}지급 기록 {records.toLocaleString("ko-KR")}건{bankFrom ? ` · 통장 출금은 ${dayText(bankFrom)}부터` : " · 통장 출금은 아직 없음"}</small></h4>}
        {withdrawals.length === 0 && payoutsWithoutBank.length === 0 && records === 0
          ? <p className="prc-empty-line">이 기간에 이 공급사로 나간 통장 출금이 없어요.</p>
          : (
            <ul className="prc-d-list">
              {withdrawals.map((row) => <DetailWithdrawal key={row.id} row={row} supplierName={name} busy={busy === row.id} onDecide={onDecide} />)}
              {payoutsWithoutBank.map((payout) => <DetailPayout key={payout.id} payout={payout} />)}
              {payoutsBeforeBank.map((payout) => <DetailPayout key={payout.id} payout={payout} beforeBank bankFrom={bankFrom} />)}
            </ul>
          )}
      </div>
      <div className="prc-d-sec">
        <h4>받은 세금계산서 <small>{supplierInvoices.length.toLocaleString("ko-KR")}장 · 작성일 기준</small></h4>
        {supplierInvoices.length === 0
          ? <p className="prc-empty-line">이 기간에 이 공급사가 보낸 세금계산서가 없어요.</p>
          : <ul className="prc-d-list">{supplierInvoices.map((item) => <DetailInvoice key={item.key} item={item} />)}</ul>}
      </div>
    </div>
  );
}
