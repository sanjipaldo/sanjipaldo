// 바로빌 발행(2026-12-10 관리자 요청 "기획을 잡고, 작업을 하나씩" — ② 매출처 세금계산서(과세)·계산서(면세) · 같은 날 "클로브는 전부 삭제, 바로빌 하나만" —
// ③ 매입처 판매 수수료 세금계산서 · 기간 발행("12월 1일~11일까지 발행하면 12일부터 이어서")).
// 세금계산서 메뉴에서 고른 거래처의 세금계산서를 바로빌로 바로 발행(RegistAndIssueTaxInvoice)하고, 국세청 전송 상태·승인번호를
// 확인하고(GetTaxInvoiceStatesEX), 국세청 전송 전이면 발행 취소(ProcTaxInvoice ISSUE_CANCEL)합니다. 화면 pages/admin/tax-invoice-barobill-issue.tsx.
//  · 무엇을 낼지는 services/tax-invoice-records.ts taxInvoiceIssuePlan(매출처 = 아직 발행하지 않은 기간 · 매입처 = 판매 수수료 · 정산서 판매 수수료).
//  · 시험 서버(BAROBILL_ENV=test): 세금계산서 기록(tax_invoice_records)을 바꾸지 않음 · 받는 사람 메일은 '시험 발행 받는 메일'(없으면 공급자 이메일)로
//    바꿔 보냄 — 시험 서버도 실제로 메일을 보내서 거래처에 시험 세금계산서 메일이 가지 않게.
//  · 운영 서버(live): 기록을 '바로빌 발행 전'(method barobill)으로 남긴 뒤 발행 → 성공하면 발행 완료(오늘) · 국세청 전송 완료면 승인번호 ·
//    발행 취소하면 발행 전으로. 관리번호 = 기록 id로 정해(barobillRecordMgtKey) 같은 기록을 두 번 발행하지 않음(바로빌이 같은 관리번호를 거절).
//  · 발행 한 장마다 결과를 baljuora_sync_store "barobill_docs:<env>:<side>:<month>"에 남김(관리번호·결과·바로빌 상태·메일 보낸 곳 — 비밀 값 없음).
//    바로빌에 보내기 전에 '모름'으로 먼저 적어, 응답을 못 받고 끊겨도 다음 발행 전에 바로빌 상태로 알아냄(모르는 채 다시 발행하지 않음).
//  · 한 번 부를 때 20초 안에서만 새로 보내고 나머지는 remaining으로 돌려줌(화면이 이어서 부름 — Vercel 함수 60초).
import { randomBytes, randomUUID } from "node:crypto";
import {
  barobillModifyEventHints,
  BAROBILL_MODIFY_PART_LABELS,
  BAROBILL_MODIFY_REASONS,
  barobillDocStage,
  barobillInvoiceType,
  barobillModifyMgtKey,
  barobillNetAmounts,
  barobillPurposeType,
  barobillRecordMgtKey,
  barobillTaxType,
  isBarobillModifyCode,
  type BarobillDocsView,
  type BarobillDocView,
  type BarobillEnv,
  type BarobillIssueOutcome,
  type BarobillIssueView,
  type BarobillModifyCode,
  type BarobillModifyIssueView,
  type BarobillModifyPart,
  type BarobillModifyPreviewView,
  type BarobillPreviewItem,
  type BarobillPreviewView
} from "@repo/shared/barobill";
import { hometaxSupplierProblems, normalizeBusinessNumber, truncateHometax, type HometaxInvoice, type HometaxItem, type HometaxSupplier } from "@repo/shared/baljuora-sales";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import {
  isTaxApprovalNumber,
  isTaxInvoiceMonth,
  TAX_INVOICE_METHOD_LABELS,
  taxBaseKey,
  taxInvoiceMethodOf,
  taxInvoiceTargetKey,
  type TaxInvoiceKind,
  type TaxInvoiceSide,
  type TaxInvoiceTarget
} from "@repo/shared/tax-invoice-records";
import { DatabaseError } from "../_core/db";
import type { TaxInvoiceRecordRow } from "../db/schema";
import { barobillContext, barobillEnv, barobillErrorMessage, barobillKeyContext, readBarobillSettings } from "./barobill";
import { BarobillHttpError, callBarobill, callBarobillInt, callBarobillString, barobillCodeOf, xmlBlocks, xmlText, type SoapFields } from "./barobill-client";
import { getHometaxSettings } from "./baljuora-sales";
import { readSyncStore, writeSyncStore } from "./baljuora-sync";
import {
  markTaxInvoiceRecords,
  saveBarobillTaxInvoiceRecord,
  taxInvoiceCurrentFor,
  taxInvoiceIssuePlan,
  taxInvoiceRecordInvoice,
  taxInvoiceRecordsById,
  taxInvoiceRecordsReady,
  TAX_INVOICE_NOT_READY,
  type TaxInvoiceCandidate
} from "./tax-invoice-records";

/** 새 발행을 시작하지 않는 시간(한 번 부를 때) — 바로빌 한 장이 늦으면 25초까지 기다려도 60초 안 */
const ISSUE_BUDGET_MS = 20_000;
const LOCK_MS = 75_000;
const MAX_TARGETS = 200;
const MAX_DOCS = 600;
const CHECK_AFTER_MS = 10 * 60_000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** 바로빌 오류: 관리번호 중복(-11013 · 공급자 관리번호 -11024) · 문서 없음(-21002) */
const DUPLICATE_KEY_CODES = new Set([-11013, -11024]);
const NOT_FOUND_CODE = -21002;
const LATE_CODE = -26012;

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

function assertSideMonth(side: unknown, month: unknown): asserts side is TaxInvoiceSide {
  if (side !== "sales" && side !== "purchase") fail("매출처·매입처 중 하나를 골라 주세요.");
  if (!isTaxInvoiceMonth(month)) fail("달을 YYYY-MM 형식으로 골라 주세요.");
}

function compactToday() {
  return seoulDateKey().replace(/-/g, "");
}

// ─── 발행 내역(baljuora_sync_store) ───────────────────────────────────────────────────────

type DocStore = { docs: BarobillDocView[]; checkedAt: string | null };
const docsKey = (env: BarobillEnv, side: TaxInvoiceSide, month: string) => `barobill_docs:${env}:${side}:${month}`;

function isDoc(value: unknown): value is BarobillDocView {
  const doc = value as Partial<BarobillDocView> | null;
  return Boolean(doc && typeof doc === "object" && typeof doc.mgtKey === "string" && doc.mgtKey && typeof doc.partnerKey === "string" && typeof doc.kind === "string");
}

async function readDocs(env: BarobillEnv, side: TaxInvoiceSide, month: string): Promise<DocStore> {
  const value = await readSyncStore<unknown>(docsKey(env, side, month), null);
  const record = value && typeof value === "object" ? value as Partial<DocStore> : {};
  return { docs: Array.isArray(record.docs) ? record.docs.filter(isDoc) : [], checkedAt: typeof record.checkedAt === "string" ? record.checkedAt : null };
}

/** 바뀐 발행만 지금 저장된 목록에 얹어 저장(같은 달을 다른 창이 고쳐도 덮어쓰지 않게 — 관리번호로 합침) */
async function saveDocs(env: BarobillEnv, side: TaxInvoiceSide, month: string, changed: BarobillDocView[], checkedAt?: string): Promise<DocStore> {
  const current = await readDocs(env, side, month);
  if (changed.length === 0 && checkedAt === undefined) return current;
  const byKey = new Map(current.docs.map((doc) => [doc.mgtKey, doc]));
  for (const doc of changed) byKey.set(doc.mgtKey, doc);
  const docs = [...byKey.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)).slice(-MAX_DOCS);
  const next = { docs, checkedAt: checkedAt ?? current.checkedAt };
  await writeSyncStore(docsKey(env, side, month), next);
  return next;
}

function docsView(env: BarobillEnv, side: TaxInvoiceSide, month: string, store: DocStore): BarobillDocsView {
  const docs = [...store.docs].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const open = docs.some((doc) => !barobillDocStage(doc).final);
  const stale = !store.checkedAt || Date.now() - Date.parse(store.checkedAt) > CHECK_AFTER_MS;
  return { env, side, month, docs, checkedAt: store.checkedAt, needsCheck: open && stale };
}

/** 이 거래처·종류의 바로빌 발행(오래된 것부터 · 기간 발행 모두) */
function docsFor(docs: BarobillDocView[], kind: TaxInvoiceKind, baseKey: string) {
  // 수정세금계산서는 당초 세금계산서에 딸린 것이라 새 발행의 '지난 발행'으로 보지 않음
  return docs.filter((doc) => doc.kind === kind && taxBaseKey(doc.partnerKey) === baseKey && !doc.modify);
}

/** 이 기록들(다시 쓸 발행 전 기록 · 정리할 예전 기록)의 바로빌 발행 */
function docsOfRecords(docs: BarobillDocView[], recordIds: string[]) {
  const ids = new Set(recordIds);
  return docs.filter((doc) => doc.recordId !== null && ids.has(doc.recordId));
}

/** 아직 살아 있는 발행(발행됨 또는 결과 모름 — 취소·실패가 아님) */
function liveDoc(doc: BarobillDocView) {
  return doc.result !== "failed" && doc.result !== "cancelled" && doc.state !== 5031;
}

// ─── 발행 잠금(두 창에서 같은 달을 함께 발행하지 않게) ─────────────────────────────────────

const lockKey = (env: BarobillEnv) => `barobill_issue_lock:${env}`;

async function takeLock(env: BarobillEnv) {
  const current = await readSyncStore<{ until?: number; owner?: string | null } | null>(lockKey(env), null);
  if (current && typeof current.until === "number" && current.until > Date.now()) fail("다른 창에서 바로빌 발행을 하고 있어요. 1분쯤 뒤 다시 눌러 주세요.", 409);
  const owner = randomUUID();
  await writeSyncStore(lockKey(env), { until: Date.now() + LOCK_MS, owner });
  return owner;
}

async function releaseLock(env: BarobillEnv, owner: string) {
  const current = await readSyncStore<{ owner?: string | null } | null>(lockKey(env), null);
  if (current?.owner === owner) await writeSyncStore(lockKey(env), { until: 0, owner: null });
}

// ─── 바로빌 상태 ─────────────────────────────────────────────────────────────────────

type DocState = {
  mgtKey: string;
  state: number;
  ntsState: number | null;
  ntsSendKey: string | null;
  ntsResult: string | null;
  ntsSendDT: string | null;
  ntsResultDT: string | null;
  issueDT: string | null;
};

function parseState(xml: string): DocState {
  const num = (tag: string) => {
    const value = Number.parseInt(xmlText(xml, tag) ?? "", 10);
    return Number.isFinite(value) ? value : null;
  };
  const str = (tag: string) => {
    const value = (xmlText(xml, tag) ?? "").trim();
    return value ? value.slice(0, 60) : null;
  };
  return {
    mgtKey: str("MgtKey") ?? "",
    state: num("BarobillState") ?? -10000,
    ntsState: num("NTSSendState"),
    ntsSendKey: str("NTSSendKey"),
    ntsResult: str("NTSSendResult"),
    ntsSendDT: str("NTSSendDT"),
    ntsResultDT: str("NTSResultDT"),
    issueDT: str("IssueDT")
  };
}

/** 한 장 상태(없는 관리번호면 state = -21002) — 바로빌에 연결하지 못하면 BarobillHttpError */
async function stateOf(env: BarobillEnv, key: string, corpNum: string, mgtKey: string): Promise<DocState> {
  const xml = await callBarobill(env, "TI", "GetTaxInvoiceStateEX", [["CERTKEY", key], ["CorpNum", corpNum], ["MgtKey", mgtKey]]);
  const parsed = parseState(xml);
  return { ...parsed, mgtKey: parsed.mgtKey || mgtKey };
}

/** 여러 장 상태(100개씩) — 관리번호 → 상태. 바로빌이 묶음 전체를 거절하면(음수 · 관리번호 없음) 그 오류 코드로 실패 */
async function statesOf(env: BarobillEnv, key: string, corpNum: string, mgtKeys: string[]) {
  const states = new Map<string, DocState>();
  for (let index = 0; index < mgtKeys.length; index += 100) {
    const slice = mgtKeys.slice(index, index + 100);
    const xml = await callBarobill(env, "TI", "GetTaxInvoiceStatesEX", [["CERTKEY", key], ["CorpNum", corpNum], ["MgtKeyList", slice.map((mgtKey): [string, string] => ["string", mgtKey])]]);
    const blocks = xmlBlocks(xml, "TaxInvoiceStateEX").map(parseState);
    if (blocks.length === 1 && !blocks[0]!.mgtKey && blocks[0]!.state < 0) {
      if (slice.length === 1 && blocks[0]!.state === NOT_FOUND_CODE) {
        states.set(slice[0]!, { ...blocks[0]!, mgtKey: slice[0]! });
        continue;
      }
      fail(await barobillErrorMessage(env, blocks[0]!.state), 502);
    }
    blocks.forEach((block, position) => {
      // 관리번호가 비어 오면 보낸 순서로(바로빌은 보낸 순서대로 돌려줌)
      const mgtKey = block.mgtKey || slice[position];
      if (mgtKey) states.set(mgtKey, { ...block, mgtKey });
    });
  }
  return states;
}

/** 바로빌 상태를 발행 한 장에 적기 */
function applyState(doc: BarobillDocView, state: DocState, now: string): BarobillDocView {
  if (state.state === NOT_FOUND_CODE) {
    // 바로빌에 없는 관리번호: 결과를 모르던 발행은 등록되지 않은 것(다시 발행할 수 있음)
    if (doc.result === "unknown") return { ...doc, result: "failed", code: NOT_FOUND_CODE, message: "바로빌에 등록되지 않았어요(보내는 중 끊겼어요). 다시 발행할 수 있어요.", state: null, checkedAt: now };
    return { ...doc, checkedAt: now };
  }
  if (state.state < 0) return { ...doc, checkedAt: now };
  const cancelled = state.state === 5031;
  // 1000 임시저장 = 등록만 되고 발행 전(보내는 중 끊김) · 5031 발급취소 · 그 밖의 양수 = 바로빌에 발행돼 있음(3014 발급완료 등)
  let result: BarobillDocView["result"];
  let message = doc.message;
  if (cancelled) result = "cancelled";
  else if (state.state === 1000) {
    result = doc.result === "failed" ? "failed" : "unknown";
    if (result === "unknown") message = "바로빌에 임시저장으로만 남아 있어요(발행 전에 끊겼어요). 다시 발행하면 지우고 새로 보내요.";
  } else {
    result = "issued";
    message = null;
  }
  return {
    ...doc,
    result,
    code: result === "issued" || result === "cancelled" ? null : doc.code,
    message,
    state: state.state,
    ntsState: state.ntsState,
    ntsSendKey: state.ntsSendKey,
    ntsResult: state.ntsResult,
    ntsSendDT: state.ntsSendDT,
    ntsResultDT: state.ntsResultDT,
    issueDT: state.issueDT,
    checkedAt: now,
    cancelledAt: cancelled ? doc.cancelledAt ?? now : doc.cancelledAt
  };
}

/** 바로빌 날짜("20261210143000" 등) → "YYYY-MM-DD"(못 읽으면 null) */
function dateOfBarobill(value: string | null) {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(String(value ?? ""));
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

// ─── 세금계산서 내용(TaxInvoice — WSDL 칸 순서 그대로) ──────────────────────────────────────

type IssueSettings = { userId: string; corpNum: string; supplier: HometaxSupplier; contactName: string; contactPhone: string };

/** 회사명: 특수문자 "㈜" 등은 바로빌이 받지 않아 "(주)"처럼 풀어 씀(NFKC) */
function corpName(value: string) {
  return truncateHometax(value.normalize("NFKC"), 70);
}

function emailOrUndefined(value: string | null | undefined) {
  const text = String(value ?? "").trim();
  return EMAIL_PATTERN.test(text) && text.length <= 100 ? text : undefined;
}

function invoiceFields(input: { kind: TaxInvoiceKind; invoice: HometaxInvoice; receiptType: "01" | "02"; mgtKey: string; sendTo: string | null; settings: IssueSettings; modify?: { code: string; originalNtsSendKey: string } }): SoapFields {
  const { kind, invoice, settings } = input;
  const { supplier } = settings;
  const exempt = kind === "exempt";
  const supply = invoice.items.reduce((sum, item) => sum + Math.round(item.supply), 0);
  const tax = exempt ? 0 : invoice.items.reduce((sum, item) => sum + Math.round(item.tax), 0);
  const month = invoice.writeDate.slice(0, 6);
  const branch = normalizeBusinessNumber(supplier.branchNumber).slice(0, 4);
  const buyer = invoice.buyer;
  const invoicer: SoapFields = [
    ["ContactID", settings.userId],
    ["CorpNum", settings.corpNum],
    ["MgtNum", input.mgtKey],
    ["CorpName", corpName(supplier.companyName)],
    ["TaxRegID", branch.length === 4 ? branch : undefined],
    ["CEOName", truncateHometax(supplier.ceoName, 30)],
    ["Addr", truncateHometax(supplier.address, 150)],
    ["BizClass", truncateHometax(supplier.businessItem, 60) || undefined],
    ["BizType", truncateHometax(supplier.businessType, 40) || undefined],
    ["ContactName", truncateHometax(settings.contactName || supplier.ceoName, 30)],
    ["TEL", settings.contactPhone || undefined],
    ["Email", emailOrUndefined(supplier.email)]
  ];
  const ceo = truncateHometax(buyer.ceoName, 30);
  const invoicee: SoapFields = [
    ["CorpNum", normalizeBusinessNumber(buyer.businessNumber)],
    ["CorpName", corpName(buyer.companyName || buyer.name)],
    ["CEOName", ceo],
    ["Addr", truncateHometax(buyer.address, 150)],
    ["BizClass", truncateHometax(buyer.businessItem, 60) || undefined],
    ["BizType", truncateHometax(buyer.businessType, 40) || undefined],
    ["ContactName", ceo || corpName(buyer.companyName || buyer.name)],
    ["Email", emailOrUndefined(input.sendTo)]
  ];
  const items: SoapFields = invoice.items.slice(0, 99).map((item): [string, SoapFields] => ["TaxInvoiceTradeLineItem", [
    ["PurchaseExpiry", `${month}${String(item.day || invoice.writeDate.slice(6, 8)).padStart(2, "0").slice(-2)}`],
    ["Name", truncateHometax(item.name, 100)],
    ["Information", item.spec ? truncateHometax(item.spec, 60) : undefined],
    ["ChargeableUnit", item.quantity && item.quantity > 0 ? String(item.quantity) : undefined],
    ["UnitPrice", item.unitPrice !== null && item.unitPrice !== undefined ? String(Math.round(item.unitPrice)) : undefined],
    ["Amount", String(Math.round(item.supply))],
    ["Tax", String(exempt ? 0 : Math.round(item.tax))],
    ["Description", item.note ? truncateHometax(item.note, 40) : undefined]
  ]]);
  return [
    ["InvoicerParty", invoicer],
    ["InvoiceeParty", invoicee],
    ["IssueDirection", 1],
    ["TaxInvoiceType", barobillInvoiceType(kind)],
    ["TaxType", barobillTaxType(kind)],
    // 세율계산방법(바로빌 예제 주석 "1-절상, 2-절사, 3-반올림", 문서 표에는 없음 · WSDL 필수) — 세액은 품목마다 직접 넣어 이 값으로 다시 계산하지 않음
    ["TaxCalcType", 1],
    ["PurposeType", barobillPurposeType(input.receiptType)],
    // 수정세금계산서(2026-12-11): 수정사유 · 비고1 = 당초 국세청 승인번호(바로빌 문서 TaxInvoice.Remark1) — WSDL 순서대로 PurposeType 다음·TotalAmount 다음
    ["ModifyCode", input.modify?.code],
    ["WriteDate", invoice.writeDate],
    ["AmountTotal", String(supply)],
    ["TaxTotal", String(tax)],
    ["TotalAmount", String(supply + tax)],
    ["Remark1", input.modify?.originalNtsSendKey],
    ["TaxInvoiceTradeLineItems", items]
  ];
}

// ─── 발행할 것 정리(미리보기·발행 공통) ────────────────────────────────────────────────────

type Plan = {
  target: TaxInvoiceTarget;
  candidate: TaxInvoiceCandidate;
  record: TaxInvoiceRecordRow | undefined;
  sendTo: string | null;
  blocked: string | null;
  warnings: string[];
  /** 이 거래처·종류의 바로빌 발행(이 환경 · 기간 발행 모두, 오래된 것부터) */
  prior: BarobillDocView[];
};

function supplierProblemsOf(supplier: HometaxSupplier) {
  const problems = hometaxSupplierProblems(supplier);
  if (!supplier.address.trim()) problems.push("공급자 주소");
  if (!emailOrUndefined(supplier.email) && !problems.includes("공급자 이메일 형식")) problems.push("공급자 이메일(바로빌은 공급자 이메일이 꼭 있어야 해요)");
  return problems;
}

function planOf(input: { env: BarobillEnv; side: TaxInvoiceSide; target: TaxInvoiceTarget; candidate: TaxInvoiceCandidate; docs: BarobillDocView[]; testEmail: string; supplierEmail: string; today: string }): Plan {
  const { env, side, candidate } = input;
  const record = candidate.record;
  const buyer = candidate.invoice.buyer;
  const buyerEmail = emailOrUndefined(buyer.email) ?? null;
  const sendTo = env === "live" ? buyerEmail : emailOrUndefined(input.testEmail) ?? emailOrUndefined(input.supplierEmail) ?? null;
  const prior = docsFor(input.docs, candidate.kind, candidate.baseKey);
  // 운영: 다시 쓸 기록(+ 정리할 예전 기록)의 발행만 이 세금계산서의 것 — 다른 기간 발행은 이미 발행 완료한 기록(덮은 기간)
  const own = env === "live" ? docsOfRecords(input.docs, [record?.id, ...(candidate.stale ?? []).map((row) => row.id)].filter((id): id is string => Boolean(id))) : prior;
  const warnings: string[] = [];
  let blocked: string | null = null;
  const alive = own.filter(liveDoc);
  const who = side === "sales" ? "매출처" : "공급사";
  if (candidate.invoice.writeDate > input.today) {
    blocked = side === "sales"
      ? "작성일자가 아직 오지 않아 발행할 수 없어요. 끝날을 오늘이나 그 전으로 골라 주세요."
      : "작성일자(그 달 말일)가 아직 오지 않아 발행할 수 없어요. 그 달이 끝난 뒤 발행해 주세요.";
  } else if (!buyer.address.trim()) {
    blocked = side === "sales"
      ? "매출처 사업장 주소가 없어 바로빌이 받지 않아요. 매출처(셀러) 정보에 주소를 넣어 주세요."
      : "공급사 사업장 주소가 없어 바로빌이 받지 않아요. 공급사 관리에서 주소를 넣어 주세요.";
  } else if (env === "live" && record?.status === "issued") {
    const how = taxInvoiceMethodOf(record.method);
    blocked = how === "barobill"
      ? "바로빌로 이미 발행했어요. 다시 내려면 아래 '바로빌 발행 내역'에서 먼저 발행 취소해 주세요."
      : `이미 발행 완료로 표시돼 있어요(${TAX_INVOICE_METHOD_LABELS[how]}). 바로빌로 다시 내면 세금계산서가 두 장이 돼요 — 정말 다시 내려면 먼저 '발행 완료 되돌리기'를 해 주세요.`;
  } else if (env === "live" && candidate.settlementIssued) {
    blocked = "공급사 정산 화면에서 이미 발행 완료로 표시돼 있어요. 바로빌로 다시 내면 두 장이 돼요 — 정말 다시 내려면 먼저 '발행 완료 되돌리기'를 해 주세요.";
  } else if (env === "live" && alive.some((doc) => doc.result === "issued")) {
    blocked = "바로빌로 이미 발행한 세금계산서가 있어요. 다시 내려면 '바로빌 발행 내역'에서 먼저 발행 취소해 주세요(바로빌 사이트에서 직접 취소했다면 '상태 새로 확인').";
  }
  if (!blocked) {
    if (env === "live" && alive.some((doc) => doc.result === "unknown")) warnings.push("지난번 발행 결과를 몰라요 — 보내기 전에 바로빌 상태를 먼저 확인하고, 이미 발행됐으면 다시 보내지 않아요.");
    if (env === "test" && prior.some((doc) => liveDoc(doc) && doc.result === "issued")) warnings.push("시험 서버에 이미 발행한 건이 있어요. 다시 발행하면 시험 세금계산서가 한 장 더 생겨요.");
    if (env === "live" && !buyerEmail) warnings.push(`${who} 메일 주소가 없어 세금계산서 메일은 가지 않아요(국세청에는 전송돼요).`);
    if (env === "test" && !sendTo) warnings.push("받을 메일이 없어 메일은 보내지 않아요('바로빌 연결' 칸의 시험 발행 받는 메일).");
    if (side === "purchase" && candidate.receiptType === "02") warnings.push("판매 수수료 입금을 아직 확인하지 않아 청구(02)로 나가요 — 입금받은 뒤 내면 영수(01)예요.");
    if (env === "live" && record && record.status === "prepared" && taxInvoiceMethodOf(record.method) === "clobe") warnings.push("예전 클로브 요청으로 기록된 건이에요 — 클로브에서 발행하지 않았는지 확인한 뒤 내 주세요(두 장이 될 수 있어요).");
    if (own.some((doc) => doc.result === "cancelled" || doc.state === 5031)) warnings.push("발행 취소한 뒤 다시 발행해요(새 관리번호).");
    // 환불한(할) 매출은 세금계산서에 넣지 않음(2026-12-24 "두고홀딩스가 환불한 것을 세금계산서로 내면 잘못 발행") — 뺀 것을 알려 줌
    const hold = candidate.refundHold;
    if (side === "sales" && hold && (hold.withdrawnSentCount ?? 0) > 0) {
      warnings.push(`DB센터 환불 송금에서 '송금했어요'로 표시했는데 발주오라에서는 철회·거절된 취소·반품이 ${hold.withdrawnSentCount}건 · ${(hold.withdrawnSentAmount ?? 0).toLocaleString("ko-KR")}원 있어요. 판매가 그대로라 세금계산서에는 넣었어요 — 매출처에 돈을 돌려받을지, 발주오라 처리가 맞는지 먼저 확인해 주세요.`);
    }
    if (side === "sales" && hold && hold.count > 0) {
      warnings.push(`발주오라 처리 전 취소·반품 ${hold.count}건 · ${hold.amount.toLocaleString("ko-KR")}원은 환불할 것이라 이 세금계산서에서 뺐어요${hold.refundedCount > 0 ? `(그중 ${hold.refundedCount}건은 환불 송금으로 이미 돌려줬어요)` : ""}. 발주오라가 요청을 거절하면 다음 주문 동기화 때 다시 매출로 들어와요.`);
    }
  }
  return { target: input.target, candidate, record, sendTo, blocked, warnings, prior };
}

function cleanTargets(side: TaxInvoiceSide, month: string, targets: TaxInvoiceTarget[]) {
  const allowed: TaxInvoiceKind[] = side === "sales" ? ["taxable", "exempt"] : ["commission"];
  const seen = new Map<string, TaxInvoiceTarget>();
  for (const target of targets) {
    if (!allowed.includes(target.kind) || typeof target.partnerKey !== "string" || !target.partnerKey) continue;
    const to = side === "sales" && typeof target.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(target.to) && target.to.slice(0, 7) === month ? target.to : null;
    seen.set(taxInvoiceTargetKey(target), to ? { kind: target.kind, partnerKey: target.partnerKey, to } : { kind: target.kind, partnerKey: target.partnerKey });
  }
  return [...seen.values()].slice(0, MAX_TARGETS);
}

async function loadPlans(env: BarobillEnv, side: TaxInvoiceSide, month: string, targets: TaxInvoiceTarget[], docs: BarobillDocView[]) {
  const [data, settings, hometax] = await Promise.all([taxInvoiceIssuePlan(side, month, targets), readBarobillSettings(), getHometaxSettings()]);
  const today = compactToday();
  const byTarget = new Map(targets.map((target) => [taxInvoiceTargetKey(target), target]));
  const plans: Plan[] = data.candidates.map((candidate) => planOf({
    env,
    side,
    target: byTarget.get(taxInvoiceTargetKey({ kind: candidate.kind, partnerKey: candidate.baseKey })) ?? { kind: candidate.kind, partnerKey: candidate.baseKey },
    candidate,
    docs,
    testEmail: settings.testEmail,
    supplierEmail: hometax.supplier.email,
    today
  }));
  return { data, settings, hometax, plans, missing: data.missing };
}

function rangeOf(candidate: TaxInvoiceCandidate) {
  return candidate.range ? { from: candidate.range.from, to: candidate.range.to } : null;
}

/** 발행 전 확인 창: 받는 곳·금액·기간·메일 보낼 곳·못 보내는 까닭(바로빌에 묻지 않음) */
export async function previewBarobillIssue(input: { side: unknown; month: unknown; targets: TaxInvoiceTarget[] }): Promise<BarobillPreviewView> {
  const { side, month } = input;
  assertSideMonth(side, month);
  const env = barobillEnv();
  const targets = cleanTargets(side, month as string, input.targets);
  if (targets.length === 0) fail("바로빌로 발행할 세금계산서를 골라 주세요.");
  const store = await readDocs(env, side, month as string);
  const notReady = env === "live" && !(await taxInvoiceRecordsReady()) ? TAX_INVOICE_NOT_READY : null;
  const { data, settings, hometax, plans, missing } = await loadPlans(env, side, month as string, targets, store.docs);
  const items: BarobillPreviewItem[] = plans.map((plan) => ({
    kind: plan.candidate.kind,
    partnerKey: plan.candidate.baseKey,
    partnerName: plan.candidate.partnerName,
    businessNumber: plan.candidate.businessNumber,
    supply: plan.candidate.supply,
    tax: plan.candidate.tax,
    total: plan.candidate.total,
    writeDate: plan.candidate.invoice.writeDate,
    receiptType: plan.candidate.receiptType,
    itemCount: plan.candidate.invoice.items.length,
    itemSummary: plan.candidate.itemSummary,
    sendTo: plan.sendTo,
    buyerEmail: emailOrUndefined(plan.candidate.invoice.buyer.email) ?? null,
    blocked: plan.blocked,
    warnings: plan.warnings,
    lastDoc: plan.prior.at(-1) ?? null,
    range: rangeOf(plan.candidate),
    note: plan.candidate.note ?? null,
    overseas: plan.candidate.overseas ?? 0,
    refundHold: plan.candidate.refundHold ?? null
  }));
  return {
    env,
    side,
    month: month as string,
    writeDate: data.writeDate,
    supplierProblems: supplierProblemsOf(hometax.supplier),
    notReady,
    items,
    notFound: missing.length,
    missing: missing.map((item) => ({ kind: item.target.kind, partnerKey: item.target.partnerKey, partnerName: item.partnerName, reason: item.reason })),
    issuable: items.filter((item) => !item.blocked).length,
    testEmail: env === "test" ? emailOrUndefined(settings.testEmail) ?? emailOrUndefined(hometax.supplier.email) ?? null : null,
    inProgress: data.inProgress,
    limitDate: data.limitDate
  };
}

// ─── 발행 ───────────────────────────────────────────────────────────────────────────

function outcomeOf(plan: Pick<Plan, "candidate">, result: BarobillIssueOutcome["result"], message: string, extra: Partial<BarobillIssueOutcome> = {}): BarobillIssueOutcome {
  return {
    kind: plan.candidate.kind,
    partnerKey: plan.candidate.baseKey,
    partnerName: plan.candidate.partnerName,
    result,
    ok: result === "issued",
    mgtKey: null,
    code: null,
    message,
    late: false,
    range: rangeOf(plan.candidate),
    ...extra
  };
}

function testMgtKey() {
  return `DT${randomBytes(16).toString("hex").toUpperCase()}`.slice(0, 24);
}

/**
 * 고른 거래처의 세금계산서·계산서(매출처) · 판매 수수료 세금계산서(매입처)를 바로빌로 발행(한 번 부를 때 20초 안 · 나머지는 remaining).
 * force = 기한이 지나 가산세가 예상돼도 발급(-26012 뒤 관리자가 고름).
 */
export async function issueWithBarobill(input: { side: unknown; month: unknown; targets: TaxInvoiceTarget[]; force?: boolean; batchId?: string | null }, by: string | null): Promise<BarobillIssueView> {
  const { side, month } = input;
  assertSideMonth(side, month);
  const monthKey = month as string;
  if (monthKey > seoulDateKey().slice(0, 7)) fail("아직 오지 않은 달은 발행할 수 없어요.");
  const targets = cleanTargets(side, monthKey, input.targets);
  if (targets.length === 0) fail("바로빌로 발행할 세금계산서를 골라 주세요.");
  const ctx = await barobillContext();
  const { env, key, corpNum } = ctx;
  const supplierProblems = supplierProblemsOf(ctx.hometax.supplier);
  if (supplierProblems.length > 0) fail(`공급자(두고푸드) 정보를 먼저 채워 주세요: ${supplierProblems.join(", ")}`);
  if (env === "live" && !(await taxInvoiceRecordsReady())) fail(TAX_INVOICE_NOT_READY, 409);
  const owner = await takeLock(env);
  const batchId = input.batchId && /^[0-9a-f-]{36}$/i.test(input.batchId) ? input.batchId : randomUUID();
  const force = Boolean(input.force);
  const started = Date.now();
  const outcomes: BarobillIssueOutcome[] = [];
  const remaining: TaxInvoiceTarget[] = [];
  const settings: IssueSettings = { userId: ctx.userId, corpNum, supplier: ctx.hometax.supplier, contactName: ctx.settings.contactName, contactPhone: ctx.settings.contactPhone };
  try {
    let store = await readDocs(env, side, monthKey);
    const { plans, missing } = await loadPlans(env, side, monthKey, targets, store.docs);
    for (const item of missing) {
      outcomes.push({ kind: item.target.kind, partnerKey: item.target.partnerKey, partnerName: item.partnerName, result: "skipped", ok: false, mgtKey: null, code: null, message: item.reason, late: false, range: null });
    }
    for (const [index, plan] of plans.entries()) {
      if (Date.now() - started > ISSUE_BUDGET_MS) {
        remaining.push(...plans.slice(index).map((rest) => rest.target));
        break;
      }
      if (plan.blocked) {
        outcomes.push(outcomeOf(plan, "skipped", plan.blocked));
        continue;
      }
      const context: IssueContext = { env, key, corpNum, side, month: monthKey, settings, force, by };
      const result = env === "live"
        ? await issueLive({ ...context, plan, batchId, docs: store.docs })
        : await issueOne({ ...context, plan, mgtKey: testMgtKey(), attempt: 1, record: null });
      outcomes.push(result.outcome);
      store = { ...store, docs: result.docs ?? store.docs };
    }
  } finally {
    await releaseLock(env, owner).catch(() => undefined);
  }
  const counts = { issued: 0, failed: 0, skipped: 0, unknown: 0 };
  for (const outcome of outcomes) counts[outcome.result] += 1;
  // 기록에는 거래처 이름·메일·아이디를 남기지 않음(수만)
  console.info(`[barobill] issue ${JSON.stringify({ env, side, month: monthKey, batch: batchId.slice(0, 8), picked: targets.length, periods: targets.filter((target) => target.to).length, ...counts, late: outcomes.filter((outcome) => outcome.late).length, remaining: remaining.length, force })}`);
  const finalStore = await readDocs(env, side, monthKey);
  return { env, batchId, outcomes, remaining, docs: docsView(env, side, monthKey, finalStore) };
}

type IssueContext = { env: BarobillEnv; key: string; corpNum: string; side: TaxInvoiceSide; month: string; settings: IssueSettings; force: boolean; by: string | null };

/** 운영: 지난 발행 결과를 먼저 알아내고(모르면 다시 보내지 않음) 기록 → 관리번호(기록 id) → 발행 */
async function issueLive(input: IssueContext & { plan: Plan; batchId: string; docs: BarobillDocView[] }): Promise<{ outcome: BarobillIssueOutcome; docs?: BarobillDocView[] }> {
  const { env, key, corpNum, side, month, plan } = input;
  const now = new Date().toISOString();
  const candidate = plan.candidate;
  const recordIds = [candidate.record?.id, ...(candidate.stale ?? []).map((row) => row.id)].filter((id): id is string => Boolean(id));
  // ① 결과를 모르는 지난 발행(다시 쓸 기록 · 정리할 예전 기록): 바로빌에 물어 정함
  const changed: BarobillDocView[] = [];
  for (const doc of docsOfRecords(input.docs, recordIds).filter((item) => item.result === "unknown")) {
    let state: DocState;
    try {
      state = await stateOf(env, key, corpNum, doc.mgtKey);
    } catch (error) {
      return { outcome: outcomeOf(plan, "skipped", `지난번 발행 결과를 바로빌에서 확인하지 못해 다시 보내지 않았어요(${error instanceof BarobillHttpError ? error.message : "연결 실패"}). 잠시 뒤 다시 해 주세요.`) };
    }
    if (state.state === 1000) {
      // 임시저장으로 남은 것(발행 전에 끊김): 지우고 같은 관리번호로 다시 보냄
      const removed = await callBarobillInt(env, "DeleteTaxInvoice", [["CERTKEY", key], ["CorpNum", corpNum], ["MgtKey", doc.mgtKey]]).catch(() => -10000);
      changed.push(removed > 0 ? { ...doc, result: "failed", code: null, message: "임시저장으로 남아 있던 것을 지우고 다시 발행해요.", state: null, checkedAt: now } : applyState(doc, state, now));
      continue;
    }
    changed.push(applyState(doc, state, now));
  }
  let docs = input.docs;
  if (changed.length > 0) docs = (await saveDocs(env, side, month, changed)).docs;
  const own = docsOfRecords(docs, recordIds);
  const issuedDoc = own.filter((doc) => liveDoc(doc) && doc.result === "issued").at(-1);
  if (issuedDoc) {
    // 지난번 응답을 못 받았던 발행이 실제로 됐음 → 그 기록을 발행 완료로(그 기간을 덮음). 남은 기간은 화면을 새로 고친 뒤 다시.
    await syncRecordFromDoc(issuedDoc, input.by);
    return { outcome: outcomeOf(plan, "skipped", "바로빌에 이미 발행돼 있었어요(지난번 응답을 못 받았던 건) — 다시 보내지 않았어요. 화면을 새로 고치면 남은 기간이 보여요.", { mgtKey: issuedDoc.mgtKey }), docs };
  }
  if (own.some((doc) => doc.result === "unknown")) {
    return { outcome: outcomeOf(plan, "skipped", "지난번 발행이 아직 바로빌에서 처리 중이에요. '상태 새로 확인' 뒤 다시 해 주세요."), docs };
  }
  // ② 기록(발행 전 · 바로빌) — 다시 쓸 기록은 새 기간·금액으로, 정리할 예전 기록(바로빌에 살아 있는 발행 없음)은 취소로
  const staleIds = (candidate.stale ?? []).map((row) => row.id);
  const record = await saveBarobillTaxInvoiceRecord(side, month, candidate, input.batchId, input.by, staleIds);
  // ③ 관리번호: 같은 기록에서 취소한 발행이 있으면 다음 차례(취소한 관리번호는 다시 못 씀)
  const cancelledAttempts = docs.filter((doc) => doc.recordId === record.id && (doc.result === "cancelled" || doc.state === 5031)).map((doc) => doc.attempt);
  const attempt = cancelledAttempts.length > 0 ? Math.max(...cancelledAttempts) + 1 : 1;
  return issueOne({ ...input, mgtKey: barobillRecordMgtKey(record.id, attempt), attempt, record });
}

/** 한 장 보내기: '모름'으로 먼저 적고 → 바로빌 → 결과 적기(운영은 기록도) */
async function issueOne(input: IssueContext & { plan: Plan; mgtKey: string; attempt: number; record: TaxInvoiceRecordRow | null; retried?: boolean }): Promise<{ outcome: BarobillIssueOutcome; docs?: BarobillDocView[] }> {
  const { env, key, corpNum, side, month, plan, mgtKey, record } = input;
  const candidate = plan.candidate;
  const now = new Date().toISOString();
  const base: BarobillDocView = {
    mgtKey,
    attempt: input.attempt,
    env,
    side,
    kind: candidate.kind,
    month,
    partnerKey: candidate.partnerKey,
    partnerName: candidate.partnerName.slice(0, 120),
    businessNumber: candidate.businessNumber,
    recordId: record?.id ?? null,
    supply: Math.round(candidate.supply),
    tax: Math.round(candidate.tax),
    total: Math.round(candidate.total),
    writeDate: candidate.invoice.writeDate,
    receiptType: candidate.receiptType,
    email: plan.sendTo,
    createdAt: now,
    createdBy: input.by,
    result: "unknown",
    code: null,
    message: "바로빌에 보내는 중이에요.",
    state: null,
    ntsState: null,
    ntsSendKey: null,
    ntsResult: null,
    ntsSendDT: null,
    ntsResultDT: null,
    issueDT: null,
    checkedAt: null,
    cancelledAt: null,
    cancelledBy: null
  };
  await saveDocs(env, side, month, [base]);
  let code: number;
  try {
    code = await callBarobillInt(env, "RegistAndIssueTaxInvoice", [
      ["CERTKEY", key],
      ["CorpNum", corpNum],
      ["Invoice", invoiceFields({ kind: candidate.kind, invoice: candidate.invoice, receiptType: candidate.receiptType, mgtKey, sendTo: plan.sendTo, settings: input.settings })],
      ["SendSMS", false],
      ["ForceIssue", input.force]
    ]);
  } catch (error) {
    const why = error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요.";
    const doc = { ...base, message: `바로빌 응답을 받지 못했어요(${why}). '상태 새로 확인'을 누르면 발행됐는지 알 수 있어요 — 확인 전에는 다시 보내지 않아요.` };
    const store = await saveDocs(env, side, month, [doc]);
    return { outcome: outcomeOf(plan, "unknown", doc.message, { mgtKey }), docs: store.docs };
  }
  if (code > 0) {
    const doc: BarobillDocView = { ...base, result: "issued", message: null, state: 3014, ntsState: 1, checkedAt: now };
    const store = await saveDocs(env, side, month, [doc]);
    if (record) await markTaxInvoiceRecords([record], "issued", seoulDateKey(), input.by);
    return { outcome: outcomeOf(plan, "issued", env === "live" ? "발행했어요. 국세청 전송 전에는 발행 취소할 수 있어요." : "시험 서버에 발행했어요(국세청으로 가지 않아요).", { mgtKey }), docs: store.docs };
  }
  // 관리번호가 이미 있음: 지난번 보낸 것이 바로빌에 있는지 보고 정함(한 번만)
  if (DUPLICATE_KEY_CODES.has(code) && !input.retried) {
    const state = await stateOf(env, key, corpNum, mgtKey).catch(() => null);
    if (state && state.state === 1000) {
      const removed = await callBarobillInt(env, "DeleteTaxInvoice", [["CERTKEY", key], ["CorpNum", corpNum], ["MgtKey", mgtKey]]).catch(() => -10000);
      if (removed > 0) return issueOne({ ...input, retried: true });
    } else if (state && state.state === 5031 && record) {
      await saveDocs(env, side, month, [{ ...applyState(base, state, now), message: "바로빌에서 취소된 관리번호예요." }]);
      return issueOne({ ...input, mgtKey: barobillRecordMgtKey(record.id, input.attempt + 1), attempt: input.attempt + 1, retried: true });
    } else if (state && state.state > 0) {
      const doc = applyState(base, state, now);
      const store = await saveDocs(env, side, month, [doc]);
      if (record && doc.result === "issued") await markTaxInvoiceRecords([record], "issued", dateOfBarobill(state.issueDT) ?? seoulDateKey(), input.by);
      return { outcome: outcomeOf(plan, doc.result === "issued" ? "skipped" : "failed", doc.result === "issued" ? "바로빌에 이미 발행돼 있었어요 — 다시 보내지 않았어요." : "바로빌에 같은 관리번호가 있어요. '상태 새로 확인' 뒤 다시 해 주세요.", { mgtKey, code }), docs: store.docs };
    }
  }
  const message = await barobillErrorMessage(env, code);
  const doc: BarobillDocView = { ...base, result: "failed", code, message, checkedAt: now };
  const store = await saveDocs(env, side, month, [doc]);
  return { outcome: outcomeOf(plan, "failed", message, { mgtKey, code, late: code === LATE_CODE }), docs: store.docs };
}

/** 운영 발행 한 장의 바로빌 상태를 세금계산서 기록에 맞춤(바로빌로 발행한 기록만 — 다른 길로 낸 기록은 건드리지 않음) */
async function syncRecordFromDoc(doc: BarobillDocView, by: string | null, siblings: BarobillDocView[] = []) {
  if (doc.env !== "live" || !doc.recordId) return;
  const [record] = await taxInvoiceRecordsById([doc.recordId]);
  if (!record || taxInvoiceMethodOf(record.method) !== "barobill" || record.status === "cancelled") return;
  const stage = barobillDocStage(doc);
  if (stage.key === "cancelled") {
    // 같은 기록의 다른 발행이 살아 있으면 그대로(취소한 뒤 다시 발행한 경우)
    const otherAlive = siblings.some((other) => other.mgtKey !== doc.mgtKey && other.recordId === doc.recordId && liveDoc(other) && other.result === "issued");
    if (record.status === "issued" && !otherAlive) await markTaxInvoiceRecords([record], "prepared", null, by);
    return;
  }
  if (doc.result !== "issued") return;
  const approval = doc.ntsState === 4 && doc.ntsSendKey && isTaxApprovalNumber(doc.ntsSendKey) ? doc.ntsSendKey : null;
  if (record.status !== "issued") {
    await markTaxInvoiceRecords([record], "issued", record.issuedAt ?? dateOfBarobill(doc.issueDT) ?? seoulDateKey(), by, approval ?? undefined);
  } else if (approval && record.approvalNumber !== approval) {
    await markTaxInvoiceRecords([record], "issued", record.issuedAt ?? seoulDateKey(), by, approval);
  }
}

// ─── 발행 내역 · 상태 확인 · 취소 · 바로빌에서 보기 ─────────────────────────────────────────

export async function listBarobillDocs(side: unknown, month: unknown): Promise<BarobillDocsView> {
  assertSideMonth(side, month);
  const monthKey = month as string;
  const env = barobillEnv();
  return docsView(env, side, monthKey, await readDocs(env, side, monthKey));
}

/** 끝나지 않은 발행(국세청 전송 전·전송 중·결과 모름)의 바로빌 상태를 새로 묻고, 운영이면 기록(발행 완료·승인번호·취소)도 맞춤 */
export async function checkBarobillDocs(input: { side: unknown; month: unknown }, by: string | null): Promise<BarobillDocsView> {
  const { side, month } = input;
  assertSideMonth(side, month);
  const monthKey = month as string;
  const { env, key, corpNum } = await barobillKeyContext();
  const store = await readDocs(env, side, monthKey);
  const open = store.docs.filter((doc) => !barobillDocStage(doc).final || doc.result === "unknown");
  const now = new Date().toISOString();
  if (open.length === 0) return docsView(env, side, monthKey, await saveDocs(env, side, monthKey, [], now));
  let states: Map<string, DocState>;
  try {
    states = await statesOf(env, key, corpNum, open.map((doc) => doc.mgtKey));
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    fail(error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.", 502);
  }
  const changed: BarobillDocView[] = [];
  for (const doc of open) {
    let state = states.get(doc.mgtKey) ?? null;
    // 묶음 응답에 없는 '결과 모름' 발행은 한 장씩 다시 물음
    if (!state && doc.result === "unknown") state = await stateOf(env, key, corpNum, doc.mgtKey).catch(() => null);
    if (state) changed.push(applyState(doc, state, now));
  }
  const saved = await saveDocs(env, side, monthKey, changed, now);
  if (env === "live") {
    for (const doc of changed) await syncRecordFromDoc(doc, by, saved.docs);
  }
  const stages = changed.map((doc) => barobillDocStage(doc).key);
  console.info(`[barobill] check ${JSON.stringify({ env, side, month: monthKey, asked: open.length, answered: changed.length, done: stages.filter((key) => key === "done").length, cancelled: stages.filter((key) => key === "cancelled").length, failed: stages.filter((key) => key === "failed" || key === "nts_failed").length })}`);
  return docsView(env, side, monthKey, saved);
}

/** 발행 취소(국세청 전송 전만 — 바로빌이 거래처에 취소 메일을 보냄) · 운영이면 기록을 발행 전으로 */
export async function cancelBarobillDoc(input: { side: unknown; month: unknown; mgtKey: string; memo?: string | null }, by: string | null): Promise<BarobillDocsView> {
  const { side, month } = input;
  assertSideMonth(side, month);
  const monthKey = month as string;
  const { env, key, corpNum } = await barobillKeyContext();
  const store = await readDocs(env, side, monthKey);
  const doc = store.docs.find((item) => item.mgtKey === input.mgtKey);
  if (!doc) fail("취소할 바로빌 발행을 찾지 못했어요. 화면을 새로 고쳐 주세요.", 404);
  const now = new Date().toISOString();
  let state: DocState;
  try {
    state = await stateOf(env, key, corpNum, doc.mgtKey);
  } catch (error) {
    fail(error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요.", 502);
  }
  const fresh = applyState(doc, state, now);
  if (fresh.result === "cancelled") {
    const saved = await saveDocs(env, side, monthKey, [fresh]);
    await syncRecordFromDoc(fresh, by, saved.docs);
    return docsView(env, side, monthKey, saved);
  }
  if (state.state < 0) {
    await saveDocs(env, side, monthKey, [fresh]);
    fail(state.state === NOT_FOUND_CODE ? "바로빌에 없는 발행이에요(등록되지 않았어요). 취소할 것이 없어요." : await barobillErrorMessage(env, state.state), 409);
  }
  if (state.state !== 3014 || state.ntsState !== 1) {
    await saveDocs(env, side, monthKey, [fresh]);
    const why = state.ntsState === 2 || state.ntsState === 3 || state.ntsState === 4
      ? "국세청으로 이미 전송했거나 전송 중이라 취소할 수 없어요. 고치려면 이 세금계산서의 '수정 발급'으로 수정세금계산서를 내 주세요."
      : "지금 상태에서는 발행 취소를 할 수 없어요. '바로빌에서 보기'로 상태를 확인해 주세요.";
    fail(why, 409);
  }
  const memo = String(input.memo ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 200);
  let code: number;
  try {
    code = await callBarobillInt(env, "ProcTaxInvoice", [["CERTKEY", key], ["CorpNum", corpNum], ["MgtKey", doc.mgtKey], ["ProcType", "ISSUE_CANCEL"], ["Memo", memo || undefined]]);
  } catch (error) {
    fail(`${error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요."} 취소됐는지는 '상태 새로 확인'으로 볼 수 있어요.`, 502);
  }
  if (code <= 0) {
    await saveDocs(env, side, monthKey, [fresh]);
    fail(await barobillErrorMessage(env, code), 409);
  }
  const cancelled: BarobillDocView = { ...fresh, result: "cancelled", state: 5031, code: null, message: memo ? `취소 메모: ${memo}` : null, cancelledAt: now, cancelledBy: by, checkedAt: now };
  const saved = await saveDocs(env, side, monthKey, [cancelled]);
  await syncRecordFromDoc(cancelled, by, saved.docs);
  console.info(`[barobill] cancel ${JSON.stringify({ env, side, month: monthKey, ok: true })}`);
  return docsView(env, side, monthKey, saved);
}

/** 바로빌에서 그 세금계산서 보기(바로빌 아이디로 로그인된 채 열리는 주소 — 60초 안에 열어야 함) */
export async function barobillDocUrl(input: { side: unknown; month: unknown; mgtKey: string }) {
  const { side, month } = input;
  assertSideMonth(side, month);
  const monthKey = month as string;
  const { env, key, corpNum, userId } = await barobillContext();
  const store = await readDocs(env, side, monthKey);
  const doc = store.docs.find((item) => item.mgtKey === input.mgtKey);
  if (!doc) fail("바로빌 발행을 찾지 못했어요. 화면을 새로 고쳐 주세요.", 404);
  let result: string;
  try {
    result = await callBarobillString(env, "GetTaxInvoicePopUpURL", [["CERTKEY", key], ["CorpNum", corpNum], ["MgtKey", doc.mgtKey], ["ID", userId], ["PWD", ""]]);
  } catch (error) {
    fail(error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요.", 502);
  }
  const code = barobillCodeOf(result);
  if (code !== null) fail(code === NOT_FOUND_CODE ? "바로빌에 없는 발행이에요(등록되지 않았어요)." : await barobillErrorMessage(env, code));
  if (!/^https?:\/\//i.test(result)) fail("바로빌이 주소를 돌려주지 않았어요. 잠시 뒤 다시 해 주세요.", 502);
  return { url: result, env };
}

// ─── 수정세금계산서(2026-12-11 관리자 요청 "국세청 발행을 했는데 수정 계산서 발급을 해야 한다면, 수정 계산서 발급으로") ─────────────
// 국세청 전송이 끝난 바로빌 발행(승인번호 있음)만 고칠 수 있음. 당초 내용 = 그 기록에 적어 둔 발행 내용(payload) · 착오·정정의 올바른 세금계산서 =
// 지금 판매·지금 매출처 정보로 다시 계산. 수정세금계산서는 당초 기록과 잇지 않고(recordId null · modify.recordId) 발행 내역에만 남깁니다 —
// 화면이 당초 줄 아래에 수정분을 보여 주고 금액을 더해 봄(barobillNetAmounts). 발행·상태 확인·발행 취소는 일반 발행과 같은 길.

type ModifyInput = { side: unknown; month: unknown; mgtKey: string; code: unknown; amount?: number | null; writeDate?: string | null };
type ModifyLine = { part: BarobillModifyPart; invoice: HometaxInvoice; supply: number; tax: number; total: number };
type ModifyPlan = {
  original: BarobillDocView;
  code: BarobillModifyCode;
  net: { supply: number; tax: number; total: number };
  current: HometaxInvoice | null;
  /** 그 기간 판매가 모두 취소·반품돼 지금 판매가 0원(current null이어도 '판매 0원'으로 셈) */
  empty: boolean;
  lines: ModifyLine[];
  sendTo: string | null;
  blocked: string | null;
  warnings: string[];
  defaults: { amount: number; writeDate: string };
  minDate: string;
  maxDate: string;
};

/** 당초분을 모두 취소하는 수정(착오·정정 · 계약의 해제 · 이중발급) 뒤에는 더 고치지 않음(바로빌 사이트에서) */
const CANCELS_ORIGINAL = new Set<BarobillModifyCode>(["1", "4", "6"]);

function dashed(compact: string) {
  return /^\d{8}$/.test(compact) ? `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}` : compact;
}

function sumItems(items: HometaxItem[]) {
  const supply = items.reduce((sum, item) => sum + Math.round(item.supply), 0);
  const tax = items.reduce((sum, item) => sum + Math.round(item.tax), 0);
  return { supply, tax, total: supply + tax };
}

/** 품목을 그대로(또는 한 줄로) 쓴 수정세금계산서 내용 — 작성일자가 당초와 다르면 품목 날짜도 작성일자로(그 달에 없는 날이 되지 않게) */
function modifyInvoice(base: HometaxInvoice, buyer: HometaxInvoice["buyer"], writeDate: string, items: HometaxItem[]): HometaxInvoice {
  const sum = sumItems(items);
  return { ...base, buyer, writeDate, items, supplyTotal: sum.supply, taxTotal: sum.tax, grossTotal: sum.total };
}

function lineOf(part: BarobillModifyPart, invoice: HometaxInvoice, kind: TaxInvoiceKind): ModifyLine {
  const sum = sumItems(invoice.items);
  const tax = kind === "exempt" ? 0 : sum.tax;
  return { part, invoice, supply: sum.supply, tax, total: sum.supply + tax };
}

/** 합계(세액 포함)를 공급가액·세액으로(과세 = ÷1.1 · 면세 = 세액 없음) */
function splitTotal(kind: TaxInvoiceKind, total: number) {
  if (kind === "exempt") return { supply: total, tax: 0 };
  const supply = Math.round(total / 1.1);
  return { supply, tax: total - supply };
}

function shortDate(compact: string) {
  return `${Number(compact.slice(4, 6))}.${Number(compact.slice(6, 8))}`;
}

async function modifyPlan(input: {
  env: BarobillEnv;
  original: BarobillDocView;
  docs: BarobillDocView[];
  code: BarobillModifyCode;
  amount?: number | null;
  writeDate?: string | null;
  testEmail: string;
  supplierEmail: string;
  /** 같은 묶음(가산세 확인 뒤 이어서)에서 이미 낸 몫은 '이미 낸 수정'으로 보지 않음 */
  batchId?: string | null;
}): Promise<ModifyPlan> {
  const { env, original, code } = input;
  const today = seoulDateKey();
  const minDate = dashed(original.writeDate);
  const empty = { supply: original.supply, tax: original.tax, total: original.total };
  const plan: ModifyPlan = { original, code, net: empty, current: null, empty: false, lines: [], sendTo: null, blocked: null, warnings: [], defaults: { amount: 0, writeDate: today }, minDate, maxDate: today };
  const stage = barobillDocStage(original);
  if (original.modify) return { ...plan, blocked: "수정세금계산서는 다시 수정할 수 없어요 — 당초 세금계산서 줄에서 '수정 발급'을 눌러 주세요." };
  if (original.env !== env) return { ...plan, blocked: "다른 바로빌 서버(시험/운영)에서 낸 발행이에요." };
  if (stage.key !== "done") {
    const why = stage.cancellable
      ? "아직 국세청에 전송되기 전이에요 — 수정세금계산서 대신 '발행 취소'를 한 뒤 다시 발행하면 돼요."
      : stage.key === "sending"
        ? "국세청에 전송하는 중이에요 — 전송이 끝난 뒤(상태 새로 확인) 수정세금계산서를 낼 수 있어요."
        : `국세청 전송이 끝난 세금계산서만 수정세금계산서를 낼 수 있어요(지금: ${stage.label}).`;
    return { ...plan, blocked: why };
  }
  if (!original.ntsSendKey) return { ...plan, blocked: "국세청 승인번호가 아직 없어요 — '상태 새로 확인' 뒤 다시 해 주세요." };
  const [record] = original.recordId ? await taxInvoiceRecordsById([original.recordId]) : [];
  const payload = record ? taxInvoiceRecordInvoice(record) : null;
  if (!record || !payload) return { ...plan, blocked: "당초 세금계산서 내용(기록)을 찾지 못해 수정세금계산서를 만들 수 없어요. 바로빌 사이트 › 세금계산서 › 수정발급에서 내 주세요." };

  const mods = input.docs.filter((doc) => doc.modify?.originalMgtKey === original.mgtKey && (!input.batchId || doc.modify.batchId !== input.batchId));
  if (mods.some((doc) => doc.result === "unknown")) return { ...plan, blocked: "지난번 수정세금계산서 결과를 몰라요 — '상태 새로 확인' 뒤 다시 해 주세요." };
  const alive = mods.filter((doc) => liveDoc(doc) && doc.result === "issued");
  const cancelled = alive.find((doc) => doc.modify && CANCELS_ORIGINAL.has(doc.modify.code));
  if (cancelled?.modify) return { ...plan, blocked: `이미 당초분을 취소하는 수정세금계산서(${BAROBILL_MODIFY_REASONS[cancelled.modify.code].label})를 냈어요 — 더 고칠 것은 바로빌 사이트에서 해 주세요.` };
  const net = barobillNetAmounts(original, alive);
  const currentState = await taxInvoiceCurrentFor(record).catch(() => ({ invoice: null, empty: false, events: [] }));
  const current = currentState.invoice;
  // 100% 취소·환불(2026-12-11 씽포유): 지금 판매 0원으로 셈 → 공급가액 변동 기본 금액 = −당초 금액
  const soldOut = !current && currentState.empty;
  const buyer = { ...payload.buyer, email: current?.buyer.email || payload.buyer.email };
  const sendTo = env === "live" ? emailOrUndefined(buyer.email) ?? null : emailOrUndefined(input.testEmail) ?? emailOrUndefined(input.supplierEmail) ?? null;
  const kind = original.kind;
  const reason = BAROBILL_MODIFY_REASONS[code];
  // 작성일자 기본값: 당초(또는 마지막으로 낸 수정세금계산서) 작성일자 뒤에 발주오라가 처리한 취소·반품이 있으면 그 마지막 처리일(2026-12-11 관리자 결정 —
  // 달을 넘긴 취소·반품은 주문한 달에서 빼고 이미 낸 달은 수정세금계산서로 · 환입·공급가액 변동의 작성일자는 그 일이 생긴 날), 없으면 오늘
  const handledUntil = dashed(alive.reduce((latest, doc) => (doc.writeDate > latest ? doc.writeDate : latest), original.writeDate));
  const hints = barobillModifyEventHints({ events: currentState.events, handledUntil, minDate, today, code });
  const writeDate = reason.date === "original" ? original.writeDate : (input.writeDate && /^\d{4}-\d{2}-\d{2}$/.test(input.writeDate) ? input.writeDate : hints.writeDate).replace(/-/g, "");
  const currentAmounts = current ? { supply: current.supplyTotal, tax: kind === "exempt" ? 0 : current.taxTotal, total: current.supplyTotal + (kind === "exempt" ? 0 : current.taxTotal) } : soldOut ? { supply: 0, tax: 0, total: 0 } : null;
  const defaultAmount = code === "3" ? Math.max(0, net.total - (currentAmounts?.total ?? 0)) : currentAmounts ? currentAmounts.total - net.total : 0;
  const next: ModifyPlan = { ...plan, net, current, empty: soldOut, sendTo, defaults: { amount: defaultAmount, writeDate: hints.writeDate } };
  const block = (why: string) => ({ ...next, blocked: why });

  if (reason.date === "event" && (dashed(writeDate) < minDate || dashed(writeDate) > today)) return block(`작성일자는 당초 작성일자(${minDate})부터 오늘(${today})까지 골라 주세요.`);
  if (!payload.buyer.address.trim()) return block("당초 세금계산서에 공급받는자 주소가 없어 바로빌이 받지 않아요. 바로빌 사이트에서 수정발급해 주세요.");

  // 당초분 취소(−): 수정이 없었으면 당초 품목 그대로 부호만 바꾸고, 있었으면 지금 금액 한 줄로
  const cancelLine = (date: string): ModifyLine => {
    const sameDay = date === original.writeDate;
    const items: HometaxItem[] = alive.length === 0 && payload.items.length <= 99
      ? payload.items.map((item) => ({ ...item, day: sameDay ? item.day : date.slice(6, 8), quantity: null, unitPrice: null, supply: -Math.round(item.supply), tax: kind === "exempt" ? 0 : -Math.round(item.tax), note: "" }))
      : [{ day: date.slice(6, 8), name: truncateHometax(`당초분 취소(${shortDate(original.writeDate)} 발행)`, 100), spec: "", quantity: null, unitPrice: null, supply: -net.supply, tax: kind === "exempt" ? 0 : -net.tax, note: "" }];
    return lineOf("cancel", modifyInvoice(payload, buyer, date, items), kind);
  };
  const deltaLine = (amounts: { supply: number; tax: number }, name: string): ModifyLine =>
    lineOf("delta", modifyInvoice(payload, buyer, writeDate, [{ day: writeDate.slice(6, 8), name: truncateHometax(name, 100), spec: "", quantity: null, unitPrice: null, supply: amounts.supply, tax: kind === "exempt" ? 0 : amounts.tax, note: "" }]), kind);

  if (code === "1") {
    if (!current) return block("지금 계산으로 올바른 세금계산서를 만들 수 없어요(그 기간 판매가 없거나 매출처 정보가 모자라요). 금액만 줄었으면 '공급가액 변동'이나 '계약의 해제'를 골라 주세요.");
    if (!current.buyer.address.trim()) return block("지금 매출처 정보에 주소가 없어요. 매출처(셀러) 정보에 주소를 넣은 뒤 다시 해 주세요.");
    const correct = lineOf("correct", { ...current, writeDate: original.writeDate, items: current.items.map((item) => ({ ...item })) }, kind);
    next.lines = [cancelLine(original.writeDate), correct];
    const sameBuyer = normalizeBusinessNumber(current.buyer.businessNumber) === normalizeBusinessNumber(payload.buyer.businessNumber) && (current.buyer.companyName || current.buyer.name) === (payload.buyer.companyName || payload.buyer.name) && current.buyer.address === payload.buyer.address && current.buyer.ceoName === payload.buyer.ceoName;
    if (sameBuyer && correct.total === net.total) next.warnings.push("지금 계산이 당초와 같아요 — 매출처 정보(상호·주소·대표자)나 금액을 먼저 고쳤는지 확인해 주세요.");
    else if (sameBuyer) next.warnings.push(`금액만 바뀌었어요(${net.total.toLocaleString("ko-KR")}원 → ${correct.total.toLocaleString("ko-KR")}원) — 판매가 취소·추가된 것이면 '공급가액 변동'(1장)이 더 맞아요.`);
  } else if (code === "2") {
    const asked = typeof input.amount === "number" && Number.isFinite(input.amount) ? Math.round(input.amount) : null;
    const total = asked ?? defaultAmount;
    if (total === 0) return block("늘거나 준 금액이 0원이에요 — 바뀐 금액(합계, 세액 포함)을 넣어 주세요.");
    if (net.total + total < 0) return block(`줄일 수 있는 금액(지금 ${net.total.toLocaleString("ko-KR")}원)보다 많이 줄일 수 없어요.`);
    const exact = currentAmounts && total === defaultAmount ? { supply: currentAmounts.supply - net.supply, tax: currentAmounts.tax - net.tax } : splitTotal(kind, total);
    next.lines = [deltaLine(exact, `${total > 0 ? "공급가액 증가분" : "공급가액 감소분"}(${shortDate(original.writeDate)} 발행분)`)];
  } else if (code === "3") {
    const asked = typeof input.amount === "number" && Number.isFinite(input.amount) ? Math.abs(Math.round(input.amount)) : null;
    const total = asked ?? defaultAmount;
    if (total <= 0) return block("반품된 금액(합계, 세액 포함)을 넣어 주세요.");
    if (total > net.total) return block(`반품 금액이 지금 금액(${net.total.toLocaleString("ko-KR")}원)보다 커요.`);
    const split = currentAmounts && total === defaultAmount ? { supply: -(net.supply - currentAmounts.supply), tax: -(net.tax - currentAmounts.tax) } : (() => { const value = splitTotal(kind, total); return { supply: -value.supply, tax: -value.tax }; })();
    next.lines = [deltaLine(split, `반품(환입)분(${shortDate(original.writeDate)} 발행분)`)];
  } else {
    if (net.total <= 0) return block("취소할 금액이 남아 있지 않아요.");
    next.lines = [cancelLine(writeDate)];
  }
  if (soldOut && code !== "4" && code !== "6" && net.total > 0) next.warnings.push("이 기간 판매가 모두 취소·환불돼 지금 판매는 0원이에요 — 거래가 취소된 것이면 '계약의 해제'(당초분 전액 −)가 맞아요.");
  next.warnings.push(...hints.warnings);
  if (env === "live" && !sendTo) next.warnings.push("거래처 메일 주소가 없어 수정세금계산서 메일은 가지 않아요(국세청에는 전송돼요).");
  if (writeDate.slice(0, 6) !== original.writeDate.slice(0, 6)) next.warnings.push(`작성일자가 ${Number(writeDate.slice(4, 6))}월이라 그 달 부가세 신고에 들어가요.`);
  return next;
}

function modifyView(env: BarobillEnv, side: TaxInvoiceSide, month: string, plan: ModifyPlan): BarobillModifyPreviewView {
  const { original } = plan;
  return {
    env,
    side,
    month,
    code: plan.code,
    original: { mgtKey: original.mgtKey, kind: original.kind, partnerName: original.partnerName, businessNumber: original.businessNumber, writeDate: original.writeDate, receiptType: original.receiptType, supply: original.supply, tax: original.tax, total: original.total, ntsSendKey: original.ntsSendKey },
    net: plan.net,
    current: plan.current ? { supply: plan.current.supplyTotal, tax: original.kind === "exempt" ? 0 : plan.current.taxTotal, total: plan.current.supplyTotal + (original.kind === "exempt" ? 0 : plan.current.taxTotal) } : plan.empty ? { supply: 0, tax: 0, total: 0 } : null,
    lines: plan.lines.map((line) => ({
      part: line.part,
      writeDate: line.invoice.writeDate,
      supply: line.supply,
      tax: line.tax,
      total: line.total,
      itemCount: line.invoice.items.length,
      itemSummary: line.invoice.items.slice(0, 2).map((item) => item.name).join(", ") + (line.invoice.items.length > 2 ? ` 외 ${line.invoice.items.length - 2}줄` : ""),
      buyerName: line.invoice.buyer.companyName || line.invoice.buyer.name,
      businessNumber: normalizeBusinessNumber(line.invoice.buyer.businessNumber) || null
    })),
    sendTo: plan.sendTo,
    blocked: plan.blocked,
    warnings: plan.warnings,
    defaults: plan.defaults,
    minDate: plan.minDate,
    maxDate: plan.maxDate
  };
}

function cleanModifyCode(code: unknown): BarobillModifyCode {
  if (!isBarobillModifyCode(code)) fail("수정 사유를 골라 주세요(기재사항 착오·정정 · 공급가액 변동 · 환입 · 계약의 해제 · 이중발급).");
  return code;
}

/** 수정세금계산서 확인 창: 당초·지금 금액 · 낼 장(취소분 · 올바른 것 · 늘거나 준 금액) · 못 내는 까닭(바로빌에 묻지 않음) */
export async function previewBarobillModify(input: ModifyInput): Promise<BarobillModifyPreviewView> {
  const { side, month } = input;
  assertSideMonth(side, month);
  const monthKey = month as string;
  const code = cleanModifyCode(input.code);
  const env = barobillEnv();
  const store = await readDocs(env, side, monthKey);
  const original = store.docs.find((doc) => doc.mgtKey === input.mgtKey);
  if (!original) fail("수정할 바로빌 발행을 찾지 못했어요. 화면을 새로 고쳐 주세요.", 404);
  const [settings, hometax] = await Promise.all([readBarobillSettings(), getHometaxSettings()]);
  const plan = await modifyPlan({ env, original, docs: store.docs, code, amount: input.amount, writeDate: input.writeDate, testEmail: settings.testEmail, supplierEmail: hometax.supplier.email });
  return modifyView(env, side, monthKey, plan);
}

/**
 * 수정세금계산서 발행: 당초 상태를 바로빌에 새로 물어(국세청 전송 완료·승인번호) → 계획 → 한 장씩(착오·정정은 취소분 → 올바른 것, 앞 장이 안 나가면 멈춤).
 * force = 가산세가 예상돼도 발급(-26012 뒤 관리자가 고름) · batchId = 같은 묶음에서 이미 낸 장은 건너뜀.
 */
export async function issueBarobillModify(input: ModifyInput & { force?: boolean; batchId?: string | null }, by: string | null): Promise<BarobillModifyIssueView> {
  const { side, month } = input;
  assertSideMonth(side, month);
  const monthKey = month as string;
  const code = cleanModifyCode(input.code);
  const ctx = await barobillContext();
  const { env, key, corpNum } = ctx;
  const supplierProblems = supplierProblemsOf(ctx.hometax.supplier);
  if (supplierProblems.length > 0) fail(`공급자(두고푸드) 정보를 먼저 채워 주세요: ${supplierProblems.join(", ")}`);
  if (env === "live" && !(await taxInvoiceRecordsReady())) fail(TAX_INVOICE_NOT_READY, 409);
  const batchId = input.batchId && /^[0-9a-f-]{36}$/i.test(input.batchId) ? input.batchId : randomUUID();
  const settings: IssueSettings = { userId: ctx.userId, corpNum, supplier: ctx.hometax.supplier, contactName: ctx.settings.contactName, contactPhone: ctx.settings.contactPhone };
  const outcomes: BarobillIssueOutcome[] = [];
  const owner = await takeLock(env);
  try {
    let store = await readDocs(env, side, monthKey);
    const found = store.docs.find((doc) => doc.mgtKey === input.mgtKey);
    if (!found) fail("수정할 바로빌 발행을 찾지 못했어요. 화면을 새로 고쳐 주세요.", 404);
    let state: DocState;
    try {
      state = await stateOf(env, key, corpNum, found.mgtKey);
    } catch (error) {
      fail(error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요.", 502);
    }
    const original = applyState(found, state, new Date().toISOString());
    store = await saveDocs(env, side, monthKey, [original]);
    const plan = await modifyPlan({ env, original, docs: store.docs, code, amount: input.amount, writeDate: input.writeDate, testEmail: ctx.settings.testEmail, supplierEmail: ctx.hometax.supplier.email, batchId });
    if (plan.blocked) fail(plan.blocked, 409);
    const already = new Set(store.docs.filter((doc) => doc.modify?.batchId === batchId && liveDoc(doc)).map((doc) => doc.modify!.part));
    let seq = store.docs.filter((doc) => doc.modify?.originalMgtKey === original.mgtKey).length;
    for (const line of plan.lines) {
      if (already.has(line.part)) {
        outcomes.push(modifyOutcome(original, line, "skipped", `${BAROBILL_MODIFY_PART_LABELS[line.part]}은 이미 냈어요.`, null));
        continue;
      }
      seq += 1;
      const result = await issueModifyOne({ env, key, corpNum, side, month: monthKey, settings, force: Boolean(input.force), by, plan, line, mgtKey: barobillModifyMgtKey(original.mgtKey, seq), batchId });
      outcomes.push(result);
      if (!result.ok) break;
    }
  } finally {
    await releaseLock(env, owner).catch(() => undefined);
  }
  console.info(`[barobill] modify ${JSON.stringify({ env, side, month: monthKey, code, batch: batchId.slice(0, 8), issued: outcomes.filter((item) => item.result === "issued").length, failed: outcomes.filter((item) => item.result === "failed").length, unknown: outcomes.filter((item) => item.result === "unknown").length, late: outcomes.some((item) => item.late), force: Boolean(input.force) })}`);
  return { env, batchId, outcomes, docs: docsView(env, side, monthKey, await readDocs(env, side, monthKey)) };
}

function modifyOutcome(original: BarobillDocView, line: ModifyLine, result: BarobillIssueOutcome["result"], message: string, mgtKey: string | null, extra: Partial<BarobillIssueOutcome> = {}): BarobillIssueOutcome {
  return { kind: original.kind, partnerKey: taxBaseKey(original.partnerKey), partnerName: line.invoice.buyer.companyName || line.invoice.buyer.name || original.partnerName, result, ok: result === "issued", mgtKey, code: null, message, late: false, range: null, ...extra };
}

async function issueModifyOne(input: { env: BarobillEnv; key: string; corpNum: string; side: TaxInvoiceSide; month: string; settings: IssueSettings; force: boolean; by: string | null; plan: ModifyPlan; line: ModifyLine; mgtKey: string; batchId: string }): Promise<BarobillIssueOutcome> {
  const { env, key, corpNum, side, month, plan, line, mgtKey } = input;
  const original = plan.original;
  const label = `수정세금계산서(${BAROBILL_MODIFY_REASONS[plan.code].label} · ${BAROBILL_MODIFY_PART_LABELS[line.part]})`;
  const now = new Date().toISOString();
  const base: BarobillDocView = {
    mgtKey,
    attempt: 1,
    env,
    side,
    kind: original.kind,
    month,
    partnerKey: original.partnerKey,
    partnerName: (line.invoice.buyer.companyName || line.invoice.buyer.name || original.partnerName).slice(0, 120),
    businessNumber: normalizeBusinessNumber(line.invoice.buyer.businessNumber) || original.businessNumber,
    recordId: null,
    supply: line.supply,
    tax: line.tax,
    total: line.total,
    writeDate: line.invoice.writeDate,
    receiptType: original.receiptType,
    email: plan.sendTo,
    createdAt: now,
    createdBy: input.by,
    result: "unknown",
    code: null,
    message: "바로빌에 보내는 중이에요.",
    state: null,
    ntsState: null,
    ntsSendKey: null,
    ntsResult: null,
    ntsSendDT: null,
    ntsResultDT: null,
    issueDT: null,
    checkedAt: null,
    cancelledAt: null,
    cancelledBy: null,
    modify: { code: plan.code, part: line.part, originalMgtKey: original.mgtKey, originalNtsSendKey: original.ntsSendKey ?? "", recordId: original.recordId, batchId: input.batchId }
  };
  await saveDocs(env, side, month, [base]);
  let code: number;
  try {
    code = await callBarobillInt(env, "RegistAndIssueTaxInvoice", [
      ["CERTKEY", key],
      ["CorpNum", corpNum],
      ["Invoice", invoiceFields({ kind: original.kind, invoice: line.invoice, receiptType: original.receiptType, mgtKey, sendTo: plan.sendTo, settings: input.settings, modify: { code: plan.code, originalNtsSendKey: original.ntsSendKey ?? "" } })],
      ["SendSMS", false],
      ["ForceIssue", input.force]
    ]);
  } catch (error) {
    const why = error instanceof BarobillHttpError ? error.message : "바로빌에 연결하지 못했어요.";
    const message = `바로빌 응답을 받지 못했어요(${why}). '상태 새로 확인'을 누르면 발행됐는지 알 수 있어요 — 확인 전에는 다시 보내지 않아요.`;
    await saveDocs(env, side, month, [{ ...base, message }]);
    return modifyOutcome(original, line, "unknown", message, mgtKey);
  }
  if (code > 0) {
    await saveDocs(env, side, month, [{ ...base, result: "issued", message: null, state: 3014, ntsState: 1, checkedAt: now }]);
    return modifyOutcome(original, line, "issued", `${label}를 발행했어요.`, mgtKey);
  }
  if (DUPLICATE_KEY_CODES.has(code)) {
    const state = await stateOf(env, key, corpNum, mgtKey).catch(() => null);
    if (state && state.state > 0 && state.state !== 1000 && state.state !== 5031) {
      await saveDocs(env, side, month, [applyState(base, state, now)]);
      return modifyOutcome(original, line, "issued", `${label}가 바로빌에 이미 발행돼 있었어요.`, mgtKey);
    }
  }
  const message = await barobillErrorMessage(env, code);
  await saveDocs(env, side, month, [{ ...base, result: "failed", code, message, checkedAt: now }]);
  return modifyOutcome(original, line, "failed", message, mgtKey, { code, late: code === LATE_CODE });
}
