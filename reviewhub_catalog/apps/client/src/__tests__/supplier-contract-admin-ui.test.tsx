// 관리자 공급사 관리 → 입점 정보 창 '공급 계약서' 칸(2026-12-29): 공급사가 서명한 두고푸드 물품 공급 계약서(서명 그림·서명한 분·때·
// 동의 문구·서명 때 접속 기록·원본 확인)를 보고 크게 보기·인쇄 · 서명 전·계약서가 바뀌었으면 '서명 요청하기'(확인 → 요청) · 예전 서명 ·
// 운영 배포 전(준비 전) · 새 창이 막혔을 때 파일로 받기.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SUPPLY_CONTRACT_AGREE_PHRASE,
  SUPPLY_CONTRACT_STATUS_LABELS,
  SUPPLY_CONTRACT_VERSION,
  cleanContractParties,
  supplyContractTermRows,
  supplyContractTermsOf,
  type SupplyContractAdminView,
  type SupplyContractSignatureView
} from "@repo/shared/supply-contract";
import type { SupplierOnboardingView } from "@repo/shared/supplier-onboarding";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
vi.mock("@/lib/auth", () => ({
  getAuthToken: () => "",
  setAuthToken: () => undefined,
  clearAuthToken: () => undefined,
  authClient: {
    useSession: () => ({ data: null, isPending: false, refetch: async () => undefined }),
    signOut: async () => undefined,
    getSession: async () => ({ data: null })
  }
}));

import { SupplierContractAdminSection, contractRequestLine } from "@/pages/admin/supplier-contract-admin";
import { SupplierOnboardingAdminModal } from "@/pages/admin/supplier-onboarding-admin";

const CONTRACT_URL = "/api/catalog/admin/suppliers/sup-1/contract";
const PNG_DATA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const DRAFT_NOTE = "아직 서명하지 않은 계약서예요";

type Call = { url: string; method: string; body: unknown };
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: data } }), { status, headers: { "Content-Type": "application/json" } });
}
function stubApi(handler: (url: string, method: string, body: unknown) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = init?.body ?? null;
    const body = typeof raw === "string" ? JSON.parse(raw) : raw;
    calls.push({ url, method, body });
    return handler(url, method, body) ?? json("없는 주소", 404);
  }));
  return calls;
}

function termsFixture() {
  return supplyContractTermsOf({ type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "mon" });
}
const PARTIES = cleanContractParties({ supplier: { name: "봄날농원", representative: "김봄" } });

/** 서명 한 건 — 접속 기록은 주소처럼 보이지 않는 시험용 글자 */
function signatureFixture(partial: Partial<SupplyContractSignatureView> = {}): SupplyContractSignatureView {
  const terms = termsFixture();
  return {
    id: "sig-1",
    version: SUPPLY_CONTRACT_VERSION,
    contentHash: "h1",
    signerName: "김봄",
    signerTitle: "대표",
    signatureType: "draw",
    signatureImage: PNG_DATA,
    signatureText: null,
    agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE,
    signedAt: "2026-12-29T03:00:00.000Z",
    accountUsername: "spring",
    terms,
    rows: supplyContractTermRows(terms),
    parties: PARTIES,
    verified: true,
    ip: "test-forwarded",
    userAgent: "contract-test-agent",
    ...partial
  };
}

function adminView(partial: Partial<SupplyContractAdminView> = {}): SupplyContractAdminView {
  const terms = termsFixture();
  return {
    supplierId: "sup-1",
    supplierName: "봄날농원",
    ready: true,
    status: "unsigned",
    mustSign: false,
    requestedAt: null,
    requestedBy: null,
    current: { version: SUPPLY_CONTRACT_VERSION, contentHash: "h1", terms, rows: supplyContractTermRows(terms), parties: PARTIES },
    signatures: [],
    ...partial
  };
}

/** 새 창(인쇄) 흉내 — 만든 계약서 HTML은 Blob으로 확인 */
function stubPrint(opened: { opener: unknown } | null = { opener: {} }) {
  const blobs: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((value: Blob | MediaSource) => {
    blobs.push(value as Blob);
    return `blob:contract-${blobs.length}`;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const open = vi.spyOn(window, "open").mockImplementation(() => opened as unknown as Window | null);
  return { open, blobs, html: (index = blobs.length - 1) => blobs[index].text() };
}

function renderSection() {
  render(<SupplierContractAdminSection supplierId="sup-1" supplierName="봄날농원" />);
  return screen.getByRole("region", { name: "공급 계약서" });
}

beforeEach(() => {
  try { localStorage.clear(); sessionStorage.clear(); } catch { /* 없음 */ }
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const fn of [toastMock, toastMock.success, toastMock.error, toastMock.info, toastMock.warning]) fn.mockClear();
  document.body.style.overflow = "";
});

describe("서명 요청 안내 한 줄(contractRequestLine)", () => {
  it("서명을 마쳤거나 준비 전이면 없고, 요청했으면 언제·누가, 새로 입점했으면 첫 로그인 안내, 그 밖에는 '서명 요청하기' 안내", () => {
    expect(contractRequestLine(adminView({ status: "signed", signatures: [signatureFixture()] }))).toBeNull();
    expect(contractRequestLine(adminView({ ready: false, mustSign: true }))).toBeNull();
    expect(contractRequestLine(adminView({ mustSign: true, requestedAt: "2026-12-29T05:00:00.000Z", requestedBy: "master" }))).toEqual({
      tone: "wait",
      text: "2026년 12월 29일 14:00에 서명을 요청했어요 (master). 공급사가 다음에 공급사 센터에 들어오면 서명 창이 떠요."
    });
    expect(contractRequestLine(adminView({ mustSign: true, requestedAt: "2026-12-29T05:00:00.000Z" }))?.text).toBe("2026년 12월 29일 14:00에 서명을 요청했어요. 공급사가 다음에 공급사 센터에 들어오면 서명 창이 떠요.");
    expect(contractRequestLine(adminView({ mustSign: true }))).toEqual({ tone: "wait", text: "새로 입점한 공급사라 공급사 센터에 처음 들어올 때 서명 창이 떠요." });
    expect(contractRequestLine(adminView({ status: "unsigned" }))).toEqual({ tone: "todo", text: "아직 서명하지 않았어요. '서명 요청하기'를 누르면 공급사가 다음에 들어올 때 서명 창이 떠요." });
    expect(contractRequestLine(adminView({ status: "terms_changed", signatures: [signatureFixture()] }))?.text).toBe("서명한 뒤 거래 조건(정산 방식·수수료 등)이 바뀌었어요. '서명 요청하기'를 누르면 바뀐 계약서로 다시 서명하게 돼요.");
    expect(contractRequestLine(adminView({ status: "outdated", signatures: [signatureFixture()] }))?.text).toBe("서명한 뒤 새 계약서가 나왔어요. '서명 요청하기'를 누르면 새 계약서로 다시 서명하게 돼요.");
  });
});

describe("관리자 입점 정보 창 '공급 계약서' 칸", () => {
  it("서명을 마친 공급사: 서명 그림·서명한 분·때·방법·아이디·원본 확인·동의 문구·접속 기록 · 요청 버튼 없음 · 창을 열 때 읽기만", async () => {
    const calls = stubApi((url) => (url.endsWith(CONTRACT_URL) ? json(adminView({ status: "signed", signatures: [signatureFixture()] })) : undefined));
    const section = renderSection();
    expect(within(section).getByText("공급 계약서를 불러오는 중…")).toBeTruthy();
    expect(((await within(section).findByRole("img", { name: "김봄 서명" })) as HTMLImageElement).getAttribute("src")).toBe(PNG_DATA);
    expect(within(section).getByText("서명 완료 · 2026년 12월 29일 12:00")).toBeTruthy();
    expect(within(section).getByText(`지금 계약서 버전 ${SUPPLY_CONTRACT_VERSION}`)).toBeTruthy();
    expect(within(section).getByText("김봄 · 대표")).toBeTruthy();
    expect(within(section).getByText("직접 그린 서명")).toBeTruthy();
    expect(within(section).getByText("2026년 12월 29일 12:00")).toBeTruthy();
    expect(within(section).getByText("spring")).toBeTruthy();
    expect(within(section).getByText("서명한 그대로예요")).toBeTruthy();
    expect(within(section).getByText(`“${SUPPLY_CONTRACT_AGREE_PHRASE}”`)).toBeTruthy();
    expect(within(section).getByText("test-forwarded")).toBeTruthy();
    expect(within(section).getByText("contract-test-agent")).toBeTruthy();
    expect(within(section).queryByRole("button", { name: /요청/ })).toBeNull();
    expect(within(section).queryByRole("button", { name: /지금 계약서 보기·인쇄/ })).toBeNull();
    expect(within(section).queryByText(/예전 서명/)).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("GET");
  });

  it("'서명한 계약서 보기·인쇄'는 서명이 들어간 계약서를 새 창으로(접속 기록은 넣지 않음)", async () => {
    const win = { opener: {} as unknown };
    const print = stubPrint(win);
    stubApi((url) => (url.endsWith(CONTRACT_URL) ? json(adminView({ status: "signed", signatures: [signatureFixture()] })) : undefined));
    const section = renderSection();
    fireEvent.click(await within(section).findByRole("button", { name: "서명한 계약서 보기·인쇄" }));
    expect(print.open).toHaveBeenCalledWith("blob:contract-1", "_blank");
    expect(win.opener).toBeNull();
    const html = await print.html();
    expect(html).toContain("김봄");
    expect(html).toContain(SUPPLY_CONTRACT_AGREE_PHRASE);
    expect(html).toContain(PNG_DATA);
    expect(html).not.toContain(DRAFT_NOTE);
    expect(html).not.toContain("test-forwarded");
    expect(html).not.toContain("contract-test-agent");
    expect(toastMock.info).not.toHaveBeenCalled();
  });

  it("서명한 뒤 글이 달라졌으면 '확인 필요' · 예전 서명은 접어 두고 그때 계약서로 보기·인쇄 · 거래 조건이 바뀌면 다시 서명 안내", async () => {
    const print = stubPrint();
    const latest = signatureFixture({ id: "sig-2", signatureType: "typed", signatureImage: null, signatureText: "김봄", signerTitle: null, verified: false, signedAt: "2026-12-29T05:00:00.000Z" });
    const older = signatureFixture({ id: "sig-1", signerName: "이봄", signatureText: null, verified: false, signedAt: "2026-11-30T02:00:00.000Z" });
    stubApi((url) => (url.endsWith(CONTRACT_URL) ? json(adminView({ status: "terms_changed", signatures: [latest, older] })) : undefined));
    const section = renderSection();
    expect(await within(section).findByText("서명한 뒤 글이 달라졌어요(확인 필요)")).toBeTruthy();
    expect(within(section).getAllByText(SUPPLY_CONTRACT_STATUS_LABELS.terms_changed)).toHaveLength(2);
    expect(within(section).getByText("서명한 뒤 거래 조건(정산 방식·수수료 등)이 바뀌었어요. '서명 요청하기'를 누르면 바뀐 계약서로 다시 서명하게 돼요.")).toBeTruthy();
    expect(within(section).getByText("이름 입력 서명")).toBeTruthy();
    expect(within(section).queryByRole("img", { name: /서명/ })).toBeNull();
    expect(within(section).getByRole("button", { name: "서명한 계약서 보기·인쇄" })).toBeTruthy();
    expect(within(section).getByRole("button", { name: "지금 계약서 보기·인쇄" })).toBeTruthy();
    expect(within(section).getByRole("button", { name: "서명 요청하기" })).toHaveProperty("disabled", false);
    const history = within(section).getByText("예전 서명 1건").closest("details") as HTMLDetailsElement;
    expect(history.open).toBe(false);
    history.open = true;
    expect(within(history).getByText(`2026년 11월 30일 11:00 · 이봄 · 대표 · 버전 ${SUPPLY_CONTRACT_VERSION} · 확인 필요`)).toBeTruthy();
    fireEvent.click(within(history).getByRole("button", { name: "보기·인쇄" }));
    expect(print.open).toHaveBeenCalledTimes(1);
    const html = await print.html();
    expect(html).toContain("이봄");
    expect(html).not.toContain(DRAFT_NOTE);
  });

  it("'서명 요청하기' → 확인 창에서 취소하면 보내지 않고, 확인하면 요청 → '다시 요청하기'와 언제·누가 요청했는지", async () => {
    let current = adminView();
    const calls = stubApi((url, method) => {
      if (url.endsWith(`${CONTRACT_URL}/request`) && method === "POST") {
        current = adminView({ mustSign: true, requestedAt: "2026-12-29T05:00:00.000Z", requestedBy: "master" });
        return json(current);
      }
      if (url.endsWith(CONTRACT_URL)) return json(current);
      return undefined;
    });
    const confirmSpy = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValueOnce(false);
    vi.stubGlobal("confirm", confirmSpy);
    const section = renderSection();
    expect(await within(section).findByText("아직 서명하지 않았어요. '서명 요청하기'를 누르면 공급사가 다음에 들어올 때 서명 창이 떠요.")).toBeTruthy();
    expect(within(section).getAllByText(SUPPLY_CONTRACT_STATUS_LABELS.unsigned)).toHaveLength(2);
    expect(within(section).getByRole("button", { name: "지금 계약서 보기·인쇄" })).toBeTruthy();
    const requestButton = within(section).getByRole("button", { name: "서명 요청하기" });
    fireEvent.click(requestButton);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(String(confirmSpy.mock.calls[0][0])).toContain("봄날농원에 공급 계약서 서명을 요청할까요?");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(requestButton);
    expect(await within(section).findByRole("button", { name: "다시 요청하기" })).toBeTruthy();
    const post = calls.find((call) => call.method === "POST");
    expect(post?.url.endsWith(`${CONTRACT_URL}/request`)).toBe(true);
    expect(post?.body).toEqual({});
    expect(within(section).getByText("2026년 12월 29일 14:00에 서명을 요청했어요 (master). 공급사가 다음에 공급사 센터에 들어오면 서명 창이 떠요.")).toBeTruthy();
    expect(toastMock.success).toHaveBeenCalledWith("계약서 서명을 요청했어요. 공급사가 다음에 들어오면 서명 창이 떠요.");
    // 다시 요청할 때는 확인 글이 '다시'
    fireEvent.click(within(section).getByRole("button", { name: "다시 요청하기" }));
    expect(String(confirmSpy.mock.calls[2][0])).toContain("봄날농원에 공급 계약서 서명을 다시 요청할까요?");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("요청이 거절되면(이미 지금 조건으로 서명 · 409) 알림으로 알려 주고 버튼은 다시 누를 수 있어요", async () => {
    stubApi((url, method) => {
      if (url.endsWith(`${CONTRACT_URL}/request`) && method === "POST") return json("이미 지금 조건으로 서명한 공급사예요.", 409);
      if (url.endsWith(CONTRACT_URL)) return json(adminView({ status: "outdated", signatures: [signatureFixture()] }));
      return undefined;
    });
    vi.stubGlobal("confirm", vi.fn(() => true));
    const section = renderSection();
    expect(await within(section).findByText("서명한 뒤 새 계약서가 나왔어요. '서명 요청하기'를 누르면 새 계약서로 다시 서명하게 돼요.")).toBeTruthy();
    fireEvent.click(within(section).getByRole("button", { name: "서명 요청하기" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("이미 지금 조건으로 서명한 공급사예요."));
    expect(within(section).getByRole("button", { name: "서명 요청하기" })).toHaveProperty("disabled", false);
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("못 읽으면 까닭과 '다시 불러오기'로 다시 읽어요", async () => {
    let reads = 0;
    stubApi((url) => {
      if (!url.endsWith(CONTRACT_URL)) return undefined;
      reads += 1;
      return reads === 1 ? json("공급사를 찾지 못했어요.", 404) : json(adminView({ status: "signed", signatures: [signatureFixture()] }));
    });
    const section = renderSection();
    const alert = await within(section).findByRole("alert");
    expect(alert.textContent).toContain("공급사를 찾지 못했어요.");
    fireEvent.click(within(alert).getByRole("button", { name: "다시 불러오기" }));
    expect(await within(section).findByRole("img", { name: "김봄 서명" })).toBeTruthy();
    expect(reads).toBe(2);
    expect(within(section).queryByRole("alert")).toBeNull();
  });

  it("운영 배포 전(준비 전)이면 요청은 막고 안내 · 지금 계약서는 서명 전 계약서로 볼 수 있어요", async () => {
    const print = stubPrint();
    stubApi((url) => (url.endsWith(CONTRACT_URL) ? json(adminView({ ready: false, mustSign: true })) : undefined));
    const section = renderSection();
    expect(await within(section).findByText("계약서 서명은 운영 배포를 마친 뒤에 쓸 수 있어요. 지금은 계약서 내용만 볼 수 있어요.")).toBeTruthy();
    expect(within(section).getByRole("button", { name: "서명 요청하기" })).toHaveProperty("disabled", true);
    expect(within(section).queryByText(/서명 창이 떠요/)).toBeNull();
    fireEvent.click(within(section).getByRole("button", { name: "지금 계약서 보기·인쇄" }));
    expect(print.open).toHaveBeenCalledWith("blob:contract-1", "_blank");
    const html = await print.html();
    expect(html).toContain(DRAFT_NOTE);
    expect(html).toContain("봄날농원");
  });

  it("새 창이 막혀 있으면 계약서를 파일로 내려받고 알려 줘요", async () => {
    stubPrint(null);
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    stubApi((url) => (url.endsWith(CONTRACT_URL) ? json(adminView({ status: "signed", signatures: [signatureFixture()] })) : undefined));
    const section = renderSection();
    fireEvent.click(await within(section).findByRole("button", { name: "서명한 계약서 보기·인쇄" }));
    expect(downloads).toEqual([`두고푸드_물품공급계약서_${SUPPLY_CONTRACT_VERSION}.html`]);
    expect(document.querySelectorAll("a[download]")).toHaveLength(0);
    expect(toastMock.info).toHaveBeenCalledWith("새 창이 막혀 있어 계약서를 파일로 내려받았어요. 파일을 열어 인쇄하거나 PDF로 저장해 주세요.");
  });

  it("입점 정보 창 맨 아래에 '공급 계약서' 칸이 붙고, 창을 열 때 읽기만 해요", async () => {
    const onboarding: SupplierOnboardingView = {
      supplierName: "봄날농원",
      info: { representative: "김봄", bizType: "도소매", bizItem: "농산물", address: "경기도 시험시 시험로 1", csPhone: "", mobile: "", taxEmail: "", homepage: "" },
      businessNumber: null,
      bank: null,
      docs: {},
      missing: ["businessNumber", "bank"],
      required: true,
      submittedAt: "2026-12-29T01:00:00.000Z",
      updatedAt: "2026-12-29T01:00:00.000Z",
      tourDoneAt: null,
      prefilledAt: null,
      confirmedAt: null
    };
    const calls = stubApi((url) => {
      if (url.endsWith("/api/catalog/admin/suppliers/sup-1/onboarding")) {
        return json({ supplierId: "sup-1", onboarding, invite: { status: "used", email: null, sentAt: null, sentBy: null, expiresAt: null, usedAt: null, username: "spring", sendCount: 1 }, username: "spring", joinEnabled: true });
      }
      if (url.endsWith(CONTRACT_URL)) return json(adminView({ status: "signed", signatures: [signatureFixture()] }));
      return undefined;
    });
    render(<SupplierOnboardingAdminModal supplier={{ id: "sup-1", name: "봄날농원" }} onClose={vi.fn()} />);
    const section = await screen.findByRole("region", { name: "공급 계약서" });
    expect(await within(section).findByText("서명 완료 · 2026년 12월 29일 12:00")).toBeTruthy();
    expect(calls.filter((call) => call.url.endsWith(CONTRACT_URL))).toHaveLength(1);
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });
});
