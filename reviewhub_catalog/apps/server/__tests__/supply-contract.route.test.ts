// 두고푸드 물품 공급 계약서 전자서명(2026-12-29 관리자 요청 "입점 완료 뒤 공급사 첫 로그인 창에서 계약서를 보고 마우스·손가락 또는 이름으로
// 서명하고 '이 공급사 계약서에 동의하였습니다'를 타이핑하면 최종 입점"): 공급사 API(계약서 보기·서명·/me 상태) · 관리자 API(서명 기록·서명 요청·
// 공급사 목록 배지) · 서명해야 하는 공급사(mustSign) · 표(047)가 없을 때를 로컬 테스트 DB로만 봅니다.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  SUPPLY_CONTRACT_AGREE_PHRASE,
  SUPPLY_CONTRACT_COMPANY,
  SUPPLY_CONTRACT_REQUIRED_SINCE,
  SUPPLY_CONTRACT_VERSION,
  SUPPLY_SIGNATURE_MAX_CHARS,
  type SupplyContractAdminView,
  type SupplyContractSummary,
  type SupplyContractView
} from "@repo/shared/supply-contract";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "supply-contract-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { resetSupplyContractForTest } = await import("../services/supply-contract");

const A = "봄날농원(계약 테스트)";
const B = "이웃농장(계약 테스트)";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  resetSupplyContractForTest();
  await executeSql("DELETE FROM supplier_contract_signatures");
  await executeSql("DELETE FROM supplier_accounts");
  // 정산 방식(supplier_settlement_settings) · 입점 기록(supplier_onboarding:) · 서명 요청(supplier_contract_request:)
  await executeSql("DELETE FROM baljuora_sync_store WHERE key LIKE 'supplier_%'");
  await executeSql("DELETE FROM suppliers WHERE id IN ('sup-a', 'sup-b')");
  await executeSql(
    "INSERT INTO suppliers (id, name, businessNumber, representative, address, isActive) VALUES ('sup-a', ?, ?, '김봄날', '충북 테스트시 사과로 1', 1), ('sup-b', ?, ?, '이이웃', '전남 테스트군 감귤길 2', 1)",
    [A, validBusinessNumber("220811234"), B, validBusinessNumber("314159265")]
  );
});

/** 검증 숫자까지 맞는 사업자등록번호(시험용 — 실제 업체 번호 아님) */
function validBusinessNumber(nine: string) {
  const weights = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let index = 0; index < 9; index += 1) sum += Number(nine[index]) * weights[index];
  sum += Math.floor((Number(nine[8]) * 5) / 10);
  const digits = `${nine}${(10 - (sum % 10)) % 10}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

async function adminLogin() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function signIn(username: string) {
  const res = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ username, password: username })
  }));
  const session = res.headers.get("set-auth-token");
  expect(session).toBeTruthy();
  return session!;
}

/** 관리자가 공급사 계정을 만들고 그 아이디로 로그인(가입 링크로 만든 계정이 아니라 required 없음) */
async function supplierLogin(admin: string, supplierId: string, username: string) {
  const res = await fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${supplierId}/account`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password: username })
  });
  expect(res.status).toBe(201);
  return signIn(username);
}

async function putSettlement(admin: string, supplierId: string, body: unknown) {
  const res = await fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${supplierId}/settlement`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  expect(res.status).toBe(200);
}

type Envelope<T> = { ok: boolean; data: T; error?: { code?: string; message?: string } };

async function call<T>(session: string | null, path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  const init: RequestInit = body === undefined
    ? { method, headers }
    : { method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) };
  const res = session ? await fetchWithAuth(app, session, path, init) : await app.fetch(new Request(`http://localhost${path}`, init));
  return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as Envelope<T> };
}

const getContract = async (session: string) => (await call<SupplyContractView>(session, "/api/supplier/contract")).body.data;
const meContract = async (session: string) => (await call<{ contract: SupplyContractSummary | null }>(session, "/api/supplier/me")).body.data.contract;

function typedSign(view: Pick<SupplyContractView, "version" | "contentHash">, extra: Record<string, unknown> = {}) {
  return {
    version: view.version,
    contentHash: view.contentHash,
    signerName: "김봄날",
    signerTitle: "대표",
    signatureType: "typed",
    agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE,
    ...extra
  };
}

async function writeOnboarding(supplierId: string, record: Record<string, unknown>) {
  await executeSql(
    "INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt",
    [`supplier_onboarding:${supplierId}`, JSON.stringify(record), new Date().toISOString()]
  );
}

async function signatureCount() {
  const result = await executeSql("SELECT COUNT(*) AS n FROM supplier_contract_signatures");
  return Number((result.rows[0] as unknown as { n: number }).n);
}

// ── 시험용 서명 그림(PNG) ─────────────────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** PNG 필터(명세 0~4)로 한 줄을 바꿈 — 브라우저 캔버스처럼 줄마다 다른 필터를 써도 서버가 풀어 보는지 */
function filterRow(filter: number, row: Buffer, previous: Buffer | null, bpp: number) {
  const out = Buffer.alloc(row.length + 1);
  out[0] = filter;
  for (let x = 0; x < row.length; x += 1) {
    const left = x >= bpp ? row[x - bpp] : 0;
    const up = previous ? previous[x] : 0;
    const upLeft = previous && x >= bpp ? previous[x - bpp] : 0;
    let predictor = 0;
    if (filter === 1) predictor = left;
    else if (filter === 2) predictor = up;
    else if (filter === 3) predictor = (left + up) >> 1;
    else if (filter === 4) {
      const p = left + up - upLeft;
      const pa = Math.abs(p - left);
      const pb = Math.abs(p - up);
      const pc = Math.abs(p - upLeft);
      predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
    }
    out[x + 1] = (row[x] - predictor) & 0xff;
  }
  return out;
}

/**
 * 투명 바탕 RGBA 그림. paint(x, y) = 그 점의 [r, g, b, a] 또는 null(투명).
 * filters: 줄마다 쓸 필터(없으면 0), 바탕 bg를 주면 투명 대신 그 색으로 칠함.
 */
function signaturePng(width: number, height: number, paint: (x: number, y: number) => number[] | null, filters?: (y: number) => number, bg?: number[]) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows: Buffer[] = [];
  let previous: Buffer | null = null;
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(width * 4);
    for (let x = 0; x < width; x += 1) {
      const color = paint(x, y) ?? bg ?? null;
      if (color) row.set(color, x * 4);
    }
    rows.push(filterRow(filters ? filters(y) : 0, row, previous, 4));
    previous = row;
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const INK = [17, 24, 39, 255];
/** 가운데 가로줄 세 줄(점 약 540개) */
const strokePng = () => signaturePng(220, 90, (x, y) => (y >= 44 && y <= 46 && x >= 20 && x < 200 ? INK : null));

describe("공급 계약서(2026-12-29) — 공급사 화면", () => {
  it("지금 정산 방식으로 채운 계약서 · 확인값 · 서명 전 상태를 돌려줍니다(캐시 안 함)", async () => {
    const admin = await adminLogin();
    await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 12, cycle: "weekly", weekStart: "tue" });
    const session = await supplierLogin(admin, "sup-a", "contracta");

    const res = await call<SupplyContractView>(session, "/api/supplier/contract");
    expect(res.status).toBe(200);
    expect(res.cache).toContain("no-store");
    const view = res.body.data;
    expect(view).toMatchObject({ ready: true, version: SUPPLY_CONTRACT_VERSION, status: "unsigned", mustSign: false, signature: null, requestedAt: null });
    expect(view.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(view.terms).toMatchObject({ type: "commission", commissionRate: 12, cycle: "weekly", weekStart: "tue" });
    expect(view.parties.company.name).toBe(SUPPLY_CONTRACT_COMPANY);
    expect(view.parties.supplier).toMatchObject({ name: A, representative: "김봄날", address: "충북 테스트시 사과로 1" });
    expect(view.parties.supplier.businessNumber).toMatch(/^\d{3}-\d{2}-\d{5}$/);
    expect(JSON.stringify(view.rows)).toContain("12");

    // 같은 조건이면 확인값도 같음 · 조건이 바뀌면 달라짐
    expect((await getContract(session)).contentHash).toBe(view.contentHash);
    await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "monthly" });
    const wholesale = await getContract(session);
    expect(wholesale.terms.type).toBe("wholesale");
    expect(wholesale.contentHash).not.toBe(view.contentHash);

    // /me 에도 가벼운 상태
    expect(await meContract(session)).toMatchObject({ ready: true, status: "unsigned", mustSign: false, version: SUPPLY_CONTRACT_VERSION, signedAt: null });
  });

  it("이름 입력 서명: 저장 · 서명 완료 · 관리자는 확인값 검사와 접속 정보를 봄 · 다른 공급사는 그대로", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-a", "contracta");
    const other = await supplierLogin(admin, "sup-b", "contractb");
    const view = await getContract(session);

    const signed = await call<{ contract: SupplyContractView }>(
      session,
      "/api/supplier/contract/sign",
      "POST",
      typedSign(view, { agreePhrase: "이 공급사 계약서에   동의하였습니다." }),
      { "x-forwarded-for": "test-forwarded, proxy-hop", "user-agent": "contract-test-agent" }
    );
    expect(signed.status).toBe(200);
    const after = signed.body.data.contract;
    expect(after).toMatchObject({ status: "signed", mustSign: false });
    expect(after.signature).toMatchObject({
      version: SUPPLY_CONTRACT_VERSION,
      contentHash: view.contentHash,
      signerName: "김봄날",
      signerTitle: "대표",
      signatureType: "typed",
      signatureText: "김봄날",
      signatureImage: null,
      agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE,
      accountUsername: "contracta"
    });
    // 공급사 화면에는 접속 주소·브라우저·검사 결과를 보내지 않음
    expect(after.signature).not.toHaveProperty("ip");
    expect(after.signature).not.toHaveProperty("userAgent");
    expect(after.signature).not.toHaveProperty("verified");
    expect(await signatureCount()).toBe(1);

    expect(await meContract(session)).toMatchObject({ ready: true, status: "signed", mustSign: false });
    expect((await meContract(session))?.signedAt).toBe(after.signature?.signedAt);
    expect((await getContract(other)).status).toBe("unsigned");

    const adminView = await call<SupplyContractAdminView>(admin, "/api/catalog/admin/suppliers/sup-a/contract");
    expect(adminView.status).toBe(200);
    expect(adminView.cache).toContain("no-store");
    expect(adminView.body.data).toMatchObject({ supplierId: "sup-a", supplierName: A, ready: true, status: "signed", mustSign: false });
    expect(adminView.body.data.current.contentHash).toBe(view.contentHash);
    expect(adminView.body.data.signatures).toHaveLength(1);
    expect(adminView.body.data.signatures[0]).toMatchObject({ verified: true, ip: "test-forwarded", userAgent: "contract-test-agent" });

    // 공급사 목록 배지: 서명한 공급사만
    const list = await call<{ contracts: Record<string, { status: string; signedAt: string }> }>(admin, "/api/catalog/admin/suppliers");
    expect(list.status).toBe(200);
    expect(list.body.data.contracts["sup-a"]).toMatchObject({ status: "signed", signedAt: after.signature?.signedAt });
    expect(list.body.data.contracts["sup-b"]).toBeUndefined();

    // 지금 조건으로 이미 서명했으면 서명 요청은 409
    const request = await call(admin, "/api/catalog/admin/suppliers/sup-a/contract/request", "POST");
    expect(request.status).toBe(409);
    expect(request.body.error?.message).toContain("이미 지금 조건으로 서명한 공급사");

    // 저장된 계약서 글이 바뀌면 관리자 검사에서 '확인값 다름'
    await executeSql("UPDATE supplier_contract_signatures SET rowsJson = '[]'");
    const tampered = await call<SupplyContractAdminView>(admin, "/api/catalog/admin/suppliers/sup-a/contract");
    expect(tampered.body.data.signatures[0].verified).toBe(false);
  });

  it("직접 그린 서명(PNG): 줄마다 다른 필터도 풀어 보고 저장 · 빈 그림 · 흰 바탕만 · 작은 그림 · 너무 큰 그림은 400", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-a", "contracta");
    const view = await getContract(session);
    const draw = (image: string) => call<{ contract: SupplyContractView }>(session, "/api/supplier/contract/sign", "POST", typedSign(view, { signatureType: "draw", signatureImage: image }));

    const blank = await draw(signaturePng(220, 90, () => null));
    expect(blank.status).toBe(400);
    expect(blank.body.error?.message).toContain("서명이 비어 있어요");

    const whiteOnly = await draw(signaturePng(220, 90, () => null, undefined, [255, 255, 255, 255]));
    expect(whiteOnly.status).toBe(400);
    expect(whiteOnly.body.error?.message).toContain("서명이 비어 있어요");

    // 잉크 점 30개뿐(40개 미만)
    const tooLittle = await draw(signaturePng(220, 90, (x, y) => (y === 40 && x >= 20 && x < 50 ? INK : null)));
    expect(tooLittle.status).toBe(400);

    const tiny = await draw(signaturePng(40, 20, (x, y) => (y === 10 ? INK : null)));
    expect(tiny.status).toBe(400);
    expect(tiny.body.error?.message).toBe("서명을 다시 그려 주세요.");

    const notPng = await draw("data:image/png;base64,AAAA");
    expect(notPng.status).toBe(400);

    // 글자 수 한도를 넘는 그림(서버 입력 칸은 받지만 서명 검사에서 막음)
    const huge = await draw(`data:image/png;base64,iVBORw0KGgo${"A".repeat(SUPPLY_SIGNATURE_MAX_CHARS)}`);
    expect(huge.status).toBe(400);
    expect(huge.body.error?.message).toContain("너무 커요");
    expect(await signatureCount()).toBe(0);

    // 두 줄에 같은 잉크 25점씩(모두 50점) — 윗줄 Sub(1) · 아랫줄 Up(2) 필터: 필터를 풀지 않고 세면 26점뿐이라 막힘
    const filtered = signaturePng(
      220,
      90,
      (x, y) => ((y === 30 || y === 31) && x >= 40 && x < 65 ? INK : null),
      (y) => (y === 30 ? 1 : y === 31 ? 2 : y % 5)
    );
    const ok = await draw(filtered);
    expect(ok.status).toBe(200);
    expect(ok.body.data.contract.status).toBe("signed");
    expect(ok.body.data.contract.signature).toMatchObject({ signatureType: "draw", signatureText: null, signerName: "김봄날" });
    expect(ok.body.data.contract.signature?.signatureImage).toBe(filtered);

    // 보통 그림도
    const again = await draw(strokePng());
    expect(again.status).toBe(200);
    expect(await signatureCount()).toBe(2);
  });

  it("동의 문구·이름·입력 모양이 틀리면 400, 버전이나 조건이 바뀐 계약서로 서명하면 409 — 저장하지 않음", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-a", "contracta");
    const view = await getContract(session);
    const sign = (body: unknown) => call<{ contract: SupplyContractView }>(session, "/api/supplier/contract/sign", "POST", body);

    const phrase = await sign(typedSign(view, { agreePhrase: "동의합니다" }));
    expect(phrase.status).toBe(400);
    expect(phrase.body.error?.message).toContain(SUPPLY_CONTRACT_AGREE_PHRASE);

    const noName = await sign(typedSign(view, { signerName: "   " }));
    expect(noName.status).toBe(400);
    expect(noName.body.error?.message).toContain("이름");

    const tag = await sign(typedSign(view, { signerName: "<b>김봄날</b>" }));
    expect(tag.status).toBe(400);

    const shape = await sign(typedSign(view, { signatureType: "stamp" }));
    expect(shape.status).toBe(400);
    expect(shape.body.error?.code).toBe("INVALID_INPUT");

    const oldVersion = await sign(typedSign(view, { version: "2026-01-01" }));
    expect(oldVersion.status).toBe(409);
    expect(oldVersion.body.error?.message).toContain("새 버전");

    // 계약서를 연 뒤 관리자가 수수료율을 바꿈 → 예전 확인값으로는 서명 안 됨
    await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 15, cycle: "monthly" });
    const changed = await sign(typedSign(view));
    expect(changed.status).toBe(409);
    expect(changed.body.error?.message).toContain("계약 조건이 바뀌었어요");
    expect(await signatureCount()).toBe(0);

    // 새로 읽은 계약서로는 서명됨(띄어쓰기 없이 입력해도 같은 문구)
    const fresh = await getContract(session);
    const ok = await sign(typedSign(fresh, { agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE.replace(/\s/g, "") }));
    expect(ok.status).toBe(200);
    expect(ok.body.data.contract.signature?.agreePhrase).toBe(SUPPLY_CONTRACT_AGREE_PHRASE.replace(/\s/g, ""));
    expect(ok.body.data.contract.terms.commissionRate).toBe(15);
  });

  it("로그인하지 않으면 401 · 관리자 API는 공급사 계정으로 403 · 없는 공급사 404", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-a", "contracta");
    expect((await call(null, "/api/supplier/contract")).status).toBe(401);
    expect((await call(null, "/api/supplier/contract/sign", "POST", { version: SUPPLY_CONTRACT_VERSION })).status).toBe(401);
    expect((await call(null, "/api/catalog/admin/suppliers/sup-a/contract")).status).toBe(401);
    expect((await call(session, "/api/catalog/admin/suppliers/sup-a/contract")).status).toBe(403);
    expect((await call(session, "/api/catalog/admin/suppliers/sup-a/contract/request", "POST")).status).toBe(403);
    expect((await call(admin, "/api/catalog/admin/suppliers/no-such-supplier/contract")).status).toBe(404);
  });
});

describe("공급 계약서(2026-12-29) — 서명해야 하는 공급사(mustSign)", () => {
  it("가입 링크(공급사 계약서 전달 메일)로 만든 새 공급사: 입점 정보를 아직 안 냈거나 2026-12-29 이후 처음 냈으면 서명할 때까지 · 그 전에 낸 공급사는 아님", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-a", "contracta");

    await writeOnboarding("sup-a", { required: true, joinedAt: "2026-12-29T02:00:00.000Z" });
    expect(await meContract(session)).toMatchObject({ status: "unsigned", mustSign: true });
    expect((await getContract(session)).mustSign).toBe(true);

    await writeOnboarding("sup-a", { required: true, submittedAt: "2026-12-20T03:00:00.000Z" });
    expect((await meContract(session))?.mustSign).toBe(false);

    await writeOnboarding("sup-a", { required: true, submittedAt: SUPPLY_CONTRACT_REQUIRED_SINCE });
    expect((await meContract(session))?.mustSign).toBe(true);

    await writeOnboarding("sup-a", { required: true, submittedAt: "2026-12-29T03:00:00.000Z" });
    expect((await meContract(session))?.mustSign).toBe(true);
    const admin1 = await call<SupplyContractAdminView>(admin, "/api/catalog/admin/suppliers/sup-a/contract");
    expect(admin1.body.data).toMatchObject({ status: "unsigned", mustSign: true });

    // 관리자가 만든 계정(required 없음)은 서명하라고 막지 않음
    await writeOnboarding("sup-a", { submittedAt: "2026-12-29T03:00:00.000Z" });
    expect((await meContract(session))?.mustSign).toBe(false);

    await writeOnboarding("sup-a", { required: true, submittedAt: "2026-12-29T03:00:00.000Z" });
    const view = await getContract(session);
    const signed = await call<{ contract: SupplyContractView }>(session, "/api/supplier/contract/sign", "POST", typedSign(view));
    expect(signed.status).toBe(200);
    expect(signed.body.data.contract).toMatchObject({ status: "signed", mustSign: false });
    expect(await meContract(session)).toMatchObject({ status: "signed", mustSign: false });
  });

  it("서명 뒤 거래 조건이 바뀌면 '거래 조건이 바뀜' → 관리자 서명 요청 → 다음 로그인 때 서명 → 다시 서명 완료(기록 2개)", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-a", "contracta");
    const first = await getContract(session);
    expect((await call(session, "/api/supplier/contract/sign", "POST", typedSign(first))).status).toBe(200);

    await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "monthly" });
    expect(await meContract(session)).toMatchObject({ status: "terms_changed", mustSign: false });
    const listed = await call<{ contracts: Record<string, { status: string }> }>(admin, "/api/catalog/admin/suppliers");
    expect(listed.body.data.contracts["sup-a"].status).toBe("terms_changed");

    // 서명 요청은 공개 단가표 바뀜 표시를 올리지 않음
    const versionOf = async () => ((await (await app.fetch(new Request("http://localhost/api/catalog/version"))).json()) as { data?: { version?: unknown } }).data?.version;
    const before = await versionOf();
    const requested = await call<SupplyContractAdminView>(admin, "/api/catalog/admin/suppliers/sup-a/contract/request", "POST");
    expect(requested.status).toBe(200);
    expect(requested.body.data).toMatchObject({ status: "terms_changed", mustSign: true });
    expect(requested.body.data.requestedAt).toBeTruthy();
    expect(requested.body.data.requestedBy).toBeTruthy();
    expect(await versionOf()).toBe(before);

    expect(await meContract(session)).toMatchObject({ status: "terms_changed", mustSign: true });
    const second = await getContract(session);
    expect(second.terms.type).toBe("wholesale");
    expect(second.contentHash).not.toBe(first.contentHash);
    const signed = await call<{ contract: SupplyContractView }>(session, "/api/supplier/contract/sign", "POST", typedSign(second, { signatureType: "draw", signatureImage: strokePng() }));
    expect(signed.status).toBe(200);
    expect(signed.body.data.contract).toMatchObject({ status: "signed", mustSign: false });

    const history = await call<SupplyContractAdminView>(admin, "/api/catalog/admin/suppliers/sup-a/contract");
    expect(history.body.data.signatures).toHaveLength(2);
    expect(history.body.data.signatures.map((row) => row.signatureType)).toEqual(["draw", "typed"]);
    expect(history.body.data.signatures.every((row) => row.verified)).toBe(true);
    expect(history.body.data.signatures[1].terms?.type).toBe("commission");
    expect(history.body.data.mustSign).toBe(false);
  });

  it("서명한 적 없는 공급사에게 관리자가 서명 요청 → mustSign · 공급사 목록 배지는 서명 전이라 없음", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-b", "contractb");
    expect((await meContract(session))?.mustSign).toBe(false);
    const requested = await call<SupplyContractAdminView>(admin, "/api/catalog/admin/suppliers/sup-b/contract/request", "POST");
    expect(requested.status).toBe(200);
    expect(await meContract(session)).toMatchObject({ status: "unsigned", mustSign: true });
    const listed = await call<{ contracts: Record<string, unknown> }>(admin, "/api/catalog/admin/suppliers");
    expect(listed.body.data.contracts["sup-b"]).toBeUndefined();
  });
});

// 마지막에 둡니다: 표를 지웠다가 다시 만듭니다.
describe("공급 계약서(2026-12-29) — 표(047)가 아직 없는 DB(운영 배포 전 미리보기)", () => {
  it("계약서는 보여 주고 서명은 받지 않음(503) · /me·공급사 목록은 그대로", async () => {
    const admin = await adminLogin();
    const session = await supplierLogin(admin, "sup-a", "contracta");
    await writeOnboarding("sup-a", { required: true });
    await executeSql("DROP TABLE supplier_contract_signatures");
    resetSupplyContractForTest();
    try {
      const view = await getContract(session);
      expect(view).toMatchObject({ ready: false, status: "unsigned", mustSign: false, signature: null });
      expect(view.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(await meContract(session)).toMatchObject({ ready: false, mustSign: false });

      const signed = await call(session, "/api/supplier/contract/sign", "POST", typedSign(view));
      expect(signed.status).toBe(503);
      expect(signed.body.error?.code).toBe("SERVICE_UNAVAILABLE");

      const adminView = await call<SupplyContractAdminView>(admin, "/api/catalog/admin/suppliers/sup-a/contract");
      expect(adminView.status).toBe(200);
      expect(adminView.body.data).toMatchObject({ ready: false, signatures: [] });
      expect((await call(admin, "/api/catalog/admin/suppliers/sup-a/contract/request", "POST")).status).toBe(503);

      const list = await call<{ contracts: Record<string, unknown> }>(admin, "/api/catalog/admin/suppliers");
      expect(list.status).toBe(200);
      expect(list.body.data.contracts).toEqual({});
    } finally {
      const sql = readFileSync(join(import.meta.dirname, "../migrations/047_supplier_contracts.sql"), "utf-8")
        .split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
      for (const statement of sql.split(/;\s*(?:\n|$)/).map((part) => part.trim()).filter(Boolean)) await executeSql(statement);
      resetSupplyContractForTest();
    }
    // 다시 만든 뒤에는 서명됨
    const view = await getContract(session);
    expect(view.ready).toBe(true);
    expect((await call(session, "/api/supplier/contract/sign", "POST", typedSign(view))).status).toBe(200);
  });
});
