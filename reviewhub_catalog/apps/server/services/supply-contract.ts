// 두고푸드 물품 공급 계약서 전자서명(2026-12-29 관리자 요청 "판매수수료 or 도매 두 조건으로 입점 — 입점 완료 뒤 공급사 첫 로그인 창에서
// 계약서를 보고 마우스·손가락 또는 이름으로 서명하고 '이 공급사 계약서에 동의하였습니다'를 타이핑하면 최종 입점").
//
// 계약서 글·거래 조건표·동의 문구 = packages/shared/src/supply-contract.ts(빈 계약서 PDF와 같은 글).
// 이 파일이 하는 일:
//  · 지금 계약서 = 그 공급사의 정산 방식(공급사 관리 › 정산 방식) + 판매 수수료 부가세(세금계산서 메뉴 설정)로 거래 조건표를 채우고,
//    당사자 = 회사(세금계산서 메뉴 '공급자(우리 회사) 정보'의 대표자·사업자등록번호·주소) · 공급사(입점 정보 창의 상호·대표자·사업자등록번호·주소)
//  · 내용 확인값 = 계약서 전체 글(supplyContractCanonicalText)의 SHA-256. 공급사가 본 확인값과 서명 때 서버가 다시 계산한 값이 다르면
//    (그사이 관리자가 조건을 바꿈) 서명을 받지 않습니다(409).
//  · 서명 = supplier_contract_signatures 1행(migration 047) — 지우거나 고치지 않고 쌓기만. 그린 서명은 PNG를 풀어 정말 그렸는지 확인합니다.
//  · 서명해야 하는 공급사(mustSign): 아직 서명하지 않은 '입점 축하 메일로 아이디를 만든' 공급사 중 입점 정보를 2026-12-29 이후에 처음 낸(또는
//    아직 안 낸) 곳 + 관리자가 '서명 요청'을 누른 뒤 아직 서명하지 않은 곳. 지금 조건으로 이미 서명했으면 막지 않습니다.
//    서명 뒤 정산 방식이 바뀌면 상태가 '거래 조건이 바뀜'이 되고(내 정보·관리자 창에 보임), 관리자가 '서명 요청'을 누르면 다음 로그인 때 다시 서명합니다.
// 저장 자리: 서명 = supplier_contract_signatures · 관리자 서명 요청 = baljuora_sync_store "supplier_contract_request:<공급사 id>"
// 서버 로그에는 공급사 id 앞 8자리·버전·서명 방법만 남깁니다(이름·서명·접속 주소·브라우저 정보는 남기지 않음).
// 표(047)가 없으면(운영 DB를 쓰는 미리보기 배포) 읽기는 ready=false로 비켜 가고 서명은 503입니다.
import { createHash, randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { desc, eq } from "drizzle-orm";
import {
  SUPPLY_CONTRACT_COMPANY,
  SUPPLY_CONTRACT_REQUIRED_SINCE,
  SUPPLY_CONTRACT_TITLE,
  SUPPLY_CONTRACT_VERSION,
  cleanContractParties,
  cleanContractRows,
  cleanSignerName,
  normalizeAgreePhrase,
  sameSupplyContractTerms,
  supplyContractCanonicalText,
  supplyContractDoc,
  supplyContractSignProblem,
  supplyContractTermRows,
  supplyContractTermsOf,
  type ContractTermRow,
  type SupplyContractAdminView,
  type SupplyContractParties,
  type SupplyContractPreviewView,
  type SupplyContractSignInput,
  type SupplyContractSignatureType,
  type SupplyContractSignatureView,
  type SupplyContractStatus,
  type SupplyContractSummary,
  type SupplyContractTerms,
  type SupplyContractView
} from "@repo/shared/supply-contract";
import type { SupplierSettlementSettings } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncStore, supplierContractSignatures, type SupplierContractSignatureRow } from "../db/schema";
import { getHometaxSettings } from "./baljuora-sales";
import { supplierContractBasics } from "./supplier-onboarding";
import { supplierSettlementSettings, type SupplierContext } from "./supplier-portal";
import { effectiveSettlementFor } from "./supplier-settlement";

const REQUEST_PREFIX = "supplier_contract_request:";
/** 관리자 창에 보여 줄 서명 기록 수 */
const ADMIN_SIGNATURE_LIMIT = 20;

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

// ── 표(047)가 있는지 ─────────────────────────────────────────────────────

function errorTexts(error: unknown) {
  const cause = (error as { cause?: { message?: string } })?.cause;
  return [error instanceof Error ? error.message : String(error), cause?.message ?? ""];
}

function isMissingContractTable(error: unknown) {
  return errorTexts(error).some((text) => /no such table/i.test(text) && /supplier_contract_signatures/.test(text));
}

let readyCache: boolean | null = null;

/** migration 047 표가 있는지(한 번 확인하고 기억 — 없으면 운영 배포 뒤 새 서버에서 다시 확인) */
export async function supplierContractsReady(): Promise<boolean> {
  if (readyCache !== null) return readyCache;
  try {
    await getDb().select({ id: supplierContractSignatures.id }).from(supplierContractSignatures).limit(1);
    readyCache = true;
  } catch (error) {
    if (!isMissingContractTable(error)) throw error;
    readyCache = false;
    console.warn("[supply-contract] migration 047 표가 아직 없어 계약서 서명을 받지 않아요(운영 배포 뒤 자동으로 받음)");
  }
  return readyCache;
}

/** 테스트용 */
export function resetSupplyContractForTest() {
  readyCache = null;
}

// ── 관리자 서명 요청(키-값 저장소) ─────────────────────────────────────────

type SignRequest = { requestedAt: string; requestedBy: string | null };

async function readRequest(supplierId: string): Promise<SignRequest | null> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, `${REQUEST_PREFIX}${supplierId}`)).limit(1))[0];
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<SignRequest> | null;
    if (!parsed || typeof parsed.requestedAt !== "string" || !Number.isFinite(Date.parse(parsed.requestedAt))) return null;
    return { requestedAt: parsed.requestedAt, requestedBy: typeof parsed.requestedBy === "string" ? parsed.requestedBy : null };
  } catch {
    return null;
  }
}

async function writeRequest(supplierId: string, request: SignRequest) {
  const text = JSON.stringify(request);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: `${REQUEST_PREFIX}${supplierId}`, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

// ── 지금 계약서(조건 · 당사자 · 확인값) ───────────────────────────────────

export function supplyContractHash(text: string) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

type CurrentContract = {
  version: string;
  terms: SupplyContractTerms;
  rows: ContractTermRow[];
  parties: SupplyContractParties;
  contentHash: string;
  supplierName: string;
  required: boolean;
  submittedAt: string | null;
};

async function settlementOf(supplierId: string, context?: SupplierContext): Promise<SupplierSettlementSettings> {
  if (context) return supplierSettlementSettings(context);
  return effectiveSettlementFor(supplierId);
}

async function currentContract(supplierId: string, options: { context?: SupplierContext; settlement?: SupplierSettlementSettings } = {}): Promise<CurrentContract> {
  const [basics, settlement, hometax] = await Promise.all([
    supplierContractBasics(supplierId),
    options.settlement ? Promise.resolve(options.settlement) : settlementOf(supplierId, options.context),
    getHometaxSettings()
  ]);
  const terms = supplyContractTermsOf(settlement, hometax.commissionVatIncluded);
  const rows = supplyContractTermRows(terms);
  const company = hometax.supplier;
  // 회사 상호는 늘 "(주) 두고홀딩스 (두고푸드)" — 대표자·사업자등록번호·주소만 세금계산서 메뉴 공급자 정보에서 가져옵니다.
  const parties = cleanContractParties({
    company: { name: SUPPLY_CONTRACT_COMPANY, representative: company.ceoName, businessNumber: company.businessNumber, address: company.address },
    supplier: { name: basics.name, representative: basics.representative, businessNumber: basics.businessNumber, address: basics.address }
  });
  const version = SUPPLY_CONTRACT_VERSION;
  const text = supplyContractCanonicalText({ version, rows, parties });
  if (!text) fail("계약서를 만들 수 없어요.", 500);
  return { version, terms, rows, parties, contentHash: supplyContractHash(text), supplierName: basics.name, required: basics.required, submittedAt: basics.submittedAt };
}

// ── 서명 기록 읽기 ────────────────────────────────────────────────────────

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function termsFromJson(value: string): SupplyContractTerms | null {
  const parsed = parseJson(value);
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  return supplyContractTermsOf(record, record.commissionVatIncluded);
}

function signatureView(row: SupplierContractSignatureRow, admin: boolean): SupplyContractSignatureView {
  const rows = cleanContractRows(parseJson(row.rowsJson));
  const parties = cleanContractParties(parseJson(row.partiesJson));
  const view: SupplyContractSignatureView = {
    id: row.id,
    version: row.version,
    contentHash: row.contentHash,
    signerName: row.signerName,
    signerTitle: row.signerTitle ?? null,
    signatureType: (row.signatureType === "typed" ? "typed" : "draw") as SupplyContractSignatureType,
    signatureImage: row.signatureImage ?? null,
    signatureText: row.signatureText ?? null,
    agreePhrase: row.agreePhrase,
    signedAt: row.signedAt,
    accountUsername: row.accountUsername ?? null,
    terms: termsFromJson(row.termsJson),
    rows,
    parties
  };
  if (admin) {
    const text = supplyContractCanonicalText({ version: row.version, rows, parties });
    view.verified = Boolean(text) && supplyContractHash(text as string) === row.contentHash;
    view.ip = row.ip ?? null;
    view.userAgent = row.userAgent ?? null;
  }
  return view;
}

async function latestSignature(supplierId: string) {
  return (await getDb().select().from(supplierContractSignatures)
    .where(eq(supplierContractSignatures.supplierId, supplierId))
    .orderBy(desc(supplierContractSignatures.signedAt))
    .limit(1))[0] ?? null;
}

/** 공급사가 막 없이 쓰려면 서명해야 하는지 판단에 쓰는 가벼운 서명 정보 */
async function latestSignatureBrief(supplierId: string) {
  return (await getDb().select({
    version: supplierContractSignatures.version,
    termsJson: supplierContractSignatures.termsJson,
    signedAt: supplierContractSignatures.signedAt
  }).from(supplierContractSignatures)
    .where(eq(supplierContractSignatures.supplierId, supplierId))
    .orderBy(desc(supplierContractSignatures.signedAt))
    .limit(1))[0] ?? null;
}

// ── 상태 · 서명해야 하는지 ─────────────────────────────────────────────────

type SignatureBrief = { version: string; termsJson: string; signedAt: string };

function statusOf(latest: SignatureBrief | null, current: { version: string; terms: SupplyContractTerms }): SupplyContractStatus {
  if (!latest) return "unsigned";
  if (latest.version !== current.version) return "outdated";
  if (!sameSupplyContractTerms(termsFromJson(latest.termsJson), current.terms)) return "terms_changed";
  return "signed";
}

function mustSignOf(input: {
  ready: boolean;
  status: SupplyContractStatus;
  latest: SignatureBrief | null;
  request: SignRequest | null;
  required: boolean;
  submittedAt: string | null;
}) {
  if (!input.ready || input.status === "signed") return false;
  const requested = Boolean(input.request && (!input.latest || input.request.requestedAt > input.latest.signedAt));
  // 축하 메일로 아이디를 만든 공급사 중 입점 정보를 2026-12-29 이후에 처음 냈거나 아직 안 낸 곳: 처음 서명할 때까지
  const newcomer = input.required && !input.latest && (!input.submittedAt || input.submittedAt >= SUPPLY_CONTRACT_REQUIRED_SINCE);
  return requested || newcomer;
}

// ── 공급사 센터 ────────────────────────────────────────────────────────────

/** GET /api/supplier/me 의 contract — 첫 화면 막기 판단(가벼운 읽기만, settlement는 /me가 이미 읽은 값) */
export async function supplierContractSummary(context: SupplierContext, settlement?: SupplierSettlementSettings): Promise<SupplyContractSummary> {
  const supplierId = context.supplier.id;
  if (!(await supplierContractsReady())) {
    return { ready: false, status: "unsigned", mustSign: false, version: SUPPLY_CONTRACT_VERSION, signedAt: null, requestedAt: null };
  }
  const [latest, request, basics, terms] = await Promise.all([
    latestSignatureBrief(supplierId),
    readRequest(supplierId),
    supplierContractBasics(supplierId),
    Promise.all([settlement ? Promise.resolve(settlement) : supplierSettlementSettings(context), getHometaxSettings()])
      .then(([value, hometax]) => supplyContractTermsOf(value, hometax.commissionVatIncluded))
  ]);
  const status = statusOf(latest, { version: SUPPLY_CONTRACT_VERSION, terms });
  return {
    ready: true,
    status,
    mustSign: mustSignOf({ ready: true, status, latest, request, required: basics.required, submittedAt: basics.submittedAt }),
    version: SUPPLY_CONTRACT_VERSION,
    signedAt: latest?.signedAt ?? null,
    requestedAt: request?.requestedAt ?? null
  };
}

/** GET /api/supplier/contract — 서명 창·내 정보 '공급 계약서' */
export async function getSupplierContract(context: SupplierContext): Promise<SupplyContractView> {
  const supplierId = context.supplier.id;
  const ready = await supplierContractsReady();
  const [current, latest, request] = await Promise.all([
    currentContract(supplierId, { context }),
    ready ? latestSignature(supplierId) : Promise.resolve(null),
    ready ? readRequest(supplierId) : Promise.resolve(null)
  ]);
  const status = statusOf(latest, current);
  return {
    ready,
    version: current.version,
    title: SUPPLY_CONTRACT_TITLE,
    terms: current.terms,
    rows: current.rows,
    parties: current.parties,
    contentHash: current.contentHash,
    status,
    mustSign: mustSignOf({ ready, status, latest, request, required: current.required, submittedAt: current.submittedAt }),
    requestedAt: request?.requestedAt ?? null,
    signature: latest ? signatureView(latest, false) : null
  };
}

// ── 그린 서명 PNG 확인 ────────────────────────────────────────────────────

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SIGN_MIN_WIDTH = 60;
const SIGN_MIN_HEIGHT = 30;
const SIGN_MAX_WIDTH = 3000;
const SIGN_MAX_HEIGHT = 1500;
const SIGN_MAX_PIXELS = 3_000_000;
/** 잉크(보이는 점)가 이만큼은 있어야 '그린 서명' */
const SIGN_MIN_INK = 40;

/** PNG 줄마다 앞 필터 바이트를 풀어 원래 픽셀로(PNG 명세 필터 0~4) */
function unfilterPng(data: Buffer, width: number, height: number, bpp: number): Buffer | null {
  const stride = width * bpp;
  if (data.length < (stride + 1) * height) return null;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = data[y * (stride + 1)];
    const inAt = y * (stride + 1) + 1;
    const outAt = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const raw = data[inAt + x];
      const left = x >= bpp ? out[outAt + x - bpp] : 0;
      const up = y > 0 ? out[outAt - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[outAt - stride + x - bpp] : 0;
      let value: number;
      if (filter === 0) value = raw;
      else if (filter === 1) value = raw + left;
      else if (filter === 2) value = raw + up;
      else if (filter === 3) value = raw + ((left + up) >> 1);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      } else return null;
      out[outAt + x] = value & 0xff;
    }
  }
  return out;
}

/**
 * 직접 그린 서명 PNG를 풀어 봄: 크기(가로 60~3000 · 세로 30~1500)와 잉크(보이면서 어두운 점)가 40개 넘는지.
 * 문제가 있으면 화면에 보일 문구, 맞으면 null.
 */
export function drawnSignatureProblem(dataUrl: string): string | null {
  const again = "서명을 다시 그려 주세요.";
  let bytes: Buffer;
  try {
    bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  } catch {
    return again;
  }
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return again;
  let at = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = 0;
  const idat: Buffer[] = [];
  while (at + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    const start = at + 8;
    const end = start + length;
    if (end + 4 > bytes.length) return again;
    if (type === "IHDR") {
      if (length < 13) return again;
      width = bytes.readUInt32BE(start);
      height = bytes.readUInt32BE(start + 4);
      bitDepth = bytes[start + 8];
      colorType = bytes[start + 9];
      interlace = bytes[start + 12];
    } else if (type === "IDAT") {
      idat.push(bytes.subarray(start, end));
    } else if (type === "IEND") {
      break;
    }
    at = end + 4;
  }
  if (width < SIGN_MIN_WIDTH || height < SIGN_MIN_HEIGHT) return again;
  if (width > SIGN_MAX_WIDTH || height > SIGN_MAX_HEIGHT || width * height > SIGN_MAX_PIXELS) return "서명 그림이 너무 커요. 지우고 다시 그려 주세요.";
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (bitDepth !== 8 || bpp === 0 || interlace !== 0 || idat.length === 0) return again;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (width * bpp + 1) * height + 1024 });
  } catch {
    return again;
  }
  const pixels = unfilterPng(raw, width, height, bpp);
  if (!pixels) return again;
  // 잉크 = 보이고(불투명도 32 이상) 어두운 점(밝기 160 아래) — 흰 바탕만 칠한 그림은 빈 그림으로 봅니다.
  const dark = (r: number, g: number, b: number) => r * 299 + g * 587 + b * 114 < 160_000;
  let ink = 0;
  for (let index = 0; index < pixels.length && ink < SIGN_MIN_INK; index += bpp) {
    if (colorType === 6) {
      if (pixels[index + 3] >= 32 && dark(pixels[index], pixels[index + 1], pixels[index + 2])) ink += 1;
    } else if (colorType === 4) {
      if (pixels[index + 1] >= 32 && pixels[index] < 160) ink += 1;
    } else if (colorType === 2) {
      if (dark(pixels[index], pixels[index + 1], pixels[index + 2])) ink += 1;
    } else if (pixels[index] < 160) ink += 1;
  }
  return ink >= SIGN_MIN_INK ? null : "서명이 비어 있어요. 서명 칸에 직접 그려 주세요.";
}

// ── 서명하기 ──────────────────────────────────────────────────────────────

export type SupplyContractSignMeta = { ip: string | null; userAgent: string | null };

/** POST /api/supplier/contract/sign — 맞으면 서명을 쌓고 새 계약서 보기를 돌려줍니다 */
export async function signSupplierContract(context: SupplierContext, input: Partial<SupplyContractSignInput>, meta: SupplyContractSignMeta) {
  const supplierId = context.supplier.id;
  if (!(await supplierContractsReady())) fail("계약서 서명은 운영 배포를 마친 뒤에 할 수 있어요.", 503);
  const problem = supplyContractSignProblem(input);
  if (problem) fail(problem);
  if (input.version !== SUPPLY_CONTRACT_VERSION) fail("계약서가 새 버전으로 바뀌었어요. 계약서를 다시 확인한 뒤 서명해 주세요.", 409);
  const signatureType: SupplyContractSignatureType = input.signatureType === "typed" ? "typed" : "draw";
  if (signatureType === "draw") {
    const drawn = drawnSignatureProblem(String(input.signatureImage));
    if (drawn) fail(drawn);
  }
  const current = await currentContract(supplierId, { context });
  if (typeof input.contentHash !== "string" || input.contentHash !== current.contentHash) {
    fail("계약 조건이 바뀌었어요. 계약서를 다시 확인한 뒤 서명해 주세요.", 409);
  }
  const signerName = cleanSignerName(input.signerName);
  const signerTitle = cleanSignerName(input.signerTitle ?? "") || null;
  const now = new Date().toISOString();
  const row: typeof supplierContractSignatures.$inferInsert = {
    id: randomUUID(),
    supplierId,
    supplierName: current.supplierName,
    accountId: context.account.id,
    accountUsername: context.account.username,
    version: current.version,
    contentHash: current.contentHash,
    termsJson: JSON.stringify(current.terms),
    rowsJson: JSON.stringify(current.rows),
    partiesJson: JSON.stringify(current.parties),
    signerName,
    signerTitle,
    signatureType,
    signatureImage: signatureType === "draw" ? String(input.signatureImage) : null,
    signatureText: signatureType === "typed" ? signerName : null,
    agreePhrase: normalizeAgreePhrase(input.agreePhrase),
    ip: meta.ip ? meta.ip.slice(0, 64) : null,
    userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
    signedAt: now,
    createdAt: now
  };
  await getDb().insert(supplierContractSignatures).values(row);
  console.info(`[supply-contract] signed supplier ${supplierId.slice(0, 8)} ${current.version} ${signatureType}`);
  return { contract: await getSupplierContract(context) };
}

// ── 관리자 ─────────────────────────────────────────────────────────────────

/** GET /api/catalog/admin/suppliers/:id/contract — 관리자 입점 정보 창 '공급 계약서' */
/**
 * 가입 화면 계약서 미리 보기(2026-12-29 '공급사 계약서 전달' — 가입하기 전에 계약서 전체를 읽어 볼 수 있게).
 * 서명·서명 기록은 주지 않습니다. 공급사 칸은 지금 아는 정보(입점 신청·공급사 관리)로 채우고, 가입하면 적은 정보로 바뀝니다.
 */
export async function supplierContractPreview(supplierId: string): Promise<SupplyContractPreviewView> {
  const current = await currentContract(supplierId);
  const doc = supplyContractDoc(current.version);
  return { version: current.version, title: doc?.title ?? SUPPLY_CONTRACT_TITLE, terms: current.terms, rows: current.rows, parties: current.parties };
}

export async function getSupplierContractAdmin(supplierId: string): Promise<SupplyContractAdminView> {
  const ready = await supplierContractsReady();
  const [current, rows, request] = await Promise.all([
    currentContract(supplierId),
    ready
      ? getDb().select().from(supplierContractSignatures)
        .where(eq(supplierContractSignatures.supplierId, supplierId))
        .orderBy(desc(supplierContractSignatures.signedAt))
        .limit(ADMIN_SIGNATURE_LIMIT)
      : Promise.resolve([] as SupplierContractSignatureRow[]),
    ready ? readRequest(supplierId) : Promise.resolve(null)
  ]);
  const latest = rows[0] ?? null;
  const status = statusOf(latest, current);
  return {
    supplierId,
    supplierName: current.supplierName,
    ready,
    status,
    mustSign: mustSignOf({ ready, status, latest, request, required: current.required, submittedAt: current.submittedAt }),
    requestedAt: request?.requestedAt ?? null,
    requestedBy: request?.requestedBy ?? null,
    current: { version: current.version, contentHash: current.contentHash, terms: current.terms, rows: current.rows, parties: current.parties },
    signatures: rows.map((row) => signatureView(row, true))
  };
}

/** POST /api/catalog/admin/suppliers/:id/contract/request — 다음 로그인 때 서명 창을 띄움(지금 조건으로 서명했으면 409) */
export async function requestSupplierContractSignature(supplierId: string, requestedBy: string | null) {
  if (!(await supplierContractsReady())) fail("계약서 서명은 운영 배포를 마친 뒤에 요청할 수 있어요.", 503);
  const view = await getSupplierContractAdmin(supplierId);
  if (view.status === "signed") fail("이미 지금 조건으로 서명한 공급사예요.", 409);
  await writeRequest(supplierId, { requestedAt: new Date().toISOString(), requestedBy: requestedBy ? requestedBy.slice(0, 120) : null });
  console.info(`[supply-contract] request supplier ${supplierId.slice(0, 8)} ${view.status}`);
  return getSupplierContractAdmin(supplierId);
}

/**
 * 관리자 공급사 목록 배지: 서명한 적이 있는 공급사의 지금 상태(서명 완료 · 새 계약서 서명 필요 · 거래 조건이 바뀜)와 마지막 서명 때.
 * 지금 조건 = 공급사 목록이 이미 읽은 정산 방식(settlements) + 판매 수수료 부가세. 표(047)가 없으면 빈 Map.
 */
export async function supplierContractStates(
  supplierIds: string[],
  settlements: Map<string, { type?: unknown; commissionRate?: unknown; cycle?: unknown; weekStart?: unknown }>
) {
  const result = new Map<string, { status: SupplyContractStatus; signedAt: string }>();
  if (supplierIds.length === 0 || !(await supplierContractsReady())) return result;
  const [rows, hometax] = await Promise.all([
    getDb().select({
      supplierId: supplierContractSignatures.supplierId,
      version: supplierContractSignatures.version,
      termsJson: supplierContractSignatures.termsJson,
      signedAt: supplierContractSignatures.signedAt
    }).from(supplierContractSignatures),
    getHometaxSettings()
  ]);
  const wanted = new Set(supplierIds);
  const latest = new Map<string, SignatureBrief>();
  for (const row of rows) {
    if (!wanted.has(row.supplierId)) continue;
    const before = latest.get(row.supplierId);
    if (!before || row.signedAt > before.signedAt) latest.set(row.supplierId, row);
  }
  for (const [supplierId, brief] of latest) {
    const terms = supplyContractTermsOf(settlements.get(supplierId) ?? null, hometax.commissionVatIncluded);
    result.set(supplierId, { status: statusOf(brief, { version: SUPPLY_CONTRACT_VERSION, terms }), signedAt: brief.signedAt });
  }
  return result;
}
