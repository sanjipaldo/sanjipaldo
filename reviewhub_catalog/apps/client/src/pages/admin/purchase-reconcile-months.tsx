// 출금 대조 '달마다 대조' 줄 — 2026-12-15 관리자 요청 세 번째("월별로 대조 — 8월에는 이렇게 보냈고 세금계산서 이렇게 받았는데, 해당 월에
// 세금계산서를 받았는지 안 받았는지 월별로 정리 · 지금은 기간 고르기 안에만 있어서, 위에 따로 월별로 보였으면 더 직관적").
//  · 숫자 카드 위 한 판: 왼쪽 칸 이름(보낸 돈 · 받은 세금계산서 · 세금계산서 미수취(같은 날 다섯 번째 요청 전 '못 받은 돈') · (모르는 출금) · 세금계산서)
//    + 달마다 한 칸(대조 시작 달 → 이번 달, 왼쪽부터 — 같은 날 네 번째 요청부터 1월)
//  · 달 칸 숫자 = 그 달을 기간으로 골랐을 때 아래 숫자 카드·상태 탭에 보이는 숫자(공용 규칙 ReconcileMonthRow.supplierCounts —
//    그 달 공급사마다 세금계산서 미수취 reconcileOwedOf · 기한 지남 · 가장 나쁜 상태). 달 = 출금한 달(통장 내역 전 지급은 입금일의 달)
//  · 달 칸을 누르면 아래가 그 달로(주소 ?month=) · 고른 달을 다시 누르거나 '모든 달'을 누르면 모든 달
//  · '모든 달' 세금계산서 미수취는 공급사마다 모든 달을 합쳐 세서(다른 달에 더 받은 세금계산서까지) 달 합과 다를 수 있어 그때만 한 줄 안내
//  · 휴대폰: 옆으로 밀어 봄(칸 이름은 왼쪽에 붙어 있음) · 처음에는 고른 달(모든 달이면 이번 달)이 보이게
//  · 2026-12-16(관리자 "여기 하단에 그 달에 총 입금금액 · 총 출금금액 2개로 — 더 깔끔하게 처리"): 맨 아래 두 줄 '총 입금'(파랑) · '총 출금'(빨강) =
//    그 달 통장 전체(바로빌 + 올린 통장 파일 — 입/출금 계좌 조회 화면과 같은 색). 은행 거래내역과 견줘 통장 내역이 다 들어왔는지 보는 줄(출금 대조와 따로)
//    · 출금은 있는데 입금이 없는 달 = 입금을 넣기 전에 올린 통장 파일 → 판 아래 안내 + '예전 내역 올리기'
//  · 2026-12-17(관리자 "이제는 년도 별로 보여야 — 내년이면 2027년 · 지금 보는 페이지는 2026년 페이지인데 2026년 총 출금금액 / 총 입금금액을
//    같이"): 머리 오른쪽 연도 칩(대조 시작 해 → 올해, 2027년이 되면 저절로 하나 더) — 고른 해의 달 칸만 보임(처음 = 고른 달의 해 · 모든 달이면 올해,
//    달 칸·기간 고르기·주소로 다른 해의 달을 고르면 그 해로) · 판 맨 아래(숫자 카드 바로 위) 'N년 합계' 총 입금(파랑) · 총 출금(빨강) =
//    그 해 달 칸 맨 아래 두 줄의 합. '모든 달'(숫자 카드 · 공급사 표)은 지금처럼 모든 해(해가 둘 이상이면 칸 아래 글자 "2026년부터")
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CalendarRange, Info, Upload } from "lucide-react";
import { RECONCILE_ALL_MONTHS, RECONCILE_MONTHS_LIMIT, RECONCILE_START_DATE, RECONCILE_STATUS_ORDER, type ReconcileBankGap, type ReconcileMonthRow } from "@repo/shared/purchase-reconcile";
import { monthsBetween, shiftMonth } from "@repo/shared/tax-invoice-records";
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

/** 그 달 통장 입금이 비어 있는데 출금은 있음(입금을 넣기 전에 올린 통장 파일 — 같은 파일을 다시 올리면 채워짐). 입금 칸이 없는 응답(예전 서버)은 모름 */
const missingDeposits = (row: ReconcileMonthRow) => row.deposits !== undefined && row.withdrawals.count > 0 && row.deposits.count === 0;

/** 달 목록 → "1월~8월 · 10월"(이어진 달은 묶음 · 해가 바뀌면 "2025년 12월" — 연도를 고를 수 있는 판(해가 둘 이상)이면 늘 연도를 붙임 `withYear`) */
function monthsText(list: string[], withYear = false) {
  const sorted = [...list].sort();
  const label = (month: string, withYear: boolean) => (withYear ? `${month.slice(0, 4)}년 ${Number(month.slice(5))}월` : `${Number(month.slice(5))}월`);
  const years = new Set(sorted.map((month) => month.slice(0, 4)));
  const many = withYear || years.size > 1;
  const groups: string[][] = [];
  for (const month of sorted) {
    const last = groups[groups.length - 1];
    const previous = last?.[last.length - 1];
    const next = previous ? shiftMonth(previous, 1) === month : false;
    if (last && next) last.push(month);
    else groups.push([month]);
  }
  return groups.map((group) => (group.length === 1 ? label(group[0], many) : `${label(group[0], many)}~${label(group[group.length - 1], many)}`)).join(" · ");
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
      {/* 그 달 통장 전체(2026-12-16) — 총 입금 · 총 출금 */}
      <BankTotalCell kind="in" row={row} />
      <BankTotalCell kind="out" row={row} />
    </button>
  );
}

/** 달 칸 맨 아래 '총 입금'(파랑) · '총 출금'(빨강) — 금액 + 건수. 출금은 있는데 입금 자료가 없는 달은 "입금 자료 없음" */
function BankTotalCell({ kind, row }: { kind: "in" | "out"; row: ReconcileMonthRow | null }) {
  const total = !row ? null : kind === "in" ? row.deposits ?? null : row.withdrawals;
  const missing = kind === "in" && row !== null && missingDeposits(row);
  const some = total !== null && total.count > 0;
  return (
    <span className={`prc-m-cell prc-m-bank is-${kind}${some ? " is-some" : ""}${missing ? " is-missing" : ""}`}>
      <i className="prc-label">{kind === "in" ? "총 입금" : "총 출금"}</i>
      <b>{!total || missing ? "–" : won(total.amount)}</b>
      <small>{missing ? "입금 자료 없음" : some ? `${count(total!.count)}건` : ""}</small>
    </span>
  );
}

/** 그 해 통장 합계(2026-12-17) = 그 해 달 줄의 총 입금 · 총 출금을 더함. 입금 칸이 없는 응답(예전 서버)은 입금을 모름(null) */
function yearTotalsOf(rows: ReconcileMonthRow[]) {
  const withdrawals = { count: 0, amount: 0 };
  const deposits = { count: 0, amount: 0 };
  let depositsKnown = false;
  for (const row of rows) {
    withdrawals.count += row.withdrawals.count;
    withdrawals.amount += row.withdrawals.amount;
    if (row.deposits) {
      depositsKnown = true;
      deposits.count += row.deposits.count;
      deposits.amount += row.deposits.amount;
    }
  }
  return { withdrawals, deposits: depositsKnown ? deposits : null, missing: rows.filter(missingDeposits).map((row) => row.month) };
}

/** 판 맨 아래 'N년 합계'(2026-12-17 관리자 "2026년 총 출금금액 / 총 입금금액을 같이") — 총 입금(파랑) · 총 출금(빨강) 금액 + 건수 */
function YearTotals({ year, columns, rows, loaded, thisMonth, withYear }: {
  year: string;
  /** 그 해 달 칸(1월 또는 대조 시작 달 → 12월 또는 이번 달) */
  columns: string[];
  rows: ReconcileMonthRow[];
  loaded: boolean;
  thisMonth: string;
  /** 해가 둘 이상인 판(달 이름에 연도를 붙임) */
  withYear: boolean;
}) {
  const totals = yearTotalsOf(rows);
  const first = columns[0];
  const last = columns[columns.length - 1];
  const span = !first ? "" : first === last ? `${Number(first.slice(5))}월` : `${Number(first.slice(5))}월~${Number(last.slice(5))}월`;
  const deposits = loaded ? totals.deposits : null;
  return (
    <div className="prc-months-year" role="group" aria-label={`${year}년 통장 합계`}>
      <div className="prc-y-head">
        <b>{year}년 합계</b>
        <small>{span}{columns.includes(thisMonth) ? " · 진행 중" : ""}</small>
      </div>
      <div className="prc-y-total is-in" title="그 해 통장에 들어온 돈 전체(바로빌 + 올린 통장 파일)">
        <span>총 입금</span>
        <strong>{deposits ? won(deposits.amount) : "–"}</strong>
        <small>
          {deposits && deposits.count > 0 ? `${count(deposits.count)}건` : ""}
          {/* 출금은 있는데 입금이 빈 달은 0원으로 더해져 합계가 적음 — 그 달을 알림(판 아래 안내 글과 같은 달) */}
          {/* "1월~8월"이 '~' 앞에서 줄이 나뉘지 않게(좁은 휴대폰 칸) 낱말 잇기 글자(U+2060) */}
          {loaded && totals.missing.length > 0 ? <em>{deposits && deposits.count > 0 ? " · " : ""}입금 자료 없는 {monthsText(totals.missing, withYear).replace(/~/g, "\u2060~\u2060")} 빠짐</em> : null}
        </small>
      </div>
      <div className="prc-y-total is-out" title="그 해 통장에서 나간 돈 전체(공급사 지급 · 모르는 출금 · 공급사 지급 아님 · 매출처 환불)">
        <span>총 출금</span>
        <strong>{loaded ? won(totals.withdrawals.amount) : "–"}</strong>
        <small>{loaded && totals.withdrawals.count > 0 ? `${count(totals.withdrawals.count)}건` : ""}</small>
      </div>
    </div>
  );
}

export function ReconcileMonthStrip({ months, period, thisMonth, bankFrom, gaps = [], allOwed, oldBankImports = 0, onImport, onPick }: {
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
  /** 입금을 넣기 전에 올린 통장 파일 기록 수(서버 bankImportsWithoutDeposits) — 입금이 빈 달 안내 글을 고름 */
  oldBankImports?: number;
  /** '예전 내역 올리기' 창 열기(없으면 안내 글만) */
  onImport?: () => void;
  onPick: (period: string) => void;
}) {
  const first = RECONCILE_START_DATE.slice(0, 7);
  // 대조 시작 달 ~ 이번 달(왼쪽이 옛 달) — 읽기 전에도 칸 자리를 그려 아래 카드가 밀리지 않게
  const columns = useMemo(() => {
    const list = monthsBetween(first, thisMonth >= first ? thisMonth : first, RECONCILE_MONTHS_LIMIT);
    for (const row of months) if (!list.includes(row.month)) list.push(row.month);
    return list.sort();
  }, [first, thisMonth, months]);
  const byMonth = useMemo(() => new Map(months.map((row) => [row.month, row])), [months]);
  const unknownRow = months.some((row) => row.unknown.count > 0);
  const all = period === RECONCILE_ALL_MONTHS;

  // 연도(2026-12-17): 대조 시작 해 → 올해(달 칸이 있는 해). 처음 = 고른 달의 해(모든 달이면 올해) · 다른 해의 달을 고르면(달 칸 · 기간 고르기 · 주소) 그 해로
  const thisYear = thisMonth.slice(0, 4);
  const years = useMemo(() => [...new Set(columns.map((month) => month.slice(0, 4)))], [columns]);
  const periodYear = all ? null : period.slice(0, 4);
  const [pickedYear, setPickedYear] = useState(() => periodYear ?? thisYear);
  useEffect(() => {
    if (periodYear) setPickedYear(periodYear);
  }, [periodYear]);
  const year = years.includes(pickedYear) ? pickedYear : years[years.length - 1] ?? thisYear;
  const multiYear = years.length > 1;
  const shown = useMemo(() => columns.filter((month) => month.startsWith(`${year}-`)), [columns, year]);
  const yearRows = useMemo(() => months.filter((row) => row.month.startsWith(`${year}-`)), [months, year]);
  const monthOwed = months.reduce((sum, row) => sum + row.supplierCounts.owed.amount, 0);
  // 공급사마다 모든 달을 합쳐 세면 다른 달에 더 받은 세금계산서가 덜 받은 달을 채워 달 합보다 적을 수 있음(몇십 원 차이는 '받음' ±10원 맞춤)
  const netted = all && allOwed !== null && monthOwed - allOwed > 100 ? monthOwed - allOwed : 0;
  // 출금은 있는데 입금이 비어 있는 달(2026-12-16 — 입금을 넣기 전에 올린 통장 파일)
  const noDeposits = months.filter(missingDeposits).map((row) => row.month);

  // 고른 달(모든 달이거나 고른 달이 다른 해면 그 해 마지막 달 — 올해는 이번 달)이 보이게 가로로 밀기 — 처음은 바로, 그 뒤 고를 때는 부드럽게
  const scrollRef = useRef<HTMLDivElement>(null);
  const placedRef = useRef(false);
  const target = !all && shown.includes(period) ? period : shown[shown.length - 1];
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
        {/* 연도 칩(2026-12-17) — 해가 하나여도 보여 지금 보는 해를 알림 · 누르면 그 해 달 칸과 맨 아래 합계(아래 숫자 카드 기간은 그대로) */}
        <div className="prc-years" role="group" aria-label="연도 고르기">
          {years.map((item) => (
            <button key={item} type="button" className={`prc-year${item === year ? " is-on" : ""}`} aria-pressed={item === year} onClick={() => setPickedYear(item)}>
              {item}년
            </button>
          ))}
        </div>
      </div>
      {/* 칸 이름은 옆으로 밀리지 않게 가로 스크롤 밖에 둠(그리드 칸의 sticky는 자기 칸 밖으로 못 나감) */}
      <div className={`prc-months-body${unknownRow ? " has-unknown" : ""}`} role="group" aria-label="달 고르기">
        <div className="prc-m-labels">
          <button type="button" className={`prc-m-all${all ? " is-on" : ""}${multiYear ? " is-years" : ""}`} aria-pressed={all} onClick={() => onPick(RECONCILE_ALL_MONTHS)}>
            <b>모든 달</b>
            <small>{multiYear ? `${first.slice(0, 4)}년부터` : `${Number(first.slice(5))}월부터`}</small>
          </button>
          <span aria-hidden="true">보낸 돈</span>
          <span aria-hidden="true">받은 세금계산서</span>
          <span aria-hidden="true">세금계산서 미수취</span>
          {unknownRow && <span aria-hidden="true" className="is-unknown">모르는 출금</span>}
          <span aria-hidden="true">세금계산서</span>
          <span aria-hidden="true" className="is-bank is-in" title="그 달 통장에 들어온 돈 전체(바로빌 + 올린 통장 파일)">총 입금</span>
          <span aria-hidden="true" className="is-bank is-out" title="그 달 통장에서 나간 돈 전체(공급사 지급 · 모르는 출금 · 공급사 지급 아님 · 매출처 환불)">총 출금</span>
        </div>
        <div className="prc-months-scroll" ref={scrollRef}>
          <div className={`prc-months-grid${shown.length < 6 ? " is-few" : ""}`} style={{ "--prc-month-count": shown.length } as CSSProperties}>
            {shown.map((month) => {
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
      {noDeposits.length > 0 && (
        <p className="prc-months-note is-deposits">
          <Info size={14} aria-hidden="true" />
          <span>
            <b>{monthsText(noDeposits, multiYear)}</b>은 출금은 있는데 총 입금이 비어 있어요.{" "}
            {oldBankImports > 0
              ? "예전에 올린 통장 파일은 출금만 넣었어요 — 은행에서 받은 거래내역 엑셀(입금·출금이 함께 있는 원본)을 '예전 내역 올리기'로 다시 올리면 입금이 채워져요. 이미 들어간 출금은 건너뛰어요."
              : "그 달 은행 거래내역 엑셀(입금·출금이 함께 있는 원본)을 '예전 내역 올리기'로 올리면 채워져요. 이미 들어간 출금은 건너뛰어요."}
          </span>
          {onImport && (
            <button type="button" className="prc-months-note-action" onClick={onImport}>
              <Upload size={13} aria-hidden="true" /> 예전 내역 올리기
            </button>
          )}
        </p>
      )}
      {netted > 0 && (
        <p className="prc-months-note">
          <Info size={14} aria-hidden="true" />
          <span>달마다 센 세금계산서 미수취를 더하면 <b>{won(monthOwed)}</b>이에요. 아래 '모든 달' 숫자는 공급사마다 모든 달을 합쳐 세서, 다른 달에 더 받은 세금계산서만큼({won(netted)}) 적어요.</span>
        </p>
      )}
      {!all && !byMonth.has(period) && loaded && <p className="prc-months-note"><Info size={14} aria-hidden="true" /><span>{monthLabel(period)}은 대조 기간 밖이에요.</span></p>}
      {/* 그 해 통장 합계(2026-12-17) — 판 맨 아래, 숫자 카드 바로 위 */}
      <YearTotals year={year} columns={shown} rows={yearRows} loaded={loaded} thisMonth={thisMonth} withYear={multiYear} />
    </section>
  );
}
