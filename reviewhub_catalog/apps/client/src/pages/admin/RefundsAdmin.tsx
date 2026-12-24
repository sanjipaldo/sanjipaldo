// 환불 송금(관리자 메뉴 발주오라 도매몰 > 매출처(셀러) 다음, /admin/refunds — 2026-12-17 관리자 요청 "매출처가 발주오라에서 취소 요청 →
// 동기화로 DB센터에 모이면, 환불을 은행에서 하나하나 송금하는 게 너무 귀찮다 — 바로빌 송금이 있으면 DB센터에 붙여 달라"):
// 바로빌에는 송금(이체) 기능이 없어 DB센터가 돈을 직접 보내지는 못해요. 대신 한 화면에서
// ① 환불할 것(주문 동기화로 받은 발주오라 취소·반품, 매출처별 금액) ② 매출처 환불 계좌(한 번 적으면 기억) ③ 대량이체 엑셀(은행 기업뱅킹에 한 번에 올리기)
// 또는 한 건씩 '복사' ④ '송금했어요' ⑤ 바로빌로 가져온 통장 출금에서 같은 금액을 찾아 '통장 확인'(출금 대조에도 '매출처 환불'로 저절로).
// 2026-12-24 관리자 요청 "전체를 선택해서 한 개 업체만이 아니라 한 번에 · 송금 기록을 열었을 때 언제 무슨 제품인지 자세하게":
// 목록 위 '송금할 것 모두 고르기'(매출처 전체) · 고른 환불 막대 '고른 N건 송금했어요'(매출처마다 송금 기록 하나 — POST …/refunds/sent-bulk) ·
// 송금 기록 줄을 누르면 펼쳐짐(송금한 날 · 표시한 때 · 받는 계좌 · 통장 확인 · 요청마다 취소/반품 · 요청 시각 · 상품 · 주문일 · 수량 · 금액) · 모두 펼치기.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, CheckCircle2, ChevronDown, ClipboardCopy, Download, Landmark, Pencil, RefreshCw, RotateCcw, Send, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { COMMON_BANKS } from "@repo/shared/supplier-invoice";
import {
  REFUND_BULK_MAX_ITEMS,
  REFUND_MATCH_AFTER_DAYS,
  REFUND_MATCH_BEFORE_DAYS,
  REFUND_STATUS_LABELS,
  REFUND_TAB_LABELS,
  REFUND_TABS,
  REFUND_TYPE_LABELS,
  shiftRefundDate,
  type RefundItemView,
  type RefundSellerView,
  type RefundTab,
  type RefundTransferView,
  type SellerRefundsView
} from "@repo/shared/seller-refunds";
import { apiFetch } from "@/lib/api";
import { Icon3D } from "@/components/icon3d/Icon3D";
import "./refunds-admin.css";

const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "요청을 처리하지 못했습니다.");
  return payload.data;
}

function shortDate(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(5, 10).replace("-", ".");
  return `${date.getMonth() + 1}.${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

// "12.24" · 송금 기록 펼친 칸은 "2026.12.24 (수)"
const dayText = (value: string) => value.slice(5).replace("-", ".");
function fullDayText(value: string) {
  const time = Date.parse(`${value}T12:00:00Z`);
  if (Number.isNaN(time)) return value;
  return `${value.replace(/-/g, ".")} (${"일월화수목금토"[new Date(time).getUTCDay()]})`;
}

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label}을(를) 복사했어요.`);
  } catch {
    window.prompt(`${label} — 길게 눌러 복사해 주세요.`, text);
  }
}

function AccountEditor({ seller, onSaved, onCancel }: { seller: RefundSellerView; onSaved: () => void; onCancel: () => void }) {
  const [bankName, setBankName] = useState(seller.account?.bankName ?? "");
  const [accountNumber, setAccountNumber] = useState(seller.account?.accountNumber ?? "");
  const [accountHolder, setAccountHolder] = useState(seller.account?.accountHolder ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await readData(await apiFetch("/baljuora/admin/refunds/account", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerKey: seller.sellerKey, sellerName: seller.sellerName, bankName, accountNumber, accountHolder })
      }));
      toast.success(`${seller.sellerName} 환불 계좌를 저장했어요. 다음부터 그대로 써요.`);
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "환불 계좌를 저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rfd-account-editor">
      <label>은행<input value={bankName} list="rfd-banks" onChange={(event) => setBankName(event.target.value)} placeholder="예: 국민은행" maxLength={30} /></label>
      <label>계좌번호<input value={accountNumber} inputMode="numeric" onChange={(event) => setAccountNumber(event.target.value)} placeholder="숫자와 - 만" maxLength={30} /></label>
      <label>예금주<input value={accountHolder} onChange={(event) => setAccountHolder(event.target.value)} placeholder="통장 이름" maxLength={40} /></label>
      <datalist id="rfd-banks">{COMMON_BANKS.map((name) => <option key={name} value={name} />)}</datalist>
      <div className="rfd-account-actions">
        <button type="button" className="secondary-action" onClick={onCancel} disabled={busy}>취소</button>
        <button type="button" className="primary-action" onClick={() => void save()} disabled={busy}>{busy ? "저장 중…" : "계좌 저장"}</button>
      </div>
    </div>
  );
}

function SellerCard({ seller, picked, onPick, onChanged }: { seller: RefundSellerView; picked: Set<string>; onPick: (keys: string[], on: boolean) => void; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const todo = seller.items.filter((item) => item.status === "todo" || item.status === "waiting");
  const pickedItems = seller.items.filter((item) => picked.has(item.key));
  const pickedAmount = pickedItems.reduce((sum, item) => sum + item.amount, 0);
  const allPicked = todo.length > 0 && todo.every((item) => picked.has(item.key));

  const markSent = async () => {
    if (pickedItems.length === 0) {
      toast.error("송금한 환불 건을 체크해 주세요.");
      return;
    }
    setBusy(true);
    try {
      await readData(await apiFetch("/baljuora/admin/refunds/sent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerKey: seller.sellerKey, keys: pickedItems.map((item) => item.key) })
      }));
      toast.success(`${seller.sellerName} ${won(pickedAmount)} '송금했어요'로 표시했어요. 바로빌 통장 내역에 출금이 보이면 '통장 확인'으로 바뀌어요.`);
      onPick(pickedItems.map((item) => item.key), false);
      onChanged();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "표시하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };
  const skip = async (item: RefundItemView, clear = false) => {
    try {
      await readData(await apiFetch("/baljuora/admin/refunds/skip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys: [item.key], reason: "송금 안 함(예치금 등)", clear })
      }));
      onChanged();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "바꾸지 못했습니다.");
    }
  };

  const accountText = seller.account ? `${seller.account.bankName} ${seller.account.accountNumber} · 예금주 ${seller.account.accountHolder}` : null;
  return (
    <section className={`rfd-seller${seller.todoCount > 0 ? " has-todo" : ""}`} aria-label={`${seller.sellerName} 환불`}>
      <header className="rfd-seller-head">
        <div className="rfd-seller-name">
          <b>{seller.sellerName}</b>
          <small>{seller.todoCount > 0 ? `송금할 것 ${seller.todoCount}건 · ${won(seller.todoAmount)}` : seller.waitingCount > 0 ? `발주오라 처리 전 ${seller.waitingCount}건` : `송금 ${seller.sentCount}건`}</small>
        </div>
        <div className="rfd-seller-account">
          {editing ? null : accountText ? (
            <>
              <span className="rfd-account"><Landmark size={14} aria-hidden="true" /> {accountText}</span>
              <button type="button" className="rfd-mini" onClick={() => void copy(seller.account!.accountNumber.replace(/\D/g, ""), "계좌번호")}><ClipboardCopy size={13} aria-hidden="true" /> 계좌번호</button>
              <button type="button" className="rfd-mini" onClick={() => setEditing(true)}><Pencil size={13} aria-hidden="true" /> 바꾸기</button>
            </>
          ) : (
            <button type="button" className="rfd-mini is-warn" onClick={() => setEditing(true)}><Landmark size={13} aria-hidden="true" /> 환불 계좌 적기</button>
          )}
        </div>
      </header>
      {editing && <AccountEditor seller={seller} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} />}
      {/* 휴대폰은 표 머리(모두 고르기 칸)가 숨으므로 카드 위에 같은 칸 */}
      {todo.length > 0 && (
        <label className="rfd-pick-all">
          <input type="checkbox" checked={allPicked} onChange={(event) => onPick(todo.map((item) => item.key), event.target.checked)} />
          송금할 것 모두 고르기 <small>{todo.length}건 · {won(todo.reduce((sum, item) => sum + item.amount, 0))}</small>
        </label>
      )}
      <div className="rfd-table-wrap">
        <table className="rfd-table">
          <thead>
            <tr>
              <th className="rfd-check">{todo.length > 0 && <input type="checkbox" checked={allPicked} onChange={(event) => onPick(todo.map((item) => item.key), event.target.checked)} aria-label={`${seller.sellerName} 환불 모두 고르기`} />}</th>
              <th>요청</th><th>상품</th><th>수량</th><th>환불 금액</th><th>상태</th><th aria-label="관리" />
            </tr>
          </thead>
          <tbody>
            {seller.items.map((item) => {
              const pickable = item.status === "todo" || item.status === "waiting";
              return (
                <tr key={item.key} className={`is-${item.status}`}>
                  <td className="rfd-check" data-label="고르기">{pickable && <input type="checkbox" checked={picked.has(item.key)} onChange={(event) => onPick([item.key], event.target.checked)} aria-label={`${item.productName} 환불 고르기`} />}</td>
                  <td data-label="요청"><span className={`rfd-type is-${item.type}`}>{REFUND_TYPE_LABELS[item.type]}</span><small>{shortDate(item.requestedAt)}</small></td>
                  <td data-label="상품" className="rfd-product"><b>{item.productName}</b><small>주문 {item.saleDate.slice(5).replace("-", ".")}{item.supplierName ? ` · ${item.supplierName}` : ""}</small></td>
                  <td data-label="수량">{item.quantity.toLocaleString("ko-KR")}개</td>
                  <td data-label="환불 금액" className="rfd-money"><b>{won(item.amount)}</b>{item.shipping !== 0 && <small>상품 {won(item.goods)} {item.shipping > 0 ? "+" : "−"} 배송비 {won(Math.abs(item.shipping))}</small>}</td>
                  <td data-label="상태"><span className={`rfd-status is-${item.status}`}>{REFUND_STATUS_LABELS[item.status]}</span></td>
                  <td data-label="관리" className="rfd-row-actions">
                    {pickable && <button type="button" className="rfd-mini" onClick={() => void skip(item)} title="발주오라 예치금으로 돌려주는 등 송금하지 않을 때"><Ban size={13} aria-hidden="true" /> 송금 안 함</button>}
                    {item.status === "skipped" && <button type="button" className="rfd-mini" onClick={() => void skip(item, true)}><RotateCcw size={13} aria-hidden="true" /> 되돌리기</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pickedItems.length > 0 && (
        <div className="rfd-seller-foot">
          <span>고른 {pickedItems.length}건 · <b>{won(pickedAmount)}</b></span>
          <button type="button" className="rfd-mini" onClick={() => void copy(String(pickedAmount), "금액")}><ClipboardCopy size={13} aria-hidden="true" /> 금액 복사</button>
          <button type="button" className="primary-action" onClick={() => void markSent()} disabled={busy}><Send size={15} aria-hidden="true" /> {busy ? "표시하는 중…" : "송금했어요"}</button>
        </div>
      )}
    </section>
  );
}

// 송금 기록 한 줄 — 누르면 펼쳐서 언제·무슨 상품을 환불했는지(2026-12-24)
function TransferRow({ transfer, open, onToggle, onUndo }: { transfer: RefundTransferView; open: boolean; onToggle: () => void; onUndo: (id: string) => void }) {
  const panelId = `rfd-transfer-${transfer.id}`;
  const count = transfer.itemKeys.length;
  const first = transfer.items[0];
  const summary = first ? `${first.productName}${count > 1 ? ` 외 ${count - 1}건` : ""}` : null;
  const confirmed = transfer.status === "confirmed";
  return (
    <li className={`is-${transfer.status}${open ? " is-open" : ""}`}>
      <div className="rfd-transfer-row">
        <button type="button" className="rfd-transfer-toggle" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
          <span className={`rfd-status is-${confirmed ? "confirmed" : "sent"}`}>{confirmed ? "통장 확인" : "송금했어요"}</span>
          <b>{transfer.sellerName}</b>
          <span className="rfd-transfer-meta">{won(transfer.amount)} · {dayText(transfer.date)} · {count}건{transfer.accountLabel ? ` · ${transfer.accountLabel}` : ""}</span>
          {summary && <span className="rfd-transfer-summary">{summary}</span>}
          <span className="rfd-transfer-open">{open ? "접기" : "자세히"}<ChevronDown size={15} aria-hidden="true" /></span>
        </button>
        {!transfer.bankMatch && <button type="button" className="rfd-mini" onClick={() => onUndo(transfer.id)}><Undo2 size={13} aria-hidden="true" /> 되돌리기</button>}
      </div>
      {transfer.bankMatch && !open && <small className="rfd-transfer-bank">통장 출금 {dayText(transfer.bankMatch.date)}{transfer.bankMatch.name ? ` · ${transfer.bankMatch.name}` : ""}</small>}
      {open && (
        <div id={panelId} className="rfd-transfer-detail" role="region" aria-label={`${transfer.sellerName} 송금 자세히`}>
          <dl className="rfd-transfer-facts">
            <div><dt>송금한 날</dt><dd>{fullDayText(transfer.date)}</dd></div>
            <div><dt>'송금했어요' 표시</dt><dd>{shortDate(transfer.at)}{transfer.by ? ` · ${transfer.by}` : ""}</dd></div>
            <div><dt>받는 계좌</dt><dd>{transfer.accountLabel ?? <span className="is-mute">계좌를 적기 전에 표시함</span>}</dd></div>
            <div>
              <dt>통장 확인</dt>
              <dd>{transfer.bankMatch
                ? <span className="rfd-ok"><CheckCircle2 size={13} aria-hidden="true" /> {fullDayText(transfer.bankMatch.date)} 출금 {won(transfer.bankMatch.amount)}{transfer.bankMatch.name ? ` · ${transfer.bankMatch.name}` : ""}</span>
                : <span className="is-mute">아직 못 찾았어요 · 바로빌 통장 출금에서 {dayText(shiftRefundDate(transfer.date, -REFUND_MATCH_BEFORE_DAYS))}~{dayText(shiftRefundDate(transfer.date, REFUND_MATCH_AFTER_DAYS))} 같은 금액을 찾아요</span>}</dd>
            </div>
            {transfer.memo && <div><dt>메모</dt><dd>{transfer.memo}</dd></div>}
          </dl>
          <div className="rfd-table-wrap">
            <table className="rfd-table rfd-detail-table">
              <thead><tr><th>요청</th><th>상품</th><th>수량</th><th>환불 금액</th></tr></thead>
              <tbody>
                {transfer.items.map((item) => (
                  <tr key={item.key}>
                    <td data-label="요청"><span className={`rfd-type is-${item.type}`}>{REFUND_TYPE_LABELS[item.type]}</span><small>요청 {shortDate(item.requestedAt)}{item.confirmedAt ? ` · 처리 ${shortDate(item.confirmedAt)}` : ""}</small></td>
                    <td data-label="상품" className="rfd-product"><b>{item.productName}</b><small>주문 {dayText(item.saleDate)}{item.supplierName ? ` · ${item.supplierName}` : ""}</small></td>
                    <td data-label="수량">{item.quantity.toLocaleString("ko-KR")}개</td>
                    <td data-label="환불 금액" className="rfd-money"><b>{won(item.amount)}</b>{item.shipping !== 0 && <small>상품 {won(item.goods)} {item.shipping > 0 ? "+" : "−"} 배송비 {won(Math.abs(item.shipping))}</small>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={3}>합계 {count}건</td><td className="rfd-money"><b>{won(transfer.amount)}</b></td></tr></tfoot>
            </table>
          </div>
          {transfer.missingItems > 0 && <p className="rfd-detail-missing">요청 {transfer.missingItems}건은 주문 줄에서 찾지 못했어요(주문 동기화 기간 밖이거나 발주오라에서 지운 주문). 금액 합계는 송금할 때 그대로예요.</p>}
        </div>
      )}
    </li>
  );
}

export function RefundsAdmin() {
  const [tab, setTab] = useState<RefundTab>("todo");
  const [data, setData] = useState<SellerRefundsView | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [openTransfers, setOpenTransfers] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ tab });
      if (range) { params.set("from", range.from); params.set("to", range.to); }
      const next = await readData<SellerRefundsView>(await apiFetch(`/baljuora/admin/refunds?${params.toString()}`, { silent: true }));
      setData(next);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "환불 목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [tab, range]);

  useEffect(() => { void load(); }, [load]);

  const onPick = (keys: string[], on: boolean) => setPicked((current) => {
    const next = new Set(current);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    return next;
  });

  const pickedTotal = useMemo(() => {
    if (!data) return { count: 0, amount: 0, sellers: 0, waiting: 0, noAccount: 0 };
    let count = 0;
    let amount = 0;
    let waiting = 0;
    const sellers = new Set<string>();
    const noAccount = new Set<string>();
    for (const seller of data.sellers) for (const item of seller.items) if (picked.has(item.key)) {
      count += 1;
      amount += item.amount;
      if (item.status === "waiting") waiting += 1;
      sellers.add(seller.sellerKey);
      if (!seller.account) noAccount.add(seller.sellerKey);
    }
    return { count, amount, sellers: sellers.size, waiting, noAccount: noAccount.size };
  }, [data, picked]);

  // 목록 위 '모두 고르기'(매출처 전체 — 2026-12-24): 이 탭에 보이는 고를 수 있는 환불(송금할 것 · 처리 전)
  const pickable = useMemo(() => {
    const items = (data?.sellers ?? []).flatMap((seller) => seller.items.filter((item) => item.status === "todo" || item.status === "waiting"));
    return { keys: items.map((item) => item.key), amount: items.reduce((sum, item) => sum + item.amount, 0), sellers: (data?.sellers ?? []).filter((seller) => seller.items.some((item) => item.status === "todo" || item.status === "waiting")).length };
  }, [data]);
  const everyPicked = pickable.keys.length > 0 && pickable.keys.every((key) => picked.has(key));
  const somePicked = pickable.keys.some((key) => picked.has(key));

  // 고른 환불을 한 번에 '송금했어요'(여러 매출처 — 매출처마다 송금 기록 하나)
  const markAllSent = async () => {
    const keys = data ? data.sellers.flatMap((seller) => seller.items.filter((item) => picked.has(item.key) && (item.status === "todo" || item.status === "waiting")).map((item) => item.key)) : [];
    if (keys.length === 0) {
      toast.error("송금한 환불 건을 체크해 주세요.");
      return;
    }
    if (keys.length > REFUND_BULK_MAX_ITEMS) {
      toast.error(`한 번에 ${REFUND_BULK_MAX_ITEMS.toLocaleString("ko-KR")}건까지 표시할 수 있어요.`);
      return;
    }
    const notes = [
      pickedTotal.waiting > 0 ? `발주오라 처리 전 ${pickedTotal.waiting}건도 함께 표시돼요.` : "",
      pickedTotal.noAccount > 0 ? `환불 계좌를 안 적은 곳 ${pickedTotal.noAccount}곳은 계좌 없이 기록돼요.` : ""
    ].filter(Boolean).join("\n");
    if (!window.confirm(`고른 환불 ${keys.length}건(매출처 ${pickedTotal.sellers}곳 · 합계 ${won(pickedTotal.amount)})을 '송금했어요'로 표시할까요?\n은행에서 송금을 마친 뒤에 눌러 주세요. 매출처마다 송금 기록이 하나씩 생기고, 바로빌 통장 출금이 보이면 '통장 확인'으로 바뀌어요.${notes ? `\n${notes}` : ""}`)) return;
    setBulkBusy(true);
    try {
      const result = await readData<{ sellers: number; count: number; amount: number }>(await apiFetch("/baljuora/admin/refunds/sent-bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys })
      }));
      toast.success(`${result.sellers}곳 · ${result.count}건 · ${won(result.amount)}을 '송금했어요'로 표시했어요. 아래 송금 기록에서 매출처마다 펼쳐 볼 수 있어요.`);
      setPicked(new Set());
      void load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "표시하지 못했습니다.");
    } finally {
      setBulkBusy(false);
    }
  };

  const toggleTransfer = (id: string) => setOpenTransfers((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const downloadBulk = async () => {
    try {
      const response = await apiFetch("/baljuora/admin/refunds/bulk-file", { method: "POST", silent: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keys: [...picked] }) });
      if (!response.ok) await readData(response);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `환불_대량이체_${new Date().toISOString().slice(0, 10)}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast.success("대량이체 엑셀을 받았어요. 은행 기업뱅킹 '대량이체'에 올려 송금한 뒤 '고른 환불 송금했어요'를 한 번 눌러 주세요.");
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "대량이체 파일을 만들지 못했습니다.");
    }
  };

  const undo = async (transferId: string) => {
    try {
      await readData(await apiFetch("/baljuora/admin/refunds/undo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transferId }) }));
      toast.success("'송금했어요'를 되돌렸어요.");
      void load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "되돌리지 못했습니다.");
    }
  };

  const totals = data?.totals;
  return (
    <div className="rfd-page">
      <div className="admin-page-heading">
        <div><span>SELLER REFUNDS</span><h1>환불 송금</h1><p>주문 동기화로 받은 발주오라 취소·반품을 매출처별로 모아, 환불 계좌·대량이체 엑셀·송금 확인까지 한 화면에서 해요.</p></div>
        <button type="button" className="outline-button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> {loading ? "불러오는 중…" : "새로 고침"}</button>
      </div>
      <p className="rfd-notice"><Landmark size={16} aria-hidden="true" /><span><b>바로빌에는 송금(이체) 기능이 없어요.</b> 돈은 은행에서 보내고, DB센터는 <b>대량이체 엑셀</b>(기업뱅킹 '대량이체'에 한 번에 올리기)·계좌 복사·<b>통장 확인</b>(바로빌 통장 출금과 저절로 맞춤)을 도와드려요. 버튼 한 번에 보내는 '진짜 송금'은 은행 API나 지급대행 계약이 있으면 붙일 수 있어요.</span></p>
      {error && <p className="rfd-error" role="alert">{error}</p>}
      {data && !data.csReady && <p className="rfd-warn">취소·반품 요청을 아직 읽지 못했어요. 운영 홈 '주문 동기화'를 한 번 해 주세요(발주오라 취소·반품 요청이 함께 들어와요).</p>}
      {totals && (
        <div className="rfd-cards">
          <article className="rfd-card is-todo"><Icon3D name="money-bag" tone="rose" size="sm" /><div><span>송금할 것</span><b>{won(totals.todoAmount)}</b><small>{totals.todoSellers}곳 · {totals.todoCount}건{totals.missingAccounts > 0 ? ` · 계좌 없는 곳 ${totals.missingAccounts}` : ""}</small></div></article>
          <article className="rfd-card is-waiting"><Icon3D name="hourglass" tone="amber" size="sm" /><div><span>발주오라 처리 전</span><b>{won(totals.waitingAmount)}</b><small>{totals.waitingCount}건 · 발주오라에서 취소·반품 승인 뒤 송금</small></div></article>
          <article className="rfd-card is-sent"><Icon3D name="check-mark-button" tone="green" size="sm" /><div><span>송금 · 통장 확인</span><b>{won(totals.sentAmount)}</b><small>{totals.sentCount}건 · 통장 확인 {totals.confirmedCount}건</small></div></article>
        </div>
      )}
      <div className="rfd-toolbar">
        <div className="rfd-tabs" role="tablist" aria-label="환불 상태">
          {REFUND_TABS.map((value) => <button key={value} type="button" role="tab" aria-selected={tab === value} className={tab === value ? "is-on" : ""} onClick={() => { setTab(value); setPicked(new Set()); }}>{REFUND_TAB_LABELS[value]}</button>)}
        </div>
        {data && (
          <div className="rfd-range">
            <input type="date" value={range?.from ?? data.from} onChange={(event) => setRange({ from: event.target.value, to: range?.to ?? data.to })} aria-label="시작일" />
            <span>~</span>
            <input type="date" value={range?.to ?? data.to} onChange={(event) => setRange({ from: range?.from ?? data.from, to: event.target.value })} aria-label="끝날" />
          </div>
        )}
      </div>
      {pickedTotal.count > 0 && (
        <div className="rfd-pickbar" role="region" aria-label="고른 환불">
          <span>고른 환불 <b>{pickedTotal.count}건</b> · {pickedTotal.sellers}곳 · <b>{won(pickedTotal.amount)}</b></span>
          <button type="button" className="secondary-action is-light" onClick={() => void downloadBulk()}><Download size={15} aria-hidden="true" /> 대량이체 엑셀 받기</button>
          <button type="button" className="primary-action" onClick={() => void markAllSent()} disabled={bulkBusy}><Send size={15} aria-hidden="true" /> {bulkBusy ? "표시하는 중…" : `고른 ${pickedTotal.count}건 송금했어요`}</button>
          <button type="button" className="secondary-action rfd-pick-clear" onClick={() => setPicked(new Set())}>고르기 풀기</button>
        </div>
      )}
      {data && pickable.keys.length > 0 && (
        <label className={`rfd-pick-every${everyPicked ? " is-on" : ""}`}>
          <input
            type="checkbox"
            aria-label={tab === "todo" ? "매출처 전체 송금할 것 모두 고르기" : "매출처 전체 고를 수 있는 환불 모두 고르기"}
            checked={everyPicked}
            ref={(element) => { if (element) element.indeterminate = somePicked && !everyPicked; }}
            onChange={(event) => onPick(pickable.keys, event.target.checked)}
          />
          <span><b>{tab === "todo" ? "송금할 것 모두 고르기" : "고를 수 있는 환불 모두 고르기"}</b><small>매출처 {pickable.sellers}곳 · {pickable.keys.length}건 · {won(pickable.amount)}</small></span>
        </label>
      )}
      {!data && !error && <div className="admin-loading inline"><div className="spinner" /><span>환불 목록을 불러오는 중…</span></div>}
      {data && data.sellers.length === 0 && (
        <div className="empty-state rfd-empty"><CheckCircle2 size={28} /><strong>{tab === "todo" ? "지금 송금할 환불이 없어요." : "이 기간에 해당하는 환불이 없어요."}</strong><span>{data.from} ~ {data.to} · 주문 동기화를 하면 발주오라 취소·반품이 새로 들어와요.</span></div>
      )}
      {data?.sellers.map((seller) => <SellerCard key={seller.sellerKey} seller={seller} picked={picked} onPick={onPick} onChanged={() => void load()} />)}
      {data && data.transfers.length > 0 && (
        <section className="admin-card rfd-transfers" aria-labelledby="rfd-transfers-title">
          <div className="card-heading">
            <div><h2 id="rfd-transfers-title">송금 기록</h2><p>'송금했어요'로 표시한 송금이에요. 줄을 누르면 언제·무슨 상품을 환불했는지 펼쳐 보여요. 바로빌 통장 출금에서 같은 금액·받는 분을 찾으면 '통장 확인'으로 바뀌고 출금 대조에도 '매출처 환불'로 들어가요{data.bankSyncedAt ? ` · 마지막 통장 가져오기 ${shortDate(data.bankSyncedAt)}` : ""}.</p></div>
            <button type="button" className="rfd-mini" onClick={() => setOpenTransfers(openTransfers.size >= data.transfers.length ? new Set() : new Set(data.transfers.map((transfer) => transfer.id)))}>
              <ChevronDown size={14} aria-hidden="true" className={openTransfers.size >= data.transfers.length ? "is-up" : ""} /> {openTransfers.size >= data.transfers.length ? "모두 접기" : "모두 펼치기"}
            </button>
          </div>
          <ul>
            {data.transfers.map((transfer) => <TransferRow key={transfer.id} transfer={transfer} open={openTransfers.has(transfer.id)} onToggle={() => toggleTransfer(transfer.id)} onUndo={(id) => void undo(id)} />)}
          </ul>
        </section>
      )}
    </div>
  );
}
