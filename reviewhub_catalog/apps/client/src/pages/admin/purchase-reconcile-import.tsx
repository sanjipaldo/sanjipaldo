// 출금 대조 '예전 내역 올리기' 창(2026-12-15 네 번째 요청 "1월부터 쭉 보이게 — 그래야 정산이 정확"). 바로빌이 주지 않는 예전 통장 출금(계좌 등록
// 석 달 전보다 앞 · 바로빌에 없는 기업은행 계좌)과 받은 매입 세금계산서를 엑셀(.xlsx)·CSV로 올려 대조에 넣어요(서버 services/reconcile-import.ts).
//  · 파일 고르기 → 미리보기(새로 넣을 줄 · 이미 있는 줄 · 건너뛴 줄 · 기간 · 계좌/발행처마다) → 'N건 넣기' → 대조 다시 읽기
//  · 올린 기록(최근 10개)과 기록마다 지우기(되묻기)
//  · 2026-12-16(관리자 "홈택스에서 바로 받은 매입 세금계산서 — xls로 업로드 가능하게"): 홈택스 예전 엑셀(.xls) 그대로 · 같은 종류 파일 여러 개를
//    한 번에(기간을 나눠 받은 파일 · 전자세금계산서와 전자계산서) — 보내기 전에 파일 수·크기를 서버와 같은 한도로 먼저 봐요
//  · 같은 날 "그 달 총 입금금액 · 총 출금금액": 통장 파일의 입금 줄도 넣어 달마다 대조 판 '총 입금'에 더함(출금 대조에는 안 씀) — 미리보기에 입금 줄 ·
//    출금이 모두 이미 있어도 입금만 새로 있으면 넣을 수 있음(예전에 출금만 넣은 파일을 다시 올릴 때) · 올린 기록에 입금 수 · 입금 전 기록은 '출금만'
import { useCallback, useEffect, useRef, useState } from "react";
import { FileSpreadsheet, Loader2, RotateCcw, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { RECONCILE_START_DATE } from "@repo/shared/purchase-reconcile";
import {
  RECONCILE_IMPORT_KIND_LABELS,
  RECONCILE_IMPORT_MAX_BYTES,
  RECONCILE_IMPORT_MAX_FILES,
  RECONCILE_IMPORT_MAX_TOTAL_BYTES,
  type ReconcileImportRecord,
  type ReconcileImportView
} from "@repo/shared/reconcile-import";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { RECONCILE_API, dayText, stampText } from "./purchase-reconcile-parts";
import { readData, won } from "./sales-admin-shared";

const count = (value: number) => value.toLocaleString("ko-KR");
const ACCEPT = ".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv";
const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)}MB`;

/** 고른 파일 먼저 보기(서버와 같은 한도 — 보내기 전에 알려 줌) */
export function importPickProblem(files: File[]): string {
  if (files.length > RECONCILE_IMPORT_MAX_FILES) return `파일은 한 번에 ${RECONCILE_IMPORT_MAX_FILES}개까지 고를 수 있어요(고른 파일 ${count(files.length)}개). 나눠서 올려 주세요.`;
  const empty = files.find((item) => item.size === 0);
  if (empty) return `${empty.name}: 빈 파일이에요.`;
  const big = files.find((item) => item.size > RECONCILE_IMPORT_MAX_BYTES);
  if (big) return `${big.name}: 파일은 ${megabytes(RECONCILE_IMPORT_MAX_BYTES)}까지 올릴 수 있어요.`;
  if (files.length > 1 && files.reduce((sum, item) => sum + item.size, 0) > RECONCILE_IMPORT_MAX_TOTAL_BYTES) {
    return `한 번에 고른 파일이 합쳐서 ${megabytes(RECONCILE_IMPORT_MAX_TOTAL_BYTES)}를 넘어요. 두세 번에 나눠서 올려 주세요.`;
  }
  return "";
}

/** 고른 파일 이름(여러 개면 '첫 파일 외 N개') */
export const importFilesLabel = (files: Array<{ name: string }>) => (files.length <= 1 ? files[0]?.name ?? "" : `${files[0].name} 외 ${count(files.length - 1)}개`);

/** 매입 세금계산서 파일에 전자세금계산서·전자계산서 한쪽이 없을 때(홈택스는 둘을 따로 내려받음) */
function invoiceTypeNote(view: ReconcileImportView) {
  const types = view.kind === "invoices" ? view.invoiceTypes : undefined;
  if (!types || types.taxable + types.exempt === 0) return "";
  if (types.exempt === 0) return "고른 파일에는 전자계산서(면세)가 없어요. 면세로 받는 곳(농산물·수산물 등)이 있으면 홈택스에서 '전자계산서' 목록도 따로 내려받아 함께 올려 주세요.";
  if (types.taxable === 0) return "고른 파일에는 전자세금계산서(과세)가 없어요. 홈택스에서 '전자세금계산서' 목록도 따로 내려받아 함께 올려 주세요.";
  return "";
}
const rangeText = (from: string | null, to: string | null) => (from && to ? (from === to ? dayText(from) : `${dayText(from)} ~ ${dayText(to)}`) : "");

function skippedText(view: ReconcileImportView) {
  const { skipped } = view;
  return [
    // 2026-12-16부터 입금 줄은 건너뛰지 않고 따로 넣음(view.deposits) — 그 칸이 없는 응답만 예전처럼
    skipped.deposits > 0 && !view.deposits ? `입금 ${count(skipped.deposits)}줄` : "",
    skipped.early > 0 ? `대조 시작(${dayText(RECONCILE_START_DATE)}) 전 ${count(skipped.early)}줄` : "",
    skipped.sales > 0 ? `우리가 발행한 매출 세금계산서 ${count(skipped.sales)}장` : "",
    skipped.invalid > 0 ? `날짜·금액을 읽지 못한 줄 ${count(skipped.invalid)}줄(합계 줄 등)` : ""
  ].filter(Boolean).join(" · ");
}

/** 새로 넣을 통장 입금 줄 수(통장 파일만 — 세금계산서·예전 응답은 0) */
const newDepositsOf = (view: ReconcileImportView | null) => (view?.kind === "bank" ? view.deposits?.newRows ?? 0 : 0);

/** 넣기 버튼 글자 — 출금(·장) · 입금 */
function applyLabel(view: ReconcileImportView, unit: string) {
  const deposits = newDepositsOf(view);
  if (view.newRows === 0 && deposits === 0) return "새로 넣을 것 없음";
  if (deposits === 0) return `${count(view.newRows)}${unit} 넣기`;
  if (view.newRows === 0) return `입금 ${count(deposits)}건 넣기`;
  return `출금 ${count(view.newRows)}건 · 입금 ${count(deposits)}건 넣기`;
}

/** 넣은 뒤 알림 글자 */
function appliedText(view: ReconcileImportView) {
  const deposits = newDepositsOf(view);
  if (view.kind === "bank" && deposits > 0) return view.newRows > 0 ? `통장 출금 ${count(view.newRows)}건 · 입금 ${count(deposits)}건을 넣었어요.` : `통장 입금 ${count(deposits)}건을 넣었어요.`;
  return `${RECONCILE_IMPORT_KIND_LABELS[view.kind]} ${count(view.newRows)}${view.kind === "bank" ? "건" : "장"}을 넣었어요.`;
}

export function ReconcileImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<ReconcileImportView | null>(null);
  const [done, setDone] = useState<ReconcileImportView | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [records, setRecords] = useState<ReconcileImportRecord[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);

  const loadRecords = useCallback(async () => {
    try {
      setRecords(await readData<ReconcileImportRecord[]>(await apiFetch(`${RECONCILE_API}/imports`, { silent: true })));
    } catch {
      setRecords([]);
    }
  }, []);
  useEffect(() => { void loadRecords(); }, [loadRecords]);

  const send = async (picked: File[], apply: boolean) => {
    const form = new FormData();
    for (const item of picked) form.append("file", item);
    if (apply) form.set("apply", "1");
    return readData<ReconcileImportView>(await apiFetch(`${RECONCILE_API}/import`, { method: "POST", body: form, silent: true }));
  };

  const pick = async (list: FileList | null) => {
    // 고른 파일을 먼저 옮겨 두고 칸을 비워요(같은 파일을 다시 골라도 다시 읽게)
    const picked = list ? Array.from(list) : [];
    if (inputRef.current) inputRef.current.value = "";
    if (picked.length === 0) return;
    setFiles(picked);
    setPreview(null);
    setDone(null);
    const problem = importPickProblem(picked);
    setError(problem);
    if (problem) return;
    setBusy("preview");
    try {
      setPreview(await send(picked, false));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "파일을 읽지 못했어요.");
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    if (files.length === 0 || !preview || (preview.newRows === 0 && newDepositsOf(preview) === 0)) return;
    setBusy("apply");
    setError("");
    try {
      const result = await send(files, true);
      setDone(result);
      setPreview(null);
      toast.success(appliedText(result));
      onImported();
      void loadRecords();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "넣지 못했어요.");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (record: ReconcileImportRecord) => {
    setRemoving(record.id);
    try {
      const result = await readData<{ removed: number; kept: number }>(await apiFetch(`${RECONCILE_API}/imports/${record.id}/remove`, { method: "POST", silent: true }));
      // 입금도 넣은 통장 기록은 지운 줄 수에 입금이 들어 있음
      const what = record.kind === "bank" && (record.deposits ?? 0) > 0 ? `통장 내역 ${count(result.removed)}줄(출금·입금)` : `${RECONCILE_IMPORT_KIND_LABELS[record.kind]} ${count(result.removed)}${record.kind === "bank" ? "건" : "장"}`;
      toast.success(`올린 ${what}을 지웠어요.${result.kept > 0 ? ` 바로빌이 그 뒤 가져온 ${count(result.kept)}장은 남겼어요.` : ""}`);
      setAsking(null);
      onImported();
      void loadRecords();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "지우지 못했어요.");
    } finally {
      setRemoving(null);
    }
  };

  const view = preview ?? done;
  const unit = view?.kind === "invoices" ? "장" : "건";
  return (
    <AdminSheetModal
      kicker="출금 대조"
      title="예전 내역 올리기"
      description="바로빌이 주지 않는 예전 통장 출금과 받은 매입 세금계산서를 엑셀(.xlsx · .xls)·CSV 파일로 한 번 넣어요."
      onClose={onClose}
      className="pri-modal"
      footer={(
        <>
          <button type="button" className="outline-button" onClick={onClose}>닫기</button>
          {preview && (
            <button type="button" className="primary-action" onClick={() => void apply()} disabled={busy !== null || (preview.newRows === 0 && newDepositsOf(preview) === 0)}>
              {busy === "apply" ? <Loader2 size={15} className="prc-spin" aria-hidden="true" /> : <Upload size={15} aria-hidden="true" />}
              {" "}{applyLabel(preview, unit)}
            </button>
          )}
        </>
      )}
    >
      <div className="pri-intro">
        <p>바로빌 계좌조회는 계좌를 등록한 날의 <b>약 석 달 전부터</b>만 통장 내역을 줘요. 그 전 출금과 바로빌에 없는 계좌(기업은행 등)의 출금, 그때 받은 세금계산서는 여기서 올리면 대조에 들어가요.</p>
        <ul>
          <li><b>통장 거래내역</b> — 은행 인터넷뱅킹 '거래내역 조회'에서 받은 엑셀 원본(거래일시 · 출금액 · 입금액 · 받는 분 또는 거래내용 칸). 출금은 대조에, <b>입금은 달마다 대조 판 '총 입금'</b>에 들어가요.</li>
          <li><b>매입 세금계산서</b> — 홈택스 '전자(세금)계산서 목록 조회 › 매입'에서 받은 엑셀을 <b>.xls 그대로</b>(승인번호 · 작성일자 · 공급자 사업자등록번호 · 합계금액 칸). 홈택스는 <b>전자세금계산서</b>(과세)와 <b>전자계산서</b>(면세)를 따로 내려받으니 둘 다 받아 주세요.</li>
          <li>기간을 나눠 받은 파일은 <b>여러 개를 한 번에</b> 골라도 돼요(같은 종류 {RECONCILE_IMPORT_MAX_FILES}개까지 · 파일끼리 겹친 줄은 한 번만).</li>
          <li>이미 들어 있는 출금·입금·세금계산서(바로빌로 가져온 것 · 전에 올린 것)는 건너뛰어요 — 예전에 출금만 넣은 파일을 다시 올리면 입금만 새로 들어가요. 넣기 전에 무엇이 들어가는지 먼저 보여 드려요.</li>
        </ul>
      </div>

      <div className="pri-pick">
        <input ref={inputRef} id="pri-file" type="file" multiple accept={ACCEPT} hidden onChange={(event) => void pick(event.target.files)} />
        <button type="button" className="outline-button" onClick={() => inputRef.current?.click()} disabled={busy !== null}>
          {busy === "preview" ? <Loader2 size={15} className="prc-spin" aria-hidden="true" /> : <FileSpreadsheet size={15} aria-hidden="true" />}
          {" "}{files.length > 0 ? "다른 파일 고르기" : "엑셀·CSV 파일 고르기"}
        </button>
        {files.length > 0 && <span className="pri-file" title={files.map((item) => item.name).join("\n")}>{importFilesLabel(files)}</span>}
      </div>

      {error && <p className="prc-notice pri-error" role="alert"><span>{error}</span></p>}

      {view && (
        <section className={`pri-result${done ? " is-done" : ""}`} aria-live="polite">
          <header>
            <b>{done ? "넣었어요" : "미리보기"} · {RECONCILE_IMPORT_KIND_LABELS[view.kind]}{view.files > 1 ? ` · 파일 ${count(view.files)}개` : ""}</b>
            {view.from && <small>{rangeText(view.from, view.to)}</small>}
          </header>
          {/* 입금 줄도 있는 통장 파일(2026-12-16)이면 세 칸은 출금이라고 적음 — 입금은 아래 줄 */}
          <dl className="pri-nums">
            <div className="is-new"><dt>{done ? "넣은" : "새로 넣을"} {view.deposits ? "출금" : "것"}</dt><dd>{count(view.newRows)}{unit}<small>{won(view.newAmount)}</small></dd></div>
            <div><dt>{view.deposits ? "이미 있는 출금" : "이미 있음"}</dt><dd>{count(view.duplicates)}{unit}<small>{view.files > 1 ? "바로빌·전에 올린 것·겹친 줄" : "바로빌·전에 올린 것"}</small></dd></div>
            <div><dt>{view.deposits ? "파일의 출금 줄" : "파일 줄"}</dt><dd>{count(view.fileRows)}{unit}</dd></div>
          </dl>
          {view.kind === "bank" && view.deposits && view.deposits.fileRows > 0 && (
            <p className="pri-deposits">
              <b>입금</b>
              <span>
                <span>
                  {done ? "넣은 것" : "새로 넣을 것"} <strong>{count(view.deposits.newRows)}건</strong> {won(view.deposits.newAmount)}
                  {" · "}이미 있음 {count(view.deposits.duplicates)}건
                  {view.deposits.early > 0 ? ` · 대조 시작(${dayText(RECONCILE_START_DATE)}) 전 ${count(view.deposits.early)}건` : ""}
                </span>
                <small>출금 대조에는 쓰지 않고 달마다 대조 판 '총 입금'에 더해요.</small>
              </span>
            </p>
          )}
          {skippedText(view) && <p className="pri-skip">건너뜀: {skippedText(view)}</p>}
          {invoiceTypeNote(view) && <p className="pri-note" role="note">{invoiceTypeNote(view)}</p>}
          {view.groups.length > 0 && (
            <ul className="pri-groups" aria-label={view.kind === "bank" ? "계좌마다" : "발행처마다"}>
              {view.groups.map((group) => (
                <li key={group.label}><span>{group.label}</span><b>{count(group.count)}{unit}</b><em>{won(group.amount)}</em></li>
              ))}
            </ul>
          )}
          {!done && view.sample.length > 0 && (
            <ul className="pri-sample" aria-label="새로 넣을 것 앞 5개">
              {view.sample.map((row, index) => (
                <li key={`${row.date}-${index}`}><span>{dayText(row.date)}</span><span className="pri-text">{row.text}</span><b>{won(row.amount)}</b></li>
              ))}
            </ul>
          )}
          {view.problems.length > 0 && (
            <p className="pri-skip">읽지 못한 줄 예: {view.problems.slice(0, 3).map((item) => `${item.file ? `${item.file} ` : ""}${item.line}번째 줄 — ${item.text}`).join(" · ")}</p>
          )}
          {done && <p className="pri-done-note">대조 화면에 바로 들어갔어요. 잘못 올렸으면 아래 '올린 기록'에서 지울 수 있어요.</p>}
        </section>
      )}

      <section className="pri-records" aria-label="올린 기록">
        <h3>올린 기록</h3>
        {records === null ? (
          <p className="pri-empty"><Loader2 size={14} className="prc-spin" aria-hidden="true" /> 읽는 중…</p>
        ) : records.length === 0 ? (
          <p className="pri-empty">아직 올린 파일이 없어요.</p>
        ) : (
          <ul>
            {records.map((record) => (
              <li key={record.id} className={record.removedAt ? "is-removed" : ""}>
                <div className="pri-rec-text">
                  <b>
                    {RECONCILE_IMPORT_KIND_LABELS[record.kind]} {count(record.rows)}{record.kind === "bank" ? "건" : "장"}
                    {record.kind === "bank" && (record.deposits ?? 0) > 0 ? ` · 입금 ${count(record.deposits ?? 0)}건` : ""}
                    {(record.files ?? 1) > 1 ? ` · 파일 ${count(record.files ?? 1)}개` : ""}
                    {/* 입금을 함께 넣기 전(2026-12-16 전)에 올린 통장 기록 — 같은 파일을 다시 올리면 입금이 채워짐 */}
                    {record.kind === "bank" && record.deposits === undefined && !record.removedAt ? <em className="pri-old">출금만</em> : null}
                  </b>
                  <small>{[rangeText(record.from, record.to), won(record.amount), record.kind === "bank" && (record.deposits ?? 0) > 0 ? `입금 ${won(record.depositAmount ?? 0)}` : "", `${stampText(record.at)}${record.by ? ` · ${record.by}` : ""}`].filter(Boolean).join(" · ")}</small>
                </div>
                {record.removedAt ? (
                  <em className="pri-removed">지움 · {stampText(record.removedAt)}</em>
                ) : asking === record.id ? (
                  <span className="pri-ask">
                    <span>이 기록으로 넣은 것을 지울까요?</span>
                    <button type="button" className="outline-button pri-danger" onClick={() => void remove(record)} disabled={removing !== null}>
                      {removing === record.id ? <Loader2 size={14} className="prc-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />} 지우기
                    </button>
                    <button type="button" className="outline-button" onClick={() => setAsking(null)} disabled={removing !== null}><RotateCcw size={14} aria-hidden="true" /> 그대로</button>
                  </span>
                ) : (
                  <button type="button" className="outline-button pri-remove" onClick={() => setAsking(record.id)} disabled={removing !== null || (record.rows === 0 && (record.deposits ?? 0) === 0)}>
                    <Trash2 size={14} aria-hidden="true" /> 지우기
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </AdminSheetModal>
  );
}
