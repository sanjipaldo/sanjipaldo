// 바로빌 2단계(2026-12-10 관리자 요청 "기획을 잡고, 작업을 하나씩" — ② 매출처 세금계산서(과세)·계산서(면세)를 바로빌로 발행).
// 세금계산서 메뉴 매출처 탭에서 고른 거래처의 세금계산서를 바로빌로 바로 발행(RegistAndIssueTaxInvoice)하고, 국세청 전송 상태·승인번호를
// 확인하고(GetTaxInvoiceStatesEX), 국세청 전송 전이면 발행 취소(ProcTaxInvoice ISSUE_CANCEL)합니다. 화면 pages/admin/tax-invoice-barobill-issue.tsx.
//  · 시험 서버(BAROBILL_ENV=test): 세금계산서 기록(tax_invoice_records)을 바꾸지 않음 · 받는 사람 메일은 '시험 발행 받는 메일'(없으면 공급자 이메일)로
//    바꿔 보냄 — 시험 서버도 실제로 메일을 보내서 거래처에 시험 세금계산서 메일이 가지 않게.
//  · 운영 서버(live): 기록을 '바로빌 발행 전'(method barobill)으로 남긴 뒤 발행 → 성공하면 발행 완료(오늘) · 국세청 전송 완료면 승인번호 ·
//    발행 취소하면 발행 전으로. 관리번호 = 기록 id로 정해(barobillRecordMgtKey) 같은 기록을 두 번 발행하지 않음(바로빌이 같은 관리번호를 거절).
//  · 발행 한 장마다 결과를 baljuora_sync_store "barobill_docs:<env>:<side>:<month>"에 남김(관리번호·결과·바로빌 상태·메일 보낸 곳 — 비밀 값 없음).
//    바로빌에 보내기 전에 '모름'으로 먼저 적어, 응답을 못 받고 끊겨도 다음 발행 전에 바로빌 상태로 알아냄(모르는 채 다시 발행하지 않음).
//  · 한 번 부를 때 20초 안에서만 새로 보내고 나머지는 remaining으로 돌려줌(화면이 이어서 부름 — Vercel 함수 60초).
//  · 판매 수수료(매입처) 세금계산서는 다음 단계(③).
import { randomBytes, randomUUID } from "node:crypto";
import {
  barobillDocStage,
  barobillInvoiceType,
  barobillPurposeType,
  barobillRecordMgtKey,
  barobillTaxType,
  type BarobillDocsView,
  type BarobillDocView,
  type BarobillEnv,
  type BarobillIssueOutcome,
  type BarobillIssueView,
  type BarobillPreviewItem,
  type BarobillPreviewView
} from "@repo/shared/barobill";
import { hometaxSupplierProblems, normalizeBusinessNumber, truncateHometax, type HometaxInvoice, type HometaxSupplier } from "@repo/shared/baljuora-sales";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import {
  isTaxApprovalNumber,
  isTaxInvoiceMonth,
  TAX_INVOICE_METHOD_LABELS,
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
  taxInvoiceCandidates,
  taxInvoiceMonthRecords,
  taxInvoiceRecordKey,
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

function assertSales(side: unknown, month: unknown): asserts month is string {
  if (side === "purchase") fail("판매 수수료(매입처) 세금계산서는 다음 단계에서 바로빌로 발행할 수 있어요. 지금은 클로브·홈택스 엑셀로 발행해 주세요.");
  if (side !== "sales") fail("매출처·매입처 중 하나를 골라 주세요.");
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

/** 이 거래처·종류의 바로빌 발행(오래된 것부터) */
function docsFor(docs: BarobillDocView[], kind: TaxInvoiceKind, partnerKey: string) {
  return docs.filter((doc) => doc.kind === kind && doc.partnerKey === partnerKey);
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

function invoiceFields(input: { kind: TaxInvoiceKind; invoice: HometaxInvoice; receiptType: "01" | "02"; mgtKey: string; sendTo: string | null; settings: IssueSettings }): SoapFields {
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
    ["WriteDate", invoice.writeDate],
    ["AmountTotal", String(supply)],
    ["TaxTotal", String(tax)],
    ["TotalAmount", String(supply + tax)],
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
  prior: BarobillDocView[];
};

function supplierProblemsOf(supplier: HometaxSupplier) {
  const problems = hometaxSupplierProblems(supplier);
  if (!supplier.address.trim()) problems.push("공급자 주소");
  if (!emailOrUndefined(supplier.email) && !problems.includes("공급자 이메일 형식")) problems.push("공급자 이메일(바로빌은 공급자 이메일이 꼭 있어야 해요)");
  return problems;
}

function planOf(input: { env: BarobillEnv; target: TaxInvoiceTarget; candidate: TaxInvoiceCandidate; record: TaxInvoiceRecordRow | undefined; docs: BarobillDocView[]; testEmail: string; supplierEmail: string; today: string }): Plan {
  const { env, candidate, record } = input;
  const buyer = candidate.invoice.buyer;
  const buyerEmail = emailOrUndefined(buyer.email) ?? null;
  const sendTo = env === "live" ? buyerEmail : emailOrUndefined(input.testEmail) ?? emailOrUndefined(input.supplierEmail) ?? null;
  const prior = docsFor(input.docs, candidate.kind, candidate.partnerKey);
  const warnings: string[] = [];
  let blocked: string | null = null;
  const alive = prior.filter(liveDoc);
  if (candidate.invoice.writeDate > input.today) blocked = "작성일자(그 달 말일)가 아직 오지 않아 발행할 수 없어요. 그 달이 끝난 뒤 발행해 주세요.";
  else if (!buyer.address.trim()) blocked = "매출처 사업장 주소가 없어 바로빌이 받지 않아요. 매출처(셀러) 정보에 주소를 넣어 주세요.";
  else if (env === "live" && record?.status === "issued") {
    const how = taxInvoiceMethodOf(record.method);
    blocked = how === "barobill"
      ? "바로빌로 이미 발행했어요. 다시 내려면 아래 '바로빌 발행 내역'에서 먼저 발행 취소해 주세요."
      : `이미 발행 완료로 표시돼 있어요(${TAX_INVOICE_METHOD_LABELS[how]}). 바로빌로 다시 내면 세금계산서가 두 장이 돼요 — 정말 다시 내려면 먼저 '발행 완료 되돌리기'를 해 주세요.`;
  } else if (env === "live" && alive.some((doc) => doc.result === "issued")) {
    blocked = "바로빌로 이미 발행한 세금계산서가 있어요. 다시 내려면 '바로빌 발행 내역'에서 먼저 발행 취소해 주세요(바로빌 사이트에서 직접 취소했다면 '상태 새로 확인').";
  }
  if (!blocked) {
    if (env === "live" && alive.some((doc) => doc.result === "unknown")) warnings.push("지난번 발행 결과를 몰라요 — 보내기 전에 바로빌 상태를 먼저 확인하고, 이미 발행됐으면 다시 보내지 않아요.");
    if (env === "test" && alive.some((doc) => doc.result === "issued")) warnings.push("시험 서버에 이미 발행한 건이 있어요. 다시 발행하면 시험 세금계산서가 한 장 더 생겨요.");
    if (env === "live" && !buyerEmail) warnings.push("거래처 메일 주소가 없어 세금계산서 메일은 가지 않아요(국세청에는 전송돼요).");
    if (env === "test" && !sendTo) warnings.push("받을 메일이 없어 메일은 보내지 않아요('바로빌 연결' 칸의 시험 발행 받는 메일).");
    if (env === "live" && record && record.status === "prepared" && taxInvoiceMethodOf(record.method) === "clobe") warnings.push("클로브 발행 대기로 기록돼 있어요 — 바로빌로 발행하면 클로브 요청은 쓰지 마세요(두 장이 돼요).");
    if (prior.some((doc) => doc.result === "cancelled" || doc.state === 5031)) warnings.push("발행 취소한 뒤 다시 발행해요(새 관리번호).");
  }
  return { target: input.target, candidate, record, sendTo, blocked, warnings, prior };
}

function cleanTargets(targets: TaxInvoiceTarget[]) {
  const seen = new Map<string, TaxInvoiceTarget>();
  for (const target of targets) {
    if ((target.kind !== "taxable" && target.kind !== "exempt") || typeof target.partnerKey !== "string" || !target.partnerKey) continue;
    seen.set(taxInvoiceTargetKey(target), { kind: target.kind, partnerKey: target.partnerKey });
  }
  return [...seen.values()].slice(0, MAX_TARGETS);
}

async function loadPlans(env: BarobillEnv, month: string, targets: TaxInvoiceTarget[], docs: BarobillDocView[]) {
  const [data, settings, hometax] = await Promise.all([taxInvoiceCandidates("sales", month), readBarobillSettings(), getHometaxSettings()]);
  const records = env === "live" ? await taxInvoiceMonthRecords("sales", month) : [];
  const byRecord = new Map(records.map((row) => [taxInvoiceRecordKey(row.kind, row.partnerKey), row]));
  const byTarget = new Map(data.candidates.map((candidate) => [taxInvoiceTargetKey(candidate), candidate]));
  const today = compactToday();
  const plans: Plan[] = [];
  const missing: TaxInvoiceTarget[] = [];
  for (const target of targets) {
    const candidate = byTarget.get(taxInvoiceTargetKey(target));
    if (!candidate) {
      missing.push(target);
      continue;
    }
    plans.push(planOf({ env, target, candidate, record: byRecord.get(taxInvoiceRecordKey(candidate.kind, candidate.partnerKey)), docs, testEmail: settings.testEmail, supplierEmail: hometax.supplier.email, today }));
  }
  return { data, settings, hometax, plans, missing };
}

/** 발행 전 확인 창: 받는 곳·금액·메일 보낼 곳·못 보내는 까닭(바로빌에 묻지 않음) */
export async function previewBarobillIssue(input: { side: unknown; month: unknown; targets: TaxInvoiceTarget[] }): Promise<BarobillPreviewView> {
  const { side, month } = input;
  assertSales(side, month);
  const env = barobillEnv();
  const targets = cleanTargets(input.targets);
  if (targets.length === 0) fail("바로빌로 발행할 세금계산서를 골라 주세요.");
  const store = await readDocs(env, "sales", month);
  const notReady = env === "live" && !(await taxInvoiceRecordsReady()) ? TAX_INVOICE_NOT_READY : null;
  const { data, settings, hometax, plans, missing } = await loadPlans(env, month, targets, store.docs);
  const items: BarobillPreviewItem[] = plans.map((plan) => ({
    kind: plan.candidate.kind,
    partnerKey: plan.candidate.partnerKey,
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
    lastDoc: plan.prior.at(-1) ?? null
  }));
  return {
    env,
    side: "sales",
    month,
    writeDate: data.writeDate,
    supplierProblems: supplierProblemsOf(hometax.supplier),
    notReady,
    items,
    notFound: missing.length,
    issuable: items.filter((item) => !item.blocked).length,
    testEmail: env === "test" ? emailOrUndefined(settings.testEmail) ?? emailOrUndefined(hometax.supplier.email) ?? null : null
  };
}

// ─── 발행 ───────────────────────────────────────────────────────────────────────────

function outcomeOf(plan: Pick<Plan, "candidate">, result: BarobillIssueOutcome["result"], message: string, extra: Partial<BarobillIssueOutcome> = {}): BarobillIssueOutcome {
  return {
    kind: plan.candidate.kind,
    partnerKey: plan.candidate.partnerKey,
    partnerName: plan.candidate.partnerName,
    result,
    ok: result === "issued",
    mgtKey: null,
    code: null,
    message,
    late: false,
    ...extra
  };
}

function testMgtKey() {
  return `DT${randomBytes(16).toString("hex").toUpperCase()}`.slice(0, 24);
}

/**
 * 고른 거래처의 세금계산서·계산서를 바로빌로 발행(한 번 부를 때 20초 안 · 나머지는 remaining).
 * force = 기한이 지나 가산세가 예상돼도 발급(-26012 뒤 관리자가 고름).
 */
export async function issueWithBarobill(input: { side: unknown; month: unknown; targets: TaxInvoiceTarget[]; force?: boolean; batchId?: string | null }, by: string | null): Promise<BarobillIssueView> {
  const { side, month } = input;
  assertSales(side, month);
  if (month > seoulDateKey().slice(0, 7)) fail("아직 오지 않은 달은 발행할 수 없어요.");
  const targets = cleanTargets(input.targets);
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
    let store = await readDocs(env, "sales", month);
    const { plans, missing } = await loadPlans(env, month, targets, store.docs);
    for (const target of missing) {
      outcomes.push({ kind: target.kind, partnerKey: target.partnerKey, partnerName: target.partnerKey.replace(/^name:/, ""), result: "skipped", ok: false, mgtKey: null, code: null, message: "이번 계산에서 찾지 못했어요(판매가 바뀌었거나 매출처 정보가 모자라요). 화면을 새로 고친 뒤 다시 골라 주세요.", late: false });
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
      const result = env === "live"
        ? await issueLive({ env, key, corpNum, month, plan, settings, force, batchId, by, docs: store.docs })
        : await issueOne({ env, key, corpNum, month, plan, settings, force, by, mgtKey: testMgtKey(), attempt: 1, record: null });
      outcomes.push(result.outcome);
      store = { ...store, docs: result.docs ?? store.docs };
    }
  } finally {
    await releaseLock(env, owner).catch(() => undefined);
  }
  const counts = { issued: 0, failed: 0, skipped: 0, unknown: 0 };
  for (const outcome of outcomes) counts[outcome.result] += 1;
  // 기록에는 거래처 이름·메일·아이디를 남기지 않음(수만)
  console.info(`[barobill] issue ${JSON.stringify({ env, month, batch: batchId.slice(0, 8), picked: targets.length, ...counts, late: outcomes.filter((outcome) => outcome.late).length, remaining: remaining.length, force })}`);
  const finalStore = await readDocs(env, "sales", month);
  return { env, batchId, outcomes, remaining, docs: docsView(env, "sales", month, finalStore) };
}

type IssueContext = { env: BarobillEnv; key: string; corpNum: string; month: string; settings: IssueSettings; force: boolean; by: string | null };

/** 운영: 지난 발행 결과를 먼저 알아내고(모르면 다시 보내지 않음) 기록 → 관리번호(기록 id) → 발행 */
async function issueLive(input: IssueContext & { plan: Plan; batchId: string; docs: BarobillDocView[] }): Promise<{ outcome: BarobillIssueOutcome; docs?: BarobillDocView[] }> {
  const { env, key, corpNum, month, plan } = input;
  const now = new Date().toISOString();
  // ① 결과를 모르는 지난 발행: 바로빌에 물어 정함
  const changed: BarobillDocView[] = [];
  for (const doc of plan.prior.filter((item) => item.result === "unknown")) {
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
  if (changed.length > 0) docs = (await saveDocs(env, "sales", month, changed)).docs;
  const prior = docsFor(docs, plan.candidate.kind, plan.candidate.partnerKey);
  if (prior.some((doc) => liveDoc(doc) && doc.result === "issued")) {
    const issued = prior.filter((doc) => liveDoc(doc) && doc.result === "issued").at(-1)!;
    await syncRecordFromDoc(issued, input.by);
    return { outcome: outcomeOf(plan, "skipped", "바로빌에 이미 발행돼 있었어요(지난번 응답을 못 받았던 건) — 다시 보내지 않았어요.", { mgtKey: issued.mgtKey }), docs };
  }
  if (prior.some((doc) => doc.result === "unknown")) {
    return { outcome: outcomeOf(plan, "skipped", "지난번 발행이 아직 바로빌에서 처리 중이에요. '상태 새로 확인' 뒤 다시 해 주세요."), docs };
  }
  // ② 기록(발행 전 · 바로빌) — 금액이 바뀌었으면 새 금액으로
  const record = await saveBarobillTaxInvoiceRecord("sales", month, plan.candidate, plan.record, input.batchId, input.by);
  // ③ 관리번호: 같은 기록에서 취소한 발행이 있으면 다음 차례(취소한 관리번호는 다시 못 씀)
  const cancelledAttempts = docs.filter((doc) => doc.recordId === record.id && (doc.result === "cancelled" || doc.state === 5031)).map((doc) => doc.attempt);
  const attempt = cancelledAttempts.length > 0 ? Math.max(...cancelledAttempts) + 1 : 1;
  return issueOne({ ...input, mgtKey: barobillRecordMgtKey(record.id, attempt), attempt, record });
}

/** 한 장 보내기: '모름'으로 먼저 적고 → 바로빌 → 결과 적기(운영은 기록도) */
async function issueOne(input: IssueContext & { plan: Plan; mgtKey: string; attempt: number; record: TaxInvoiceRecordRow | null; retried?: boolean }): Promise<{ outcome: BarobillIssueOutcome; docs?: BarobillDocView[] }> {
  const { env, key, corpNum, month, plan, mgtKey, record } = input;
  const candidate = plan.candidate;
  const now = new Date().toISOString();
  const base: BarobillDocView = {
    mgtKey,
    attempt: input.attempt,
    env,
    side: "sales",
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
  await saveDocs(env, "sales", month, [base]);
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
    const store = await saveDocs(env, "sales", month, [doc]);
    return { outcome: outcomeOf(plan, "unknown", doc.message, { mgtKey }), docs: store.docs };
  }
  if (code > 0) {
    const doc: BarobillDocView = { ...base, result: "issued", message: null, state: 3014, ntsState: 1, checkedAt: now };
    const store = await saveDocs(env, "sales", month, [doc]);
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
      await saveDocs(env, "sales", month, [{ ...applyState(base, state, now), message: "바로빌에서 취소된 관리번호예요." }]);
      return issueOne({ ...input, mgtKey: barobillRecordMgtKey(record.id, input.attempt + 1), attempt: input.attempt + 1, retried: true });
    } else if (state && state.state > 0) {
      const doc = applyState(base, state, now);
      const store = await saveDocs(env, "sales", month, [doc]);
      if (record && doc.result === "issued") await markTaxInvoiceRecords([record], "issued", dateOfBarobill(state.issueDT) ?? seoulDateKey(), input.by);
      return { outcome: outcomeOf(plan, doc.result === "issued" ? "skipped" : "failed", doc.result === "issued" ? "바로빌에 이미 발행돼 있었어요 — 다시 보내지 않았어요." : "바로빌에 같은 관리번호가 있어요. '상태 새로 확인' 뒤 다시 해 주세요.", { mgtKey, code }), docs: store.docs };
    }
  }
  const message = await barobillErrorMessage(env, code);
  const doc: BarobillDocView = { ...base, result: "failed", code, message, checkedAt: now };
  const store = await saveDocs(env, "sales", month, [doc]);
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
  assertSales(side, month);
  const env = barobillEnv();
  return docsView(env, "sales", month, await readDocs(env, "sales", month));
}

/** 끝나지 않은 발행(국세청 전송 전·전송 중·결과 모름)의 바로빌 상태를 새로 묻고, 운영이면 기록(발행 완료·승인번호·취소)도 맞춤 */
export async function checkBarobillDocs(input: { side: unknown; month: unknown }, by: string | null): Promise<BarobillDocsView> {
  const { side, month } = input;
  assertSales(side, month);
  const { env, key, corpNum } = await barobillKeyContext();
  const store = await readDocs(env, "sales", month);
  const open = store.docs.filter((doc) => !barobillDocStage(doc).final || doc.result === "unknown");
  const now = new Date().toISOString();
  if (open.length === 0) return docsView(env, "sales", month, await saveDocs(env, "sales", month, [], now));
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
  const saved = await saveDocs(env, "sales", month, changed, now);
  if (env === "live") {
    for (const doc of changed) await syncRecordFromDoc(doc, by, saved.docs);
  }
  const stages = changed.map((doc) => barobillDocStage(doc).key);
  console.info(`[barobill] check ${JSON.stringify({ env, month, asked: open.length, answered: changed.length, done: stages.filter((key) => key === "done").length, cancelled: stages.filter((key) => key === "cancelled").length, failed: stages.filter((key) => key === "failed" || key === "nts_failed").length })}`);
  return docsView(env, "sales", month, saved);
}

/** 발행 취소(국세청 전송 전만 — 바로빌이 거래처에 취소 메일을 보냄) · 운영이면 기록을 발행 전으로 */
export async function cancelBarobillDoc(input: { side: unknown; month: unknown; mgtKey: string; memo?: string | null }, by: string | null): Promise<BarobillDocsView> {
  const { side, month } = input;
  assertSales(side, month);
  const { env, key, corpNum } = await barobillKeyContext();
  const store = await readDocs(env, "sales", month);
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
    const saved = await saveDocs(env, "sales", month, [fresh]);
    await syncRecordFromDoc(fresh, by, saved.docs);
    return docsView(env, "sales", month, saved);
  }
  if (state.state < 0) {
    await saveDocs(env, "sales", month, [fresh]);
    fail(state.state === NOT_FOUND_CODE ? "바로빌에 없는 발행이에요(등록되지 않았어요). 취소할 것이 없어요." : await barobillErrorMessage(env, state.state), 409);
  }
  if (state.state !== 3014 || state.ntsState !== 1) {
    await saveDocs(env, "sales", month, [fresh]);
    const why = state.ntsState === 2 || state.ntsState === 3 || state.ntsState === 4
      ? "국세청으로 이미 전송했거나 전송 중이라 취소할 수 없어요. 고치려면 수정세금계산서를 발행해야 해요(바로빌 화면 › 매출 목록)."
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
    await saveDocs(env, "sales", month, [fresh]);
    fail(await barobillErrorMessage(env, code), 409);
  }
  const cancelled: BarobillDocView = { ...fresh, result: "cancelled", state: 5031, code: null, message: memo ? `취소 메모: ${memo}` : null, cancelledAt: now, cancelledBy: by, checkedAt: now };
  const saved = await saveDocs(env, "sales", month, [cancelled]);
  await syncRecordFromDoc(cancelled, by, saved.docs);
  console.info(`[barobill] cancel ${JSON.stringify({ env, month, ok: true })}`);
  return docsView(env, "sales", month, saved);
}

/** 바로빌에서 그 세금계산서 보기(바로빌 아이디로 로그인된 채 열리는 주소 — 60초 안에 열어야 함) */
export async function barobillDocUrl(input: { side: unknown; month: unknown; mgtKey: string }) {
  const { side, month } = input;
  assertSales(side, month);
  const { env, key, corpNum, userId } = await barobillContext();
  const store = await readDocs(env, "sales", month);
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
