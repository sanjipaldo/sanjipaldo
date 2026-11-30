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
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'supplier_bank_accounts', 'settlement_mail_settings', 'settlement_mail_log', 'settlement_mail_lock') OR key LIKE 'supplier_paid:%'");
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
    expect(message.subject).toBe("[두고푸드] 11.23 ~ 11.29 판매분 정산 27,000원 입금 예정 · 11월 30일(월)");
    for (const text of [message.text, message.html]) {
      expect(text).toContain("주간농원(메일) 담당자님");
      expect(text).toContain("11월 23일(월) ~ 11월 29일(일)");
      expect(text).toContain("판매수수료 10%");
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
    expect(message.text).toContain("판매 수수료 10%는 한 달 판매 대금(배송비 제외)으로 계산해 다음 달 1~3일에 따로 청구해요.");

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
    expect(monthly.subject).toBe("[두고푸드] 11월 판매분 정산 15,000원 입금 예정 · 12월 1~3일");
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
      expect(decodeMailSubject(raw)).toBe("[두고푸드] 11.23 ~ 11.29 판매분 정산 27,000원 입금 예정 · 11월 30일(월)");

      // 관리자 API: 로그인 없으면 401
      expect((await app.fetch(new Request("http://localhost/api/settlement-mail/admin"))).status).toBe(401);
      const status = await json<{ enabled: boolean; from: string; targets: Array<{ supplierName: string; status: string }> }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin"));
      expect(status.data).toMatchObject({ enabled: true, from: "cs.doogo@gmail.com" });
      expect(status.data.targets.find((target) => target.supplierName === "주간농원(메일)")?.status).toBe("sent");
      // 미리보기: 공급사 · 예시 · 오늘 보낼 곳이 아니면 404
      const preview = await json<{ sample: boolean; to: string[]; subject: string; html: string }>(await fetchWithAuth(app, admin, `/api/settlement-mail/admin/preview?supplier=${encodeURIComponent("주간농원(메일)")}`));
      expect(preview.data).toMatchObject({ sample: false, to: ["weekly@example.com", "second@example.com"] });
      expect(preview.data.html).toContain("27,000원 입금 예정이에요");
      const sample = await json<{ sample: boolean; html: string }>(await fetchWithAuth(app, admin, "/api/settlement-mail/admin/preview"));
      expect(sample.data.sample).toBe(true);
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
    expect(built.subject).toBe("[두고푸드] 정산 2건 195,000원 입금 예정 · 11월 23일(월)");
    expect(built.text).toContain("지난 정산 차액: −5,000원 (지난번 입금이 정산 금액보다 5,000원 많아 이번에 빼고 보내 드려요.)");
    expect(built.text).toContain("입금 예정 합계: 195,000원");
    expect(built.html).toContain("입금 예정 합계 195,000원");
  });
});
