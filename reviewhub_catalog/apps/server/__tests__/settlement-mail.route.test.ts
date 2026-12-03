// 정산일 아침 8시 공급사 자동 메일(2026-11-30 관리자 요청 "정산날이 되면 아침 8시에 공급사 등록 메일로 '오늘 정산 이렇게 예정이다'
// 자동 메일, cs.doogo@gmail.com에서"). 실제 메일은 보내지 않습니다(가짜 보내기 함수 · 가짜 SMTP 서버).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceMailMessage } from "../services/partner-mail";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "settlement-mail-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { startFakeSmtp, decodeMailSubject } = await import("../_test/fake-smtp");
const mail = await import("../services/settlement-mail");
const history = await import("../services/settlement-mail-history");

const MAIL_ENV = ["RESEND_API_KEY", "MAIL_FROM", "MAIL_NOTIFY_TO", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "CRON_SECRET"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  savedEnv = Object.fromEntries(MAIL_ENV.map((key) => [key, process.env[key]]));
  for (const key of MAIL_ENV) delete process.env[key];
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM supplier_settlements");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'supplier_bank_accounts', 'settlement_mail_settings', 'settlement_mail_log', 'settlement_mail_lock', 'settlement_mail_history_imported', 'hometax_settings') OR key LIKE 'supplier_paid:%'");
  await executeSql("DELETE FROM settlement_mail_history");
  history.resetSettlementMailHistoryForTest();
  await executeSql("DELETE FROM suppliers WHERE id LIKE 'sm-%'");
  await executeSql(
    "INSERT INTO suppliers (id, name, email, isActive) VALUES ('sm-w', '주간농원(메일)', 'weekly@example.com; second@example.com, not-an-email', 1), ('sm-m', '월간상회(메일)', 'monthly@example.com', 1), ('sm-n', '주소없는농장(메일)', NULL, 1), ('sm-d', '매일농장(메일)', 'daily@example.com', 1)"
  );
});

afterEach(() => {
  vi.useRealTimers();
  for (const key of MAIL_ENV) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
}

const jsonInit = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function saleLine(id: string, values: { saleDate: string; supplierName: string; productName: string; quantity: number; unitPrice: number; unitCost?: number | null; purchaseShippingFee?: number }) {
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, supplierName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee) VALUES (?, ?, ?, 'delivered', NULL, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
    [id, `o-${id}`, values.saleDate, values.productName, values.supplierName, values.quantity, values.quantity, values.unitPrice, values.unitCost ?? null, values.unitPrice * values.quantity, values.purchaseShippingFee ?? 0]
  );
}

async function setup(admin: string) {
  const settle = (id: string, body: unknown) => fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${id}/settlement`, jsonInit("PUT", body));
  expect((await settle("sm-w", { type: "commission", commissionRate: 10, cycle: "weekly" })).status).toBe(200);
  expect((await settle("sm-m", { type: "wholesale", cycle: "monthly" })).status).toBe(200);
  expect((await settle("sm-n", { type: "commission", commissionRate: 10, cycle: "weekly" })).status).toBe(200);
  expect((await settle("sm-d", { type: "commission", commissionRate: 10, cycle: "daily" })).status).toBe(200);
  // 주 정산(주간농원): 11.23 ~ 11.29 판매분 → 11월 30일(월) 지급 = 판매 24,000 + 배송비 3,000
  await saleLine("w1", { saleDate: "2026-11-24", supplierName: "주간농원(메일)", productName: "주간 사과 5kg", quantity: 2, unitPrice: 12000, purchaseShippingFee: 3000 });
  // 월 정산 · 일반 도매(월간상회): 11월 판매분 원가 5,000 × 3 → 12월 1~3일
  await saleLine("m1", { saleDate: "2026-11-15", supplierName: "월간상회(메일)", productName: "월간 고구마 5kg", quantity: 3, unitPrice: 6000, unitCost: 5000 });
  // 이메일 없는 주 정산 공급사
  await saleLine("n1", { saleDate: "2026-11-25", supplierName: "주소없는농장(메일)", productName: "주소 감자 3kg", quantity: 1, unitPrice: 10000 });
  // 매일 정산: 그날 판매분 → 그날 지급(아침 메일에서는 뺌)
  await saleLine("d1", { saleDate: "2026-11-30", supplierName: "매일농장(메일)", productName: "매일 배추 1통", quantity: 1, unitPrice: 5000 });
  const bank = await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/bank-account", jsonInit("PUT", { supplierId: "sm-w", bankName: "하나은행", accountNumber: "123-456789-01234", accountHolder: "주간농원" }));
  expect(bank.status).toBe(200);
}

function fakeSender(results: Array<"sent" | "failed"> = []) {
  const sent: ServiceMailMessage[] = [];
  const send = async (message: ServiceMailMessage) => {
    sent.push(message);
    return results.length > 0 ? results.shift()! : "sent" as const;
  };
  return { sent, send };
}

describe("정산일 아침 8시 공급사 자동 메일", () => {
  it("월요일: 주 정산 공급사에게 한 통(주소 여러 개·계좌 끝 4자리) · 이메일 없음·매일 정산은 빼고 · 같은 날 다시 돌아도 한 번만", async () => {
    const admin = await adminToken();
    await setup(admin);
    const fake = fakeSender();
    const first = await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send });
    expect(first).toMatchObject({ busy: false, targets: 2, sent: 1, failed: 0, noEmail: 1, leftover: 0 });
    expect(fake.sent).toHaveLength(1);
    const message = fake.sent[0];
    expect(message.to).toEqual(["weekly@example.com", "second@example.com"]);
    expect(message.replyTo).toBe("cs.doogo@gmail.com");
    expect(message.subject).toBe("[두고푸드] 11.23 ~ 11.29 판매분 정산서 · 27,000원 입금 예정 · 11월 30일(월)");
    // 메일 HTML의 빗금 칸 이름은 "(물품 대금만)"이 한 줄에 남도록 줄바꿈 없는 띄어쓰기(U+00A0)를 씀
    for (const text of [message.text, message.html.replace(/\u00a0/g, " ")]) {
      expect(text).toContain("주간농원(메일) 담당자님");
      expect(text).toContain("11월 23일(월) ~ 11월 29일(일)");
      // 2026-12-01: [판매수수료 적용] 물품 대금 + 배송비 · 빗금 칸 판매 수수료 10%(물품 대금만) — 이번 입금에서 빼지 않고 다음 달 정산서로
      expect(text).toContain("판매수수료 적용");
      expect(text).toContain("판매 수수료 10% (물품 대금만)");
      expect(text).toContain("2,400원");
      expect(text).toContain("판매 수수료(영업 대행) 정산서");
      expect(text).toContain("24,000원");
      expect(text).toContain("3,000원");
      expect(text).toContain("27,000원");
      expect(text).toContain("11월 30일(월) · 오늘");
      expect(text).toContain("하나은행 ···1234 (예금주 주간농원)");
      expect(text).toContain("https://doogofood.site/supplier/sales");
      // 공급사에게 보이는 글: 발주오라 없음 · 계좌번호 전체 없음
      expect(text).not.toContain("발주오라");
      expect(text).not.toContain("123-456789-01234");
    }
    expect(message.text).toContain("▨ 판매 수수료 10% (물품 대금만): 2,400원 — 이번 지급에서 빼지 않아요. 주마다 쌓인 판매 수수료를 합산해 다음 달 1~3일에 '판매 수수료(영업 대행) 정산서'로 따로 청구해요.");
    expect(message.text).toContain("판매수수료 적용: 물품 대금(판매 금액 100%)과 배송비를 먼저 보내 드려요. 빗금 칸의 판매 수수료 10%(물품 대금만, 배송비 제외)는 이번 입금에서 빼지 않고, 주마다 쌓인 판매 수수료를 합산해 다음 달 1~3일에 '10% 판매 수수료(영업 대행) 정산서'로 따로 보내 드려요.");
    expect(message.html).toContain("물품 대금 + 배송비");
    expect(message.html).toContain("border:1px dashed #c98f22");
    // 정산서 디자인(포트원 리포트처럼): 제목 · 기간 · 카드(입금 예정 금액 · 지난 정산 대비 · 정산 내역 · 상품별 판매 순위 · 주문 요약 · 거래명세서)
    expect(message.html).toContain("11.23 ~ 11.29 정산서");
    expect(message.html).toContain("2026년 11월 23일 ~ 2026년 11월 29일");
    for (const heading of ["입금 예정 금액", "정산 내역", "상품별 판매 순위", "주문 요약", "거래명세서"]) expect(message.html).toContain(heading);
    expect(message.html).toContain("주간 사과 5kg");
    expect(message.html).toContain("지난주 정산 없음");
    expect(message.text).toContain("1. 주간 사과 5kg — 24,000원 (100.0%) · 2개");
    expect(message.text).toContain("주문 1건 · 판매 2개 · 반품 0개");
    // 거래명세서 PDF·엑셀 첨부(관리자 '거래명세서'와 같은 문서, 계좌번호는 끝 4자리만)
    const files = ["두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.pdf", "두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.xlsx"];
    expect(message.attachments?.map((file) => file.filename)).toEqual(files);
    // 본문에는 '정산서 다운로드 받기'(PDF·엑셀 고르는 화면) + 정산서 카드의 PDF·엑셀 바로 받기 버튼
    for (const label of ["정산서 다운로드 받기", "PDF로 받기", "엑셀로 받기", "같은 파일을 메일 맨 아래 첨부 파일로도 붙여 드렸어요"]) expect(message.html).toContain(label);
    expect(message.html).toContain("https://doogofood.site/api/settlement-mail/download?t=");
    expect(message.text).toContain("정산서 다운로드 받기: https://doogofood.site/api/settlement-mail/download?t=");
    const [pdf, xlsx] = message.attachments!;
    expect(Buffer.from(pdf.content).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const ExcelJS = (await import("exceljs")).default;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(xlsx.content) as unknown as ArrayBuffer);
    const cells: string[] = [];
    book.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.text ?? "")))));
    const sheetText = cells.join("\n");
    expect(sheetText).toContain("주간 사과 5kg");
    expect(sheetText).toContain("하나은행 ···1234");
    expect(sheetText).not.toContain("123-456789-01234");
    expect(sheetText).not.toContain("발주오라");

    // 같은 날 다시(자동 실행이 두 번 와도) 보내지 않음
    const again = await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send });
    expect(again).toMatchObject({ targets: 2, sent: 0, failed: 0 });
    expect(fake.sent).toHaveLength(1);

    // 관리자 화면: 상태 · 보내는 주소 · 매일 정산은 따로 셈 · 최근 실행
    process.env.SMTP_USER = "cs.doogo@gmail.com";
    process.env.SMTP_PASS = "abcd efgh ijkl mnop";
    const status = await mail.getSettlementMailStatus("2026-11-30");
    expect(status).toMatchObject({ enabled: true, transport: "smtp", from: "cs.doogo@gmail.com", replyTo: "cs.doogo@gmail.com", hour: 8, dailySkipped: 1 });
    expect(status.targets.map((target) => [target.supplierName, target.status, target.amount, target.emails.length])).toEqual([
      ["주소없는농장(메일)", "no-email", 10000, 0],
      ["주간농원(메일)", "sent", 27000, 2]
    ]);
    expect(status.targets[1].sentTo).toEqual(["weekly@example.com", "second@example.com"]);
    expect(status.runs[0]).toMatchObject({ trigger: "cron", date: "2026-11-30", sent: 0 });
    expect(status.runs[1]).toMatchObject({ trigger: "cron", date: "2026-11-30", sent: 1, noEmail: 1 });

    // 다음 날(12월 1일): 월 정산 공급사(12월 1~3일) — 주 정산은 지급일이 지나 다시 보내지 않음
    const december = await mail.runSettlementMail({ trigger: "cron", today: "2026-12-01", sender: fake.send });
    expect(december).toMatchObject({ targets: 1, sent: 1 });
    const monthly = fake.sent[1];
    expect(monthly.to).toEqual(["monthly@example.com"]);
    expect(monthly.subject).toBe("[두고푸드] 11월 판매분 정산서 · 15,000원 입금 예정 · 12월 1~3일");
    expect(monthly.html).toContain("11월 정산서");
    expect(monthly.html).toContain("지난달 정산 없음");
    expect(monthly.attachments?.map((file) => file.filename)).toEqual(["두고푸드_거래명세서_월간상회(메일)_2026-11.pdf", "두고푸드_거래명세서_월간상회(메일)_2026-11.xlsx"]);
    expect(monthly.text).toContain("일반 도매(매입) · 공급가 × 판매 수량 + 배송비");
    expect(monthly.text).toContain("공급 금액: 15,000원");
    expect(monthly.text).toContain("11월 1일 ~ 11월 30일");
    expect(monthly.text).toContain("12월 1~3일 사이");
    expect(monthly.text).toContain("입금 계좌가 아직 등록되지 않았어요");
    expect(monthly.text).not.toContain("판매 수수료");
    // 12월 2일에도 1~3일 안이지만 이미 보냄
    expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-12-02", sender: fake.send })).toMatchObject({ targets: 1, sent: 0 });
    expect(fake.sent).toHaveLength(2);
  });

  it("지급 완료한 건은 보내지 않고, 실패하면 3번까지 자동으로 다시 · 관리자는 그 뒤에도 보낼 수 있음 · 꺼 두면 안 보냄", async () => {
    const admin = await adminToken();
    await setup(admin);
    // 주소없는농장은 지급 완료 → 목록에서 빠짐
    const paid = await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", jsonInit("PUT", { supplierName: "주소없는농장(메일)", kind: "weekly", period: "2026-11-23", status: "paid" }));
    expect(paid.status).toBe(200);
    const failing = fakeSender(["failed", "failed", "failed"]);
    for (let tries = 1; tries <= 3; tries += 1) {
      expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: failing.send })).toMatchObject({ targets: 1, sent: 0, failed: 1 });
      const status = await mail.getSettlementMailStatus("2026-11-30");
      expect(status.targets[0]).toMatchObject({ supplierName: "주간농원(메일)", status: "failed", tries });
      expect(status.targets[0].error).toContain("메일 서버");
    }
    // 4번째 자동 실행은 건너뜀
    expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: failing.send })).toMatchObject({ sent: 0, failed: 0 });
    expect(failing.sent).toHaveLength(3);
    // 관리자가 누르면 다시 보냄
    const ok = fakeSender();
    expect(await mail.runSettlementMail({ trigger: "admin", by: "master", today: "2026-11-30", sender: ok.send })).toMatchObject({ sent: 1 });
    expect((await mail.getSettlementMailStatus("2026-11-30")).targets[0]).toMatchObject({ status: "sent" });

    // 끄면 자동 실행은 보내지 않고 기록만
    await mail.saveSettlementMailSettings(false, "master");
    const off = await mail.runSettlementMail({ trigger: "cron", today: "2026-12-01", sender: ok.send });
    expect(off).toMatchObject({ off: true, sent: 0 });
    expect(ok.sent).toHaveLength(1);
    expect((await mail.getSettlementMailStatus("2026-12-01")).enabled).toBe(false);
  });

  it("두 곳에서 동시에 돌아도 한 번만 보냄(잠금) · 메일 설정이 없으면 보내지 못했다고 남김", async () => {
    const admin = await adminToken();
    await setup(admin);
    const slow: ServiceMailMessage[] = [];
    const sender = async (message: ServiceMailMessage) => {
      slow.push(message);
      await new Promise((resolve) => setTimeout(resolve, 150));
      return "sent" as const;
    };
    const [one, two] = await Promise.all([
      mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender }),
      mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender })
    ]);
    expect([one.busy, two.busy].sort()).toEqual([false, true]);
    expect(slow).toHaveLength(1);

    // 설정 없음(진짜 보내기 함수) → 못 보냄 · 남은 곳으로 기록
    await executeSql("DELETE FROM baljuora_sync_store WHERE key = 'settlement_mail_log'");
    const none = await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30" });
    expect(none).toMatchObject({ sent: 0, leftover: 1, transport: "none" });
    expect(none.note).toContain("SMTP_USER");
  });

  it("Vercel Cron 주소: CRON_SECRET 확인 → Gmail(SMTP)로 cs.doogo@gmail.com에서 보냄 · 관리자 API(미리보기·켜기/끄기·다시 보내기)", async () => {
    const admin = await adminToken();
    await setup(admin);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T08:05:00+09:00"));
    const cron = (authorization?: string) => app.fetch(new Request("http://localhost/api/settlement-mail/cron", { headers: authorization ? { Authorization: authorization } : {} }));
    expect((await cron("Bearer x")).status).toBe(503);
    process.env.CRON_SECRET = "cron-test-secret";
    expect((await cron()).status).toBe(401);
    expect((await cron("Bearer wrong-secret")).status).toBe(401);

    const smtp = await startFakeSmtp();
    try {
      process.env.SMTP_HOST = "127.0.0.1";
      process.env.SMTP_PORT = String(smtp.port);
      process.env.SMTP_USER = "cs.doogo@gmail.com";
      process.env.SMTP_PASS = "abcd efgh ijkl mnop";
      const ok = await cron("Bearer cron-test-secret");
      expect(ok.status).toBe(200);
      expect((await json<{ date: string; sent: number; noEmail: number }>(ok)).data).toMatchObject({ date: "2026-11-30", sent: 1, noEmail: 1 });
      expect(smtp.rcpt).toEqual(["<weekly@example.com>", "<second@example.com>"]);
      const raw = smtp.messages[0] ?? "";
      expect(raw).toMatch(/^From: .*<cs\.doogo@gmail\.com>/m);
      expect(raw).toMatch(/^Reply-To: cs\.doogo@gmail\.com/m);
      expect(decodeMailSubject(raw)).toBe("[두고푸드] 11.23 ~ 11.29 판매분 정산서 · 27,000원 입금 예정 · 11월 30일(월)");
      // Gmail(SMTP)로 거래명세서 PDF·엑셀 두 파일이 붙어 나감
      expect(raw.match(/^Content-Disposition: attachment/gm)?.length).toBe(2);
      expect(raw).toMatch(/Content-Type:\s+application\/pdf/);
      expect(raw).toMatch(/Content-Type:\s+application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/);

      // 관리자 API: 로그인 없으면 401
      expect((await app.fetch(new Request("http://localhost/api/settlement-mail/admin"))).status).toBe(401);
      const status = await json<{ enabled: boolean; from: string; targets: Array<{ supplierName: string; status: string }> }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin"));
      expect(status.data).toMatchObject({ enabled: true, from: "cs.doogo@gmail.com" });
      expect(status.data.targets.find((target) => target.supplierName === "주간농원(메일)")?.status).toBe("sent");
      // 미리보기: 공급사 · 예시 · 오늘 보낼 곳이 아니면 404
      const preview = await json<{ sample: boolean; to: string[]; subject: string; html: string; attachments: string[] }>(await fetchWithAuth(app, admin, `/api/settlement-mail/admin/preview?supplier=${encodeURIComponent("주간농원(메일)")}`));
      expect(preview.data).toMatchObject({ sample: false, to: ["weekly@example.com", "second@example.com"], attachments: ["두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.pdf", "두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.xlsx"] });
      expect(preview.data.html).toContain("11.23 ~ 11.29 정산서");
      expect(preview.data.html).toContain("27,000원");
      const sample = await json<{ sample: boolean; html: string; attachments: string[] }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin/preview"));
      expect(sample.data.sample).toBe(true);
      expect(sample.data.attachments).toHaveLength(2);
      expect(sample.data.html).toContain("지난주 대비 +19.1% ↑");
      expect(sample.data.html).not.toContain("발주오라");
      expect((await fetchWithAuth(app, admin, `/api/settlement-mail/admin/preview?supplier=${encodeURIComponent("매일농장(메일)")}`)).status).toBe(404);
      // 지금 보내기: 이미 보낸 곳은 그대로 · 고른 공급사 다시 보내기
      const sendNow = await json<{ sent: number }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin/send", jsonInit("POST", {})));
      expect(sendNow.data.sent).toBe(0);
      expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/send", jsonInit("POST", { resend: true }))).status).toBe(400);
      const resend = await json<{ sent: number }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin/send", jsonInit("POST", { suppliers: ["주간농원(메일)"], resend: true })));
      expect(resend.data.sent).toBe(1);
      expect(smtp.messages).toHaveLength(2);
      // 켜기·끄기
      expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/settings", jsonInit("PUT", { enabled: "no" }))).status).toBe(400);
      expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/settings", jsonInit("PUT", { enabled: false }))).status).toBe(200);
      const offStatus = await json<{ enabled: boolean }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin"));
      expect(offStatus.data.enabled).toBe(false);
    } finally {
      await smtp.close();
    }
  });

  it("공급사 이메일 칸 읽기: 쉼표·세미콜론·띄어쓰기, 잘못된 주소 빼기, 3개까지", () => {
    expect(mail.parseSupplierEmails(" a@x.com; b@y.co.kr , A@X.com  bad c@z.net d@w.org")).toEqual(["a@x.com", "b@y.co.kr", "c@z.net"]);
    expect(mail.parseSupplierEmails("<sales@farm.kr>")).toEqual(["sales@farm.kr"]);
    expect(mail.parseSupplierEmails(null)).toEqual([]);
  });

  it("지난 정산 차액이 있으면 입금 예정 금액에 함께 정리해 알려 줌 · 여러 기간이면 합계", () => {
    const base = { kind: "weekly" as const, type: "commission" as const, commissionRate: 10, goodsAmount: 100000, shippingFee: 0, payoutAmount: 100000 };
    const built = mail.buildSettlementMail({
      supplierName: "차액농장",
      today: "2026-11-30",
      items: [
        { ...base, period: "2026-11-16", start: "2026-11-16", end: "2026-11-22", payoutFrom: "2026-11-23", payoutTo: "2026-11-23", carry: 5000, suggested: 95000 },
        { ...base, period: "2026-11-23", start: "2026-11-23", end: "2026-11-29", payoutFrom: "2026-11-30", payoutTo: "2026-11-30", carry: 0, suggested: 100000 }
      ],
      account: null
    });
    expect(built.subject).toBe("[두고푸드] 정산서 2건 · 195,000원 입금 예정 · 11월 23일(월)");
    expect(built.html).toContain("정산서 2건");
    expect(built.text).toContain("지난 정산 차액: −5,000원 (지난번 입금이 정산 금액보다 5,000원 많아 이번에 빼고 보내 드려요.)");
    expect(built.text).toContain("입금 예정 합계: 195,000원");
    expect(built.html).toContain("입금 예정 합계 195,000원");
  });
  it("지난 정산 대비 칩: 오르면 초록 ↑ · 내리면 ↓ · 같으면 같아요 · 지난 판매가 없으면 '정산 없음'", () => {
    expect(mail.settlementChange(2_137_000, 1_664_000, "monthly")).toEqual({ text: "지난달 대비 +28.4% ↑", tone: "up", previous: 1_664_000 });
    expect(mail.settlementChange(900_000, 1_000_000, "weekly")).toEqual({ text: "지난주 대비 −10.0% ↓", tone: "down", previous: 1_000_000 });
    expect(mail.settlementChange(50_000, 50_000, "weekly")).toMatchObject({ text: "지난주와 같아요", tone: "flat" });
    expect(mail.settlementChange(50_000, null, "monthly")).toEqual({ text: "지난달 정산 없음", tone: "flat", previous: null });
    expect(mail.settlementMailTitle([{ kind: "monthly", start: "2026-11-01", end: "2026-11-30" }])).toBe("11월 정산서");
    expect(mail.settlementMailTitle([{ kind: "weekly", start: "2026-11-23", end: "2026-11-29" }])).toBe("11.23 ~ 11.29 정산서");
  });

  it("거래명세서를 만들지 못하면 파일 없이 보내고 본문에 안내 · 지난 정산 금액이 있으면 대비 칩", async () => {
    const admin = await adminToken();
    await setup(admin);
    // 지난주(11.16 ~ 11.22) 판매 20,000 + 배송비 0 → 이번 주 정산 27,000 = +35.0%
    await saleLine("w0", { saleDate: "2026-11-18", supplierName: "주간농원(메일)", productName: "주간 배 3kg", quantity: 1, unitPrice: 20000 });
    const item = { kind: "weekly" as const, period: "2026-11-23", start: "2026-11-23", end: "2026-11-29", payoutFrom: "2026-11-30", payoutTo: "2026-11-30", type: "commission" as const, commissionRate: 10, goodsAmount: 24000, shippingFee: 3000, payoutAmount: 27000, carry: 0, suggested: 27000 };
    const ok = await mail.collectSettlementMailExtras("주간농원(메일)", [item], { files: false });
    expect(ok.attachments).toHaveLength(0);
    expect(ok.details).toMatchObject({ orders: 1, quantity: 2, returnQuantity: 0, previousPayout: 20000, attachmentsMissing: false });
    expect(ok.details.attachments).toHaveLength(2);
    expect(mail.buildSettlementMail({ supplierName: "주간농원(메일)", today: "2026-11-30", items: [item], account: null, details: ok.details }).html).toContain("지난주 대비 +35.0% ↑");
    // 공급사 이름이 없는 판매처럼 거래명세서를 만들 수 없으면: 파일 없음 · 본문 안내
    const failed = await mail.collectSettlementMailExtras("(공급사 미지정)", [item], { files: true });
    expect(failed.attachments).toHaveLength(0);
    expect(failed.details).toMatchObject({ attachments: [], attachmentsMissing: true });
    const built = mail.buildSettlementMail({ supplierName: "주간농원(메일)", today: "2026-11-30", items: [item], account: null, details: failed.details });
    expect(built.html).toContain("거래명세서 파일을 이번 메일에 붙이지 못했어요");
    expect(built.text).toContain("거래명세서 파일을 이번 메일에 붙이지 못했어요");
  });
  it("정산서 다운로드 받기: 메일 버튼 → PDF·엑셀 고르는 화면(로그인 없음) → 파일 · 링크를 바꾸거나 기간이 지나면 열리지 않음", async () => {
    const admin = await adminToken();
    await setup(admin);
    const fake = fakeSender();
    expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send })).toMatchObject({ sent: 1 });
    const message = fake.sent[0];
    const unescape = (value: string) => value.replace(/&amp;/g, "&");
    const hrefs = [...message.html.matchAll(/href="(https:\/\/doogofood\.site\/api\/settlement-mail\/download[^"]*)"/g)].map((match) => unescape(match[1]));
    const pageUrl = hrefs.find((href) => !href.includes("/download/file"))!;
    const pdfUrl = hrefs.find((href) => href.includes("format=pdf"))!;
    const xlsxUrl = hrefs.find((href) => href.includes("format=xlsx"))!;
    expect([pageUrl, pdfUrl, xlsxUrl].every(Boolean)).toBe(true);
    const local = (url: string) => new Request(url.replace("https://doogofood.site", "http://localhost"));
    const token = new URL(pageUrl).searchParams.get("t")!;

    // 고르는 화면: 로그인 없이 · 저장·검색 막음 · 기간 · 정산 금액 · PDF/엑셀 버튼 · 발주오라·계좌번호 전체 없음
    const page = await app.fetch(local(pageUrl));
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Type")).toContain("text/html");
    expect(page.headers.get("Cache-Control")).toContain("no-store");
    expect(page.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(page.headers.get("X-Robots-Tag")).toContain("noindex");
    const html = await page.text();
    for (const text of ["11.23 ~ 11.29 정산서", "주간농원(메일) 담당자님", "2026년 11월 23일 ~ 29일", "27,000원", "11월 30일(월)", "PDF로 내려받기", "엑셀로 내려받기", "계좌번호는 끝 4자리만"]) expect(html).toContain(text);
    expect(html).not.toContain("발주오라");
    expect(html).not.toContain("123-456789-01234");
    const pageFiles = [...html.matchAll(/href="(\/api\/settlement-mail\/download\/file[^"]*)"/g)].map((match) => unescape(match[1]));
    expect(pageFiles).toHaveLength(2);

    // 파일: 메일 버튼 = 화면 버튼과 같은 파일(PDF · 엑셀, 계좌 끝 4자리)
    const pdf = await app.fetch(local(pdfUrl));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
    expect(pdf.headers.get("Cache-Control")).toContain("no-store");
    expect(pdf.headers.get("Content-Disposition")).toContain(`filename*=UTF-8''${encodeURIComponent("두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.pdf")}`);
    expect(pdf.headers.get("Content-Disposition")).toMatch(/^attachment; filename="doogo-invoice-DF-W261123-[0-9A-Z]{5}\.pdf"/);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const fromPage = await app.fetch(new Request(`http://localhost${pageFiles.find((href) => href.includes("format=xlsx"))}`));
    const xlsx = await app.fetch(local(xlsxUrl));
    for (const response of [fromPage, xlsx]) {
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }
    const ExcelJS = (await import("exceljs")).default;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await xlsx.arrayBuffer());
    const cells: string[] = [];
    book.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.text ?? "")))));
    expect(cells.join("\n")).toContain("주간 사과 5kg");
    expect(cells.join("\n")).toContain("하나은행 ···1234");
    expect(cells.join("\n")).not.toContain("123-456789-01234");

    // 링크를 바꾸면(다른 공급사 이름으로) 열리지 않음 · 빈 링크 · 잘못된 파일 종류 · 없는 기간
    const [payload, signature] = token.split(".");
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const forged = `${Buffer.from(JSON.stringify({ ...data, s: "월간상회(메일)" })).toString("base64url")}.${signature}`;
    const forgedPage = await app.fetch(new Request(`http://localhost/api/settlement-mail/download?t=${encodeURIComponent(forged)}`));
    expect(forgedPage.status).toBe(403);
    expect(await forgedPage.text()).toContain("열 수 없는 링크예요");
    expect((await app.fetch(new Request(`http://localhost/api/settlement-mail/download/file?t=${encodeURIComponent(forged)}&n=0&format=pdf`))).status).toBe(403);
    expect((await app.fetch(new Request("http://localhost/api/settlement-mail/download"))).status).toBe(403);
    expect((await app.fetch(new Request(`http://localhost/api/settlement-mail/download/file?t=${encodeURIComponent(token)}&n=0&format=doc`))).status).toBe(400);
    expect((await app.fetch(new Request(`http://localhost/api/settlement-mail/download/file?t=${encodeURIComponent(token)}&n=3&format=pdf`))).status).toBe(404);

    // 180일이 지나면 열리지 않음
    const download = await import("../services/settlement-download");
    const old = download.createSettlementDownloadToken("주간농원(메일)", [{ kind: "weekly", period: "2026-11-23" }], Date.now() - 181 * 86_400_000)!;
    const expired = await app.fetch(new Request(`http://localhost/api/settlement-mail/download?t=${encodeURIComponent(old.token)}`));
    expect(expired.status).toBe(410);
    expect(await expired.text()).toContain("링크 사용 기간이 지났어요");
    expect((await app.fetch(new Request(`http://localhost/api/settlement-mail/download/file?t=${encodeURIComponent(old.token)}&n=0&format=xlsx`))).status).toBe(410);

    // 한 통에 정산 기간이 둘이면: 화면에 두 기간 · 두 번째 기간 파일
    const two = download.createSettlementDownloadToken("주간농원(메일)", [{ kind: "weekly", period: "2026-11-16" }, { kind: "weekly", period: "2026-11-23" }])!;
    expect(two.items).toHaveLength(2);
    const twoHtml = await (await app.fetch(new Request(`http://localhost/api/settlement-mail/download?t=${encodeURIComponent(two.token)}`))).text();
    expect(twoHtml).toContain("정산서 2건");
    expect(twoHtml).toContain("11.16 ~ 11.22 정산서");
    expect(twoHtml).toContain("11.23 ~ 11.29 정산서");
    const second = await app.fetch(new Request(`http://localhost/api/settlement-mail/download/file?t=${encodeURIComponent(two.token)}&n=1&format=xlsx`));
    expect(second.headers.get("Content-Disposition")).toContain(encodeURIComponent("두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.xlsx"));

    // 예시 메일 미리보기의 버튼은 안내만
    const sample = mail.sampleSettlementMail("2026-11-30");
    expect(sample.html).toContain("https://doogofood.site/api/settlement-mail/download?t=example");
    const example = await app.fetch(new Request("http://localhost/api/settlement-mail/download?t=example"));
    expect(example.status).toBe(200);
    expect(await example.text()).toContain("예시 메일의 버튼이에요");
    expect((await app.fetch(new Request("http://localhost/api/settlement-mail/download/file?t=example&n=0&format=pdf"))).status).toBe(200);
  });

  it("배포된 서버에 링크 열쇠(BETTER_AUTH_SECRET)가 없으면 링크를 만들지 않고 첨부 파일만 · 열린 링크도 '지금은 내려받을 수 없어요'", async () => {
    const admin = await adminToken();
    await setup(admin);
    const saved = { secret: process.env.BETTER_AUTH_SECRET, vercel: process.env.VERCEL_ENV };
    const download = await import("../services/settlement-download");
    const made = download.createSettlementDownloadToken("주간농원(메일)", [{ kind: "weekly", period: "2026-11-23" }])!;
    try {
      delete process.env.BETTER_AUTH_SECRET;
      process.env.VERCEL_ENV = "production";
      expect(download.settlementDownloadEnabled()).toBe(false);
      expect(download.createSettlementDownloadToken("주간농원(메일)", [{ kind: "weekly", period: "2026-11-23" }])).toBeNull();
      const page = await app.fetch(new Request(`http://localhost/api/settlement-mail/download?t=${encodeURIComponent(made.token)}`));
      expect(page.status).toBe(503);
      expect(await page.text()).toContain("지금은 내려받을 수 없어요");
      const fake = fakeSender();
      expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send })).toMatchObject({ sent: 1 });
      const message = fake.sent[0];
      expect(message.attachments).toHaveLength(2);
      expect(message.html).not.toContain("/api/settlement-mail/download");
      expect(message.html).not.toContain("정산서 다운로드 받기");
      expect(message.html).toContain("두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.pdf");
    } finally {
      if (saved.secret === undefined) delete process.env.BETTER_AUTH_SECRET;
      else process.env.BETTER_AUTH_SECRET = saved.secret;
      if (saved.vercel === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = saved.vercel;
    }
  });
  it("매월 1일 판매 수수료 청구서: 입금 계좌가 없으면 안 보냄 → 계좌를 넣으면 판매수수료 공급사에게 청구서 · 청구함으로 · 한 번만 · 입금 확인·도매 공급사·4일부터는 없음", async () => {
    const admin = await adminToken();
    await setup(admin);
    // 관리자 상태(/admin)는 오늘 날짜로 청구 기간(1~3일)을 봅니다 — 테스트를 돌리는 날과 상관없이 12월 2일로 고정(2026-12-04에 깨졌던 것)
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T09:00:00+09:00"));
    const fake = fakeSender();
    // 12월 1일: 계좌가 없어 청구서는 보내지 않고 안내만(월 정산 정산서는 그대로 나감)
    const first = await mail.runSettlementMail({ trigger: "cron", today: "2026-12-01", sender: fake.send });
    expect(first).toMatchObject({ sent: 1, fee: { month: "2026-11", targets: 3, sent: 0, noEmail: 1, leftover: 2 } });
    expect(first.fee?.note).toContain("입금 계좌");
    expect(fake.sent.map((message) => message.subject)).toEqual(["[두고푸드] 11월 판매분 정산서 · 15,000원 입금 예정 · 12월 1~3일"]);

    // 관리자: 입금 계좌 넣기(잘못된 값 400 · 로그인 없음 401) · 청구서 켜기·끄기
    const account = (body: unknown) => fetchWithAuth(app, admin, "/api/settlement-mail/admin/fee-account", jsonInit("PUT", body));
    expect((await app.fetch(new Request("http://localhost/api/settlement-mail/admin/fee-account", jsonInit("PUT", { clear: true })))).status).toBe(401);
    expect((await account({ bankName: "테스트은행", accountNumber: "계좌번호", accountHolder: "(주) 두고홀딩스" })).status).toBe(400);
    expect((await account({ bankName: "테스트은행" })).status).toBe(400);
    expect((await account({ bankName: "테스트은행", accountNumber: "000-1111-2222-33", accountHolder: "(주) 두고홀딩스" })).status).toBe(200);
    expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/settings", jsonInit("PUT", {}))).status).toBe(400);
    const status = await json<{ fee: { enabled: boolean; account: { bankName: string; accountNumber: string } | null; month: string; dueFrom: string; dueTo: string; targets: Array<{ supplierName: string; status: string; commission: number; amount: number; feeStatus: string }> } }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin"));
    expect(status.data.fee).toMatchObject({ enabled: true, account: { bankName: "테스트은행", accountNumber: "000-1111-2222-33" }, month: "2026-11", dueFrom: "2026-12-01", dueTo: "2026-12-03" });
    // 판매수수료 공급사만(일반 도매 월간상회 없음) · 판매 대금(배송비 제외) × 10% · 이메일 없는 곳은 '이메일 없음'
    expect(status.data.fee.targets.map((target) => [target.supplierName, target.status, target.commission, target.amount, target.feeStatus])).toEqual([
      ["주간농원(메일)", "pending", 2400, 2400, "pending"],
      ["매일농장(메일)", "pending", 500, 500, "pending"],
      ["주소없는농장(메일)", "no-email", 1000, 1000, "pending"]
    ]);

    // 같은 날 다시 돌면 청구서 2통(이미 보낸 정산서는 그대로)
    const second = await mail.runSettlementMail({ trigger: "cron", today: "2026-12-01", sender: fake.send });
    expect(second).toMatchObject({ sent: 0, fee: { sent: 2, failed: 0, leftover: 0, billed: 2 } });
    const bills = fake.sent.slice(1);
    expect(bills.map((message) => message.subject)).toEqual([
      "[두고푸드] 11월 10% 판매 수수료(영업 대행) 정산서 · 2,400원 입금 요청 · 12월 1~3일",
      "[두고푸드] 11월 10% 판매 수수료(영업 대행) 정산서 · 500원 입금 요청 · 12월 1~3일"
    ]);
    const bill = bills[0];
    expect(bill.to).toEqual(["weekly@example.com", "second@example.com"]);
    expect(bill.replyTo).toBe("cs.doogo@gmail.com");
    expect(bill.attachments).toBeUndefined();
    for (const text of [bill.html, bill.text]) {
      for (const part of ["11월 판매 수수료(영업 대행) 정산서", "주간농원(메일) 담당자님", "10% 판매 수수료(영업 대행) 정산서예요", "빗금 칸으로 안내한 판매 수수료를 합산했어요", "12월 1~3일", "24,000원", "2,400원", "테스트은행", "000-1111-2222-33", "(주) 두고홀딩스"]) expect(text).toContain(part);
      expect(text).not.toContain("발주오라");
    }
    expect(bill.html).toContain("공급가액 2,182원 + 부가세 218원");
    expect(bill.html).toContain("물품 대금(배송비 제외)");
    expect(bill.text).toContain("물품 대금(배송비 제외): 24,000원");
    // 주 정산: 정산서 빗금 칸의 주별 판매 수수료를 합산한 내역
    expect(bill.text).toContain("■ 주별 판매 수수료(정산서 빗금 칸 합산)");
    expect(bill.text).toContain("11.23 ~ 11.29: 물품 대금 24,000원 → 판매 수수료 2,400원");
    expect(bill.text).toContain("합계: 2,400원");
    expect(bill.html).toContain("주별 판매 수수료 (정산서 빗금 칸 합산)");
    expect(bill.text).toContain("이 메일은 매월 1일 아침 8시에 자동으로 보내 드리는 판매 수수료(영업 대행) 정산서예요.");
    expect(bill.text).toContain("입금하실 금액: 2,400원");

    // 보낸 곳은 '판매 수수료 청구' 상태가 청구 전 → 청구함, 이메일 없는 곳은 그대로
    const feeTab = await json<{ rows: Array<{ supplierName: string; status: string; updatedBy: string | null }> }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=fee&period=2026-11"));
    const feeStatus = Object.fromEntries(feeTab.data.rows.map((row) => [row.supplierName, row.status]));
    expect(feeStatus).toMatchObject({ "주간농원(메일)": "paid", "매일농장(메일)": "paid", "주소없는농장(메일)": "pending" });
    expect(feeTab.data.rows.find((row) => row.supplierName === "주간농원(메일)")?.updatedBy).toBe("정산일 자동 메일");

    // 한 번만: 같은 날·다음 날 다시 돌아도 안 보냄
    expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-12-01", sender: fake.send })).toMatchObject({ fee: { sent: 0 } });
    expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-12-02", sender: fake.send })).toMatchObject({ sent: 0, fee: { sent: 0 } });
    expect(fake.sent).toHaveLength(3);

    // 관리자 다시 보내기(청구서만) · 미리보기(공급사 · 예시 · 404)
    process.env.SMTP_USER = "cs.doogo@gmail.com";
    process.env.SMTP_PASS = "abcd efgh ijkl mnop";
    const preview = await json<{ sample: boolean; to: string[]; subject: string; html: string; accountMissing: boolean }>(await fetchWithAuth(app, admin, `/api/settlement-mail/admin/preview?mail=fee&supplier=${encodeURIComponent("주간농원(메일)")}`));
    expect(preview.data).toMatchObject({ sample: false, to: ["weekly@example.com", "second@example.com"], subject: "[두고푸드] 11월 10% 판매 수수료(영업 대행) 정산서 · 2,400원 입금 요청 · 12월 1~3일", accountMissing: false });
    const sample = await json<{ sample: boolean; html: string }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin/preview?mail=fee"));
    expect(sample.data.sample).toBe(true);
    expect(sample.data.html).toContain("예시 공급사(봄날농원)");
    expect(sample.data.html).toContain("1,000,000");
    expect((await fetchWithAuth(app, admin, `/api/settlement-mail/admin/preview?mail=fee&supplier=${encodeURIComponent("월간상회(메일)")}`)).status).toBe(404);
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    const again = await mail.runSettlementMail({ trigger: "admin", by: "master", today: "2026-12-01", suppliers: ["주간농원(메일)"], resend: true, mail: "fee", sender: fake.send });
    expect(again).toMatchObject({ sent: 0, fee: { sent: 1, billed: 0 } });
    expect(fake.sent.at(-1)?.subject).toContain("판매 수수료(영업 대행) 정산서");

    // 입금 확인(정산 완료)한 곳은 목록에서 빠짐 · 부가세 별도 설정이면 + 부가세 10%
    expect((await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", jsonInit("PUT", { supplierName: "매일농장(메일)", kind: "fee", period: "2026-11", status: "done" }))).status).toBe(200);
    expect((await fetchWithAuth(app, admin, "/api/baljuora/admin/hometax/settings", jsonInit("PUT", { commissionVatIncluded: false }))).status).toBe(200);
    const plan = await mail.planFeeMail("2026-12-01");
    expect(plan.vatIncluded).toBe(false);
    expect(plan.targets.map((target) => [target.supplierName, target.status, target.amounts.total])).toEqual([["주소없는농장(메일)", "no-email", 1100], ["주간농원(메일)", "sent", 2640]]);
    const separate = await json<{ html: string; subject: string }>(await fetchWithAuth(app, admin, `/api/settlement-mail/admin/preview?mail=fee&supplier=${encodeURIComponent("주간농원(메일)")}`));
    expect(separate.data.subject).toContain("2,640원 입금 요청");
    expect(separate.data.html).toContain("부가세(10%)");

    // 4일부터는 청구서 없음(다음 달 1일) · 청구서를 끄면 1일에도 안 보냄
    expect(mail.feeMailMonth("2026-12-04")).toBeNull();
    expect(mail.nextFeeMailDate("2026-12-04")).toBe("2027-01-01");
    expect((await mail.planFeeMail("2026-12-04")).targets).toEqual([]);
    expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/settings", jsonInit("PUT", { feeEnabled: false }))).status).toBe(200);
    await executeSql("DELETE FROM baljuora_sync_store WHERE key = 'settlement_mail_log'");
    const off = await mail.runSettlementMail({ trigger: "cron", today: "2026-12-01", sender: fake.send });
    expect(off).toMatchObject({ sent: 1, fee: { sent: 0, leftover: 0 } });
    expect((await mail.getSettlementMailSettings())).toMatchObject({ enabled: true, feeEnabled: false });
  });
});

// 정산서 발송내역(2026-12-01 관리자 요청 "메일로 보낸 정산서를 어드민에서 — 몇 월 며칠에 어떤 정산서를 누구한테, 어떻게, 금액은 어떻게 —
// 누르면 팝업으로, 메뉴 '정산서 발송내역', 검색 · 날짜 지정"): 메일을 보낼 때마다 settlement_mail_history에 한 줄(migration 041).
type HistoryRow = {
  id: string; sentAt: string; sentDate: string; mailKind: string; supplierName: string; toEmails: string[]; subject: string; title: string; periodText: string;
  amount: number; status: string; error: string | null; trigger: string; sentBy: string | null; resend: boolean; legacy: boolean; attachments: number; hasContent: boolean;
};
type HistoryList = { ready: boolean; total: number; suppliers: number; page: number; size: number; facets: Array<{ mailKind: string; status: string; count: number; amount: number }>; rows: HistoryRow[]; imported: { count: number } | null };
type HistoryDetail = HistoryRow & { fromAddress: string | null; transport: string | null; periods: Array<Record<string, unknown>>; details: Record<string, unknown>; attachmentNames: string[]; html: string | null; text: string | null };

describe("정산서 발송내역", () => {
  const list = async (admin: string, query = "") => json<HistoryList>(await fetchWithAuth(app, admin, `/api/settlement-mail/admin/history${query ? `?${query}` : ""}`));
  const detail = async (admin: string, id: string) => json<HistoryDetail>(await fetchWithAuth(app, admin, `/api/settlement-mail/admin/history/${encodeURIComponent(id)}`));

  it("보낸 정산서가 남음: 언제 · 누구에게 · 어떤 정산서 · 금액 내역 · 보낸 메일 그대로 · 검색 · 날짜 · 종류 · 결과 거르기 · 관리자만", async () => {
    const admin = await adminToken();
    await setup(admin);
    const fake = fakeSender();
    await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send });
    expect(fake.sent).toHaveLength(1);
    const message = fake.sent[0];

    const page = await list(admin, "from=2026-11-01&to=2026-11-30");
    expect(page.data).toMatchObject({ ready: true, total: 1, suppliers: 1, page: 1, size: 20 });
    const row = page.data.rows[0];
    expect(row).toMatchObject({
      sentDate: "2026-11-30",
      mailKind: "settlement",
      supplierName: "주간농원(메일)",
      toEmails: ["weekly@example.com", "second@example.com"],
      subject: message.subject,
      title: "11.23 ~ 11.29 정산서",
      periodText: "11월 23일(월) ~ 11월 29일(일) 판매분",
      amount: 27000,
      status: "sent",
      error: null,
      trigger: "cron",
      sentBy: null,
      resend: false,
      legacy: false,
      attachments: 2,
      hasContent: true
    });
    expect(Date.parse(row.sentAt)).not.toBeNaN();
    expect(page.data.facets).toEqual([{ mailKind: "settlement", status: "sent", count: 1, amount: 27000 }]);

    // 누르면(상세): 받는 주소 · 금액 내역(판매 대금 + 배송비 = 정산 금액 → 입금 예정) · 판매 요약 · 첨부 · 보낸 메일 그대로
    const item = await detail(admin, row.id);
    expect(item.data.html).toBe(message.html);
    expect(item.data.text).toBe(message.text);
    expect(item.data.periods).toEqual([{
      kind: "weekly", period: "2026-11-23", start: "2026-11-23", end: "2026-11-29", payoutFrom: "2026-11-30", payoutTo: "2026-11-30",
      type: "commission", commissionRate: 10, goodsAmount: 24000, shippingFee: 3000, payoutAmount: 27000, carry: 0, suggested: 27000
    }]);
    expect(item.data.details).toMatchObject({
      orders: 1, quantity: 2, returnQuantity: 0, previousPayout: null, productCount: 1, attachmentsMissing: false, attempt: 1,
      account: "하나은행 ···1234 (예금주 주간농원)",
      products: [{ name: "주간 사과 5kg", quantity: 2, amount: 24000 }]
    });
    expect(String(item.data.details.downloadExpiresAt)).toMatch(/^2027-/);
    expect(item.data.attachmentNames).toEqual(["두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.pdf", "두고푸드_거래명세서_주간농원(메일)_2026-11-23~11-29.xlsx"]);
    // 공급사 계좌는 끝 4자리만(메일 본문과 같음)
    expect(JSON.stringify(item.data.details)).not.toContain("123-456789-01234");

    // 검색(공급사 · 받는 주소 · 제목) · 날짜 · 종류 · 결과
    const total = async (query: string) => (await list(admin, query)).data.total;
    expect(await total(`q=${encodeURIComponent("주간농원")}`)).toBe(1);
    expect(await total("q=second%40example")).toBe(1);
    expect(await total(`q=${encodeURIComponent("11.23 ~ 11.29 정산서")}`)).toBe(1);
    expect(await total(`q=${encodeURIComponent("월간상회")}`)).toBe(0);
    expect(await total("q=%25")).toBe(0);
    expect(await total("q=_")).toBe(0);
    expect(await total("from=2026-12-01")).toBe(0);
    expect(await total("to=2026-11-29")).toBe(0);
    expect(await total("from=2026-11-30&to=2026-11-30")).toBe(1);
    expect(await total("kind=fee")).toBe(0);
    expect(await total("kind=settlement&status=sent")).toBe(1);
    expect(await total("status=failed")).toBe(0);
    expect((await list(admin, "size=5&page=2")).data).toMatchObject({ total: 1, page: 2, size: 5, rows: [] });

    // 잘못된 조건 400 · 없는 기록 404 · 로그인 없음 401 · 관리자 아님 403
    for (const query of ["from=2026-13-01", "to=2026-02-30", "from=2026-12-01&to=2026-11-01", "kind=other", "status=pending", "size=500"]) {
      expect((await fetchWithAuth(app, admin, `/api/settlement-mail/admin/history?${query}`)).status).toBe(400);
    }
    expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/history/nope")).status).toBe(404);
    expect((await app.fetch(new Request("http://localhost/api/settlement-mail/admin/history"))).status).toBe(401);
    expect((await app.fetch(new Request(`http://localhost/api/settlement-mail/admin/history/${row.id}`))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await fetchWithAuth(app, user.token, "/api/settlement-mail/admin/history")).status).toBe(403);
    expect((await fetchWithAuth(app, user.token, `/api/settlement-mail/admin/history/${row.id}`)).status).toBe(403);
  });

  it("실패한 메일도 까닭과 함께 남고, 다시 보내면 새 줄(몇 번째 시도 · 다시 보냄 · 보낸 관리자)", async () => {
    const admin = await adminToken();
    await setup(admin);
    const fake = fakeSender(["failed"]);
    await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send });
    await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send });
    await mail.runSettlementMail({ trigger: "admin", by: "master", today: "2026-11-30", suppliers: ["주간농원(메일)"], resend: true, sender: fake.send });
    expect(fake.sent).toHaveLength(3);
    const page = await list(admin);
    expect(page.data.rows.map((row) => [row.status, row.trigger, row.sentBy, row.resend, row.error])).toEqual([
      ["sent", "admin", "master", true, null],
      ["sent", "cron", null, false, null],
      ["failed", "cron", null, false, "메일 서버가 받지 않았어요(주소·발송 설정 확인)"]
    ]);
    const attempts = await Promise.all(page.data.rows.map(async (row) => (await detail(admin, row.id)).data.details.attempt));
    expect(attempts).toEqual([1, 2, 1]);
    expect(page.data.facets.sort((left, right) => left.status.localeCompare(right.status))).toEqual([
      { mailKind: "settlement", status: "failed", count: 1, amount: 27000 },
      { mailKind: "settlement", status: "sent", count: 2, amount: 54000 }
    ]);
    expect((await list(admin, "status=failed")).data.total).toBe(1);
    expect((await list(admin, `q=master`)).data.total).toBe(1);
  });

  it("판매 수수료 청구서: 청구 금액 계산(판매 대금 × 10% · 공급가액 + 부가세) · 입금 계좌는 끝 4자리만 기록 · 월 정산서와 함께", async () => {
    const admin = await adminToken();
    await setup(admin);
    expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/fee-account", jsonInit("PUT", { bankName: "테스트은행", accountNumber: "000-1111-2222-33", accountHolder: "(주) 두고홀딩스" }))).status).toBe(200);
    const fake = fakeSender();
    const result = await mail.runSettlementMail({ trigger: "cron", today: "2026-12-01", sender: fake.send });
    expect(result).toMatchObject({ sent: 1, fee: { sent: 2 } });

    const fees = await list(admin, "kind=fee");
    expect(fees.data.total).toBe(2);
    expect(fees.data.rows.map((row) => [row.supplierName, row.title, row.periodText, row.amount, row.attachments])).toEqual(expect.arrayContaining([
      ["주간농원(메일)", "11월 판매 수수료 정산서", "11월 1일 ~ 11월 30일 판매분", 2400, 0],
      ["매일농장(메일)", "11월 판매 수수료 정산서", "11월 1일 ~ 11월 30일 판매분", 500, 0]
    ]));
    const weekly = fees.data.rows.find((row) => row.supplierName === "주간농원(메일)")!;
    const bill = fake.sent.find((message) => message.subject.includes("2,400원 입금 요청"))!;
    expect(weekly.subject).toBe(bill.subject);
    const item = await detail(admin, weekly.id);
    expect(item.data.periods).toEqual([{ kind: "fee", period: "2026-11", start: "2026-11-01", end: "2026-11-30", payoutFrom: "2026-12-01", payoutTo: "2026-12-03", type: "commission", commissionRate: 10 }]);
    expect(item.data.details).toMatchObject({
      saleAmount: 24000, returnAmount: 0, netAmount: 24000, commissionRate: 10, commission: 2400, supply: 2182, tax: 218, total: 2400, vatIncluded: true,
      account: "테스트은행 ···2233 (예금주 (주) 두고홀딩스)", feeStatus: "pending", attempt: 1
    });
    expect(JSON.stringify(item.data.details)).not.toContain("000-1111-2222-33");
    expect(item.data.html).toBe(bill.html);

    const settlement = await list(admin, "kind=settlement");
    expect(settlement.data.rows.map((row) => [row.supplierName, row.title, row.periodText, row.amount])).toEqual([["월간상회(메일)", "11월 정산서", "11월 1일 ~ 11월 30일 판매분", 15000]]);
    const facets = Object.fromEntries((await list(admin)).data.facets.map((facet) => [`${facet.mailKind}:${facet.status}`, [facet.count, facet.amount]]));
    expect(facets).toEqual({ "settlement:sent": [1, 15000], "fee:sent": [2, 2900] });
  });

  it("이 기능 전에 보낸 메일(정산 메일 기록)은 한 번만 옮겨 옴(내용 없음) · 한 통에 담은 기간은 한 줄 · 새로 기록한 메일보다 늦은 기록은 빼고", async () => {
    const admin = await adminToken();
    const now = new Date().toISOString();
    const saveLog = (entries: Record<string, unknown>) => executeSql(
      "INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES ('settlement_mail_log', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [JSON.stringify({ entries, runs: [] }), now]
    );
    await saveLog({
      "주간농원(메일)|w:2026-11-16": { supplierName: "주간농원(메일)", date: "2026-11-23", status: "sent", at: "2026-11-22T23:05:01.120Z", to: ["weekly@example.com"], amount: 30000, tries: 1, trigger: "cron", error: null },
      "주간농원(메일)|2026-10": { supplierName: "주간농원(메일)", date: "2026-11-23", status: "sent", at: "2026-11-22T23:05:01.180Z", to: ["weekly@example.com"], amount: 12000, tries: 1, trigger: "cron", error: null },
      "월간상회(메일)|2026-10": { supplierName: "월간상회(메일)", date: "2026-11-02", status: "failed", at: "2026-11-02T00:10:00.000Z", to: ["monthly@example.com"], amount: 15000, tries: 2, trigger: "admin", error: "메일 서버가 받지 않았어요(주소·발송 설정 확인)" },
      "매일농장(메일)|fee:2026-10": { supplierName: "매일농장(메일)", date: "2026-11-01", status: "sent", at: "2026-10-31T23:03:00.000Z", to: ["daily@example.com"], amount: 500, tries: 1, trigger: "cron", error: null },
      "엉뚱한곳|inv:2026-10": { supplierName: "엉뚱한곳", date: "2026-11-01", status: "sent", at: "2026-10-31T23:03:00.000Z", to: [], amount: 1, tries: 1, trigger: "cron", error: null },
      "깨진기록|w:2026-11-16": { supplierName: "깨진기록", status: "sent", at: "언제", amount: 1 }
    });
    const first = await list(admin);
    expect(first.data.total).toBe(3);
    expect(first.data.imported).toMatchObject({ count: 3 });
    expect(first.data.rows.map((row) => [row.sentDate, row.mailKind, row.supplierName, row.title, row.periodText, row.amount, row.status, row.trigger, row.legacy, row.hasContent, row.subject])).toEqual([
      ["2026-11-23", "settlement", "주간농원(메일)", "정산서 2건", "10.1 ~ 10.31 외 1건", 42000, "sent", "cron", true, false, ""],
      ["2026-11-02", "settlement", "월간상회(메일)", "10월 정산서", "10월 1일 ~ 10월 31일 판매분", 15000, "failed", "admin", true, false, ""],
      ["2026-11-01", "fee", "매일농장(메일)", "10월 판매 수수료 정산서", "10월 1일 ~ 10월 31일 판매분", 500, "sent", "cron", true, false, ""]
    ]);
    const merged = await detail(admin, first.data.rows[0].id);
    expect(merged.data).toMatchObject({ html: null, text: null, toEmails: ["weekly@example.com"], sentAt: "2026-11-22T23:05:01.120Z" });
    expect(merged.data.periods).toEqual([
      { kind: "monthly", period: "2026-10", start: "2026-10-01", end: "2026-10-31", payoutFrom: "2026-11-01", payoutTo: "2026-11-03", suggested: 12000 },
      { kind: "weekly", period: "2026-11-16", start: "2026-11-16", end: "2026-11-22", payoutFrom: "2026-11-23", payoutTo: "2026-11-23", suggested: 30000 }
    ]);
    // 한 번만(다시 열어도·서버를 다시 켜도 그대로)
    history.resetSettlementMailHistoryForTest();
    expect((await list(admin)).data.total).toBe(3);

    // 새로 기록한 메일이 이미 있으면 그보다 늦은 기록은 옮기지 않음(같은 메일 두 번 방지)
    await executeSql("DELETE FROM settlement_mail_history");
    await executeSql("DELETE FROM baljuora_sync_store WHERE key = 'settlement_mail_history_imported'");
    history.resetSettlementMailHistoryForTest();
    await executeSql(
      "INSERT INTO settlement_mail_history (id, sentAt, sentDate, mailKind, supplierName, toEmails, subject, amount, periods, status, sendTrigger) VALUES ('new-1', '2026-11-30T00:00:00.000Z', '2026-11-30', 'settlement', '주간농원(메일)', '[]', '새로 기록한 메일', 27000, '[]', 'sent', 'cron')"
    );
    await saveLog({
      "주간농원(메일)|w:2026-11-16": { supplierName: "주간농원(메일)", date: "2026-11-23", status: "sent", at: "2026-11-22T23:05:01.120Z", to: [], amount: 30000, tries: 1, trigger: "cron", error: null },
      "주간농원(메일)|w:2026-11-23": { supplierName: "주간농원(메일)", date: "2026-11-30", status: "sent", at: "2026-11-30T00:00:00.400Z", to: [], amount: 27000, tries: 1, trigger: "cron", error: null }
    });
    const after = await list(admin);
    expect(after.data.rows.map((row) => [row.subject || row.title, row.legacy])).toEqual([["새로 기록한 메일", false], ["11.16 ~ 11.22 정산서", true]]);
  });

  it("041 전 DB(운영 DB를 같이 쓰는 미리보기)면 기록 없이 메일은 그대로 보내고 목록은 '운영 배포 뒤' · 상세 503", async () => {
    const admin = await adminToken();
    await setup(admin);
    await executeSql("DROP TABLE IF EXISTS settlement_mail_history");
    history.resetSettlementMailHistoryForTest();
    try {
      const fake = fakeSender();
      expect(await mail.runSettlementMail({ trigger: "cron", today: "2026-11-30", sender: fake.send })).toMatchObject({ sent: 1, failed: 0 });
      expect(fake.sent).toHaveLength(1);
      const page = await list(admin);
      expect(page.data).toMatchObject({ ready: false, total: 0, rows: [] });
      expect((await fetchWithAuth(app, admin, "/api/settlement-mail/admin/history/abc")).status).toBe(503);
    } finally {
      const { readFileSync } = await import("node:fs");
      const sql = readFileSync(join(__dirname, "../migrations/041_settlement_mail_history.sql"), "utf8")
        .split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
      for (const statement of sql.split(/;\s*(?:\n|$)/).map((part) => part.trim()).filter(Boolean)) await executeSql(statement);
      history.resetSettlementMailHistoryForTest();
    }
  });
});
