// 출금 대조 '달마다 대조' 줄 — 2026-12-15 관리자 요청 세 번째("월별로 대조 — 8월에는 이렇게 보냈고 세금계산서 이렇게 받았는데, 해당 월에
// 세금계산서를 받았는지 안 받았는지 월별로 정리 · 지금은 기간 고르기 안에만 있어서, 위에 따로 월별로 보였으면 더 직관적").
//  · 숫자 카드 위 한 판: 왼쪽 칸 이름(보낸 돈 · 받은 세금계산서 · 세금계산서 미수취(같은 날 다섯 번째 요청 전 '못 받은 돈') · (모르는 출금) · 세금계산서)
//    + 달마다 한 칸(대조 시작 달 → 이번 달, 왼쪽부터 — 같은 날 네 번째 요청부터 1월)
//  · 달 칸 숫자 = 그 달을 기간으로 골랐을 때 아래 숫자 카드·상태 탭에 보이는 숫자(공용 규칙 ReconcileMonthRow.supplierCounts —
//    그 달 공급사마다 세금계산서 미수취 reconcileOwedOf · 기한 지남 · 가장 나쁜 상태). 달 = 출금한 달(통장 내역 전 지급은 입금일의 달)
//  · 달 칸을 누르면 아래가 그 달로(주소 ?month=) · 고른 달을 다시 누르거나 '모든 달'을 누르면 모든 달
//  · '모든 달' 세금계산서 미수취는 공급사마다 모든 달을 합쳐 세서(다른 달에 더 받은 세금계산서까지) 달 합과 다를 수 있어 그때만 한 줄 안내
//  · 휴대폰: 옆으로 밀어 봄(칸 이름은 왼쪽에 붙어 있음) · 처음에는 고른 달(모든 달이면 이번 달)이 보이게
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { CalendarRange, Info } from "lucide-react";
import { RECONCILE_ALL_MONTHS, RECONCILE_START_DATE, RECONCILE_STATUS_ORDER, type ReconcileBankGap, type ReconcileMonthRow } from "@repo/shared/purchase-reconcile";
import { monthsBetween } from "@repo/shared/tax-invoice-records";
import { StatusChip, dayText } from "./purchase-reconcile-parts";
import { monthLabel, won } from "./sales-admin-shared";

const count = (value: number) => value.toLocaleString("ko-KR");

const monthDay = (date: string) => `${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))}`;
/** 은행 이름 짧게(칸이 좁아서) — "하나은행" → "하나" */
const shortBank = (name: string) => name.replace(/^KEB\s*/i, "").replace(/은행$/, "").trim() || "계좌";

/** 보낸 돈 칸 아래 글자 — 통장 내역 전 지급은 공급사 정산 입금 기록으로 셈 · 앞 기간이 빈 바로빌 계좌(2026-12-16 '8월이 비어 있음') */
function sentText(row: ReconcileMonthRow, bankFrom: string | null, gaps: ReconcileBankGap[]) {
  // 휴대폰 칸(116px)에도 한 줄로 — "통장 출금 9.2부터" · "하나 출금 9.2부터"
  if (row.sent.count === 0) {
    if (bankFrom && row.month < bankFrom.slice(0, 7)) return `통장 출금 ${monthDay(bankFrom)}부터`;
    const gap = gaps.find((item) => row.month < item.from.slice(0, 7));
    return gap ? `${shortBank(gap.bankName)} 출금 ${monthDay(gap.from)}부터` : "";
  }
  const records = row.fromPayouts.count;
  const bank = row.sent.count - records;
  if (records === 0) return `출금 ${count(bank)}건`;
  if (bank <= 0) return `지급 기록 ${count(records)}건`;
  return `출금 ${count(bank)} · 지급 기록 ${count(records)}건`;
}

/** 그 달 가장 나쁜 세금계산서 상태(공급사 수로) — 보낸 돈이 없으면 null */
function worstOf(row: ReconcileMonthRow) {
  return RECONCILE_STATUS_ORDER.find((status) => row.supplierCounts.statuses[status] > 0) ?? null;
}

function MonthColumn({ month, row, loading, on, now, bankFrom, gaps, unknownRow, onPick }: {
  month: string;
  row: ReconcileMonthRow | null;
  /** 아직 읽기 전(칸 자리만) */
  loading: boolean;
  on: boolean;
  now: boolean;
  bankFrom: string | null;
  gaps: ReconcileBankGap[];
  /** 어느 달이든 모르는 출금이 있으면 그 줄을 그림 */
  unknownRow: boolean;
  onPick: () => void;
}) {
  const [year, mm] = month.split("-");
  const worst = row ? worstOf(row) : null;
  const sent = row?.sent.amount ?? 0;
  const counts = row?.supplierCounts ?? null;
  const owed = counts?.owed.amount ?? 0;
  const late = counts?.late.amount ?? 0;
  const todo = counts ? counts.statuses.missing + counts.statuses.partial + counts.statuses.waiting : 0;
  // 받은 몫 = 보낸 돈 중 세금계산서 미수취를 뺀 몫(공급사마다 셈 — 더 받은 공급사가 덜 받은 공급사를 채우지 않게)
  const share = row && sent > 0 ? Math.max(0, Math.min(100, ((sent - owed) / sent) * 100)) : 0;
  const tone = worst ?? "none";
  return (
    <button type="button" className={`prc-m-col is-${tone}${on ? " is-on" : ""}${now ? " is-now" : ""}`} aria-pressed={on} onClick={onPick} data-month={month}>
      <span className="prc-m-cell prc-m-head">
        <b>{Number(mm)}월</b>
        <small>{year}년{now ? <em> · 진행 중</em> : null}</small>
      </span>
      <span className="prc-m-cell prc-m-sent">
        <i className="prc-label">보낸 돈</i>
        <b>{!row ? "–" : sent > 0 ? won(sent) : "0원"}</b>
        <small>{row ? sentText(row, bankFrom, gaps) : ""}</small>
      </span>
      <span className="prc-m-cell prc-m-got">
        <i className="prc-label">받은 세금계산서</i>
        <b>{!row ? "–" : won(row.received)}</b>
        {row && sent > 0
          ? <span className={`prc-m-bar${owed > 0 ? (late > 0 ? " is-late" : " is-short") : ""}`} aria-hidden="true"><span style={{ width: `${share}%` }} /></span>
          : <small>{row && row.invoices.count > 0 ? `작성일 기준 ${count(row.invoices.count)}장` : ""}</small>}
      </span>
      <span className={`prc-m-cell prc-m-owed${!row || sent === 0 ? " is-none" : owed > 0 ? " is-owed" : " is-zero"}`}>
        <i className="prc-label">세금계산서 미수취</i>
        <b>{!row || sent === 0 ? "–" : won(owed)}</b>
        <small className={late > 0 ? "is-late" : ""}>
          {!row || sent === 0 ? "" : late > 0 ? `기한 지남 ${won(late)}` : owed > 0 ? (row.deadline ? `${dayText(row.deadline)}까지` : "일부만 받음") : "다 받음"}
        </small>
      </span>
      {unknownRow && (
        <span className={`prc-m-cell prc-m-unknown${row && row.unknown.count > 0 ? " is-some" : ""}`}>
          <i className="prc-label">모르는 출금</i>
          <b>{row && row.unknown.count > 0 ? `${count(row.unknown.count)}건` : "–"}</b>
          <small>{row && row.unknown.count > 0 ? won(row.unknown.amount) : ""}</small>
        </span>
      )}
      <span className="prc-m-cell prc-m-state">
        <i className="prc-label">세금계산서</i>
        {worst ? <StatusChip status={worst} /> : <em className="prc-chip is-none">{row ? "보낸 돈 없음" : loading ? "읽는 중" : "자료 없음"}</em>}
        <small>{!counts || counts.count === 0 ? "" : todo > 0 ? `확인할 것 ${count(todo)}곳` : `${count(counts.count)}곳 모두 받음`}</small>
      </span>
    </button>
  );
}

export function ReconcileMonthStrip({ months, period, thisMonth, bankFrom, gaps = [], allOwed, onPick }: {
  /** 서버 응답 그대로(최근 달 먼저) — 아직 읽기 전이면 빈 목록 */
  months: ReconcileMonthRow[];
  /** 고른 기간("all" 또는 "YYYY-MM") */
  period: string;
  thisMonth: string;
  bankFrom: string | null;
  /** 앞 기간이 빈 바로빌 계좌(서버 bankGaps) — 그 전 달 '보낸 돈' 아래에 "하나 출금 9.2부터" */
  gaps?: ReconcileBankGap[];
  /** 모든 달을 골랐을 때 숫자 카드의 '세금계산서 미수취'(달 합과 다르면 안내) — 그 밖에는 null */
  allOwed: number | null;
  onPick: (period: string) => void;
}) {
  const first = RECONCILE_START_DATE.slice(0, 7);
  // 대조 시작 달 ~ 이번 달(왼쪽이 옛 달) — 읽기 전에도 칸 자리를 그려 아래 카드가 밀리지 않게
  const columns = useMemo(() => {
    const list = monthsBetween(first, thisMonth >= first ? thisMonth : first);
    for (const row of months) if (!list.includes(row.month)) list.push(row.month);
    return list.sort();
  }, [first, thisMonth, months]);
  const byMonth = useMemo(() => new Map(months.map((row) => [row.month, row])), [months]);
  const unknownRow = months.some((row) => row.unknown.count > 0);
  const all = period === RECONCILE_ALL_MONTHS;
  const monthOwed = months.reduce((sum, row) => sum + row.supplierCounts.owed.amount, 0);
  // 공급사마다 모든 달을 합쳐 세면 다른 달에 더 받은 세금계산서가 덜 받은 달을 채워 달 합보다 적을 수 있음(몇십 원 차이는 '받음' ±10원 맞춤)
  const netted = all && allOwed !== null && monthOwed - allOwed > 100 ? monthOwed - allOwed : 0;

  // 고른 달(모든 달이면 이번 달)이 보이게 가로로 밀기 — 처음은 바로, 그 뒤 고를 때는 부드럽게
  const scrollRef = useRef<HTMLDivElement>(null);
  const placedRef = useRef(false);
  const target = all ? columns[columns.length - 1] : period;
  const loaded = months.length > 0;
  useEffect(() => {
    const box = scrollRef.current;
    if (!box || !loaded || box.scrollWidth <= box.clientWidth || typeof box.scrollTo !== "function") return;
    const column = box.querySelector<HTMLElement>(`.prc-m-col[data-month="${target}"]`);
    if (!column) return;
    const left = column.offsetLeft - Math.max(0, (box.clientWidth - column.offsetWidth) / 2);
    box.scrollTo({ left: Math.max(0, left), behavior: placedRef.current ? "smooth" : "auto" });
    placedRef.current = true;
  }, [target, loaded]);

  return (
    <section className="prc-months" aria-labelledby="prc-months-title">
      <div className="prc-months-head">
        <h2 id="prc-months-title"><CalendarRange size={16} aria-hidden="true" /> 달마다 대조</h2>
        <p>그 달에 보낸 돈마다 세금계산서를 받았는지예요 — 달을 누르면 아래 숫자·공급사 표가 그 달로 바뀌어요.</p>
      </div>
      {/* 칸 이름은 옆으로 밀리지 않게 가로 스크롤 밖에 둠(그리드 칸의 sticky는 자기 칸 밖으로 못 나감) */}
      <div className={`prc-months-body${unknownRow ? " has-unknown" : ""}`} role="group" aria-label="달 고르기">
        <div className="prc-m-labels">
          <button type="button" className={`prc-m-all${all ? " is-on" : ""}`} aria-pressed={all} onClick={() => onPick(RECONCILE_ALL_MONTHS)}>
            <b>모든 달</b>
            <small>{Number(first.slice(5))}월부터</small>
          </button>
          <span aria-hidden="true">보낸 돈</span>
          <span aria-hidden="true">받은 세금계산서</span>
          <span aria-hidden="true">세금계산서 미수취</span>
          {unknownRow && <span aria-hidden="true" className="is-unknown">모르는 출금</span>}
          <span aria-hidden="true">세금계산서</span>
        </div>
        <div className="prc-months-scroll" ref={scrollRef}>
          <div className="prc-months-grid" style={{ "--prc-month-count": columns.length } as CSSProperties}>
            {columns.map((month) => {
              const on = period === month;
              return (
                <MonthColumn
                  key={month}
                  month={month}
                  row={byMonth.get(month) ?? null}
                  loading={!loaded}
                  on={on}
                  now={month === thisMonth}
                  bankFrom={bankFrom}
                  gaps={gaps}
                  unknownRow={unknownRow}
                  onPick={() => onPick(on ? RECONCILE_ALL_MONTHS : month)}
                />
              );
            })}
          </div>
        </div>
      </div>
      {netted > 0 && (
        <p className="prc-months-note">
          <Info size={14} aria-hidden="true" />
          <span>달마다 센 세금계산서 미수취를 더하면 <b>{won(monthOwed)}</b>이에요. 아래 '모든 달' 숫자는 공급사마다 모든 달을 합쳐 세서, 다른 달에 더 받은 세금계산서만큼({won(netted)}) 적어요.</span>
        </p>
      )}
      {!all && !byMonth.has(period) && loaded && <p className="prc-months-note"><Info size={14} aria-hidden="true" /><span>{monthLabel(period)}은 대조 기간 밖이에요.</span></p>}
    </section>
  );
}
