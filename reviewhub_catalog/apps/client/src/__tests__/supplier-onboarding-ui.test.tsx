// 공급사 입점 시스템(2026-12-17 관리자 요청 · 2026-12-29 가입 링크에서 입점 정보·서류까지): 공급사 계약서 전달 메일 링크로 가입(/supplier/join#t=… 다섯 단계) ·
// 처음 로그인하면 입점 정보(사업자등록증·통장 사본 JPG·PNG 5MB 미만, PDF 안 됨) · 메뉴마다 튜토리얼(2026-12-29 다시 씀 · 오른쪽 아래 '튜토리얼 다시 보기') · 즐겨찾기 추가 버튼.
import React from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupplierDocView, SupplierOnboardingView } from "@repo/shared/supplier-onboarding";
import { SUPPLY_CONTRACT_TITLE, SUPPLY_CONTRACT_VERSION, supplyContractTermRows } from "@repo/shared/supply-contract";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

const auth = vi.hoisted(() => ({
  signIn: vi.fn<(input: { username: string; password: string }) => Promise<{ data: { token: string }; error: null | { status: number } }>>(async () => ({ data: { token: "t" }, error: null })),
  signOut: vi.fn(async () => undefined)
}));
vi.mock("@/lib/auth", () => ({
  getAuthToken: () => "",
  setAuthToken: () => undefined,
  clearAuthToken: () => undefined,
  authClient: {
    useSession: () => ({ data: null, isPending: false, refetch: async () => undefined }),
    signIn: { username: auth.signIn },
    signOut: auth.signOut,
    getSession: async () => ({ data: null })
  }
}));

import { SupplierJoinPage, takeJoinToken } from "@/pages/supplier/SupplierJoinPage";
import { OnboardingForm, SupplierOnboardingCard, SupplierOnboardingGate, onboardingSnoozed } from "@/pages/supplier/supplier-onboarding";
import { BookmarkButton, SUPPLIER_TOUR_STEPS, SupplierStartCard, SupplierTour, TutorialReplayButton, supplierTourSteps, tourDoneHere } from "@/pages/supplier/supplier-tour";
import { SupplierOnboardingAdminModal } from "@/pages/admin/supplier-onboarding-admin";

type Call = { url: string; method: string; body: unknown };
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: data } }), { status, headers: { "Content-Type": "application/json" } });
}
/** 서류 사진 응답: 서버가 사진 내용을 직접 보냄(공개 주소 없음) */
function image(type = "image/jpeg") {
  return new Response(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type }), { status: 200, headers: { "Content-Type": type } });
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

beforeEach(() => {
  try { localStorage.clear(); sessionStorage.clear(); } catch { /* 없음 */ }
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const fn of [toastMock, toastMock.success, toastMock.error, toastMock.warning, auth.signIn, auth.signOut]) fn.mockClear();
  window.history.replaceState(null, "", "/");
  document.body.style.overflow = "";
});

describe("아이디·비밀번호 만들기(/supplier/join)", () => {
  function showJoin() {
    render(
      <MemoryRouter initialEntries={["/supplier/join"]}>
        <Routes>
          <Route path="/supplier/join" element={<SupplierJoinPage />} />
          <Route path="/supplier/home" element={<p>공급사 센터 홈</p>} />
          <Route path="/supplier" element={<p>로그인 화면</p>} />
        </Routes>
      </MemoryRouter>
    );
  }

  it("주소 #t= 의 토큰은 꺼낸 뒤 주소에서 지우고, 새로 고쳐도 이 탭에서 이어져요", () => {
    window.history.replaceState({ keep: 1 }, "", "/supplier/join?from=mail#t=abc.def");
    expect(takeJoinToken()).toBe("abc.def");
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?from=mail");
    expect(window.history.state).toEqual({ keep: 1 });
    // 주소에 없으면 이 탭 기억에서
    expect(takeJoinToken()).toBe("abc.def");
  });

  /** 가입 링크 정보(봄빛농장 · 입점 신청 때 적은 사업자등록번호·대표자는 미리 채움 · 판매수수료형 주 정산) */
  function joinOk(partial: Record<string, unknown> = {}) {
    return {
      status: "ok",
      supplierName: "봄빛농장",
      expiresAt: "2026-12-31T00:00:00.000Z",
      emailHint: "bo••••@example.com",
      suggestion: "bomfarm",
      docs: {},
      prefill: { info: { representative: "김대표", bizType: "", bizItem: "", address: "", csPhone: "", mobile: "", taxEmail: "", homepage: "" }, businessNumber: "1234567891" },
      terms: { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "mon", commissionVatIncluded: true },
      ...partial
    };
  }
  const BANKBOOK = (): SupplierDocView => ({ ...DOC, kind: "bankbook", name: "bankbook.jpg" });
  const field = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
  const setField = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
  const next = () => fireEvent.click(screen.getByRole("button", { name: "다음" }));
  const stepTitle = (name: string) => screen.findByRole("heading", { level: 2, name });
  const photo = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], name, { type: "image/jpeg" });

  /** 서류를 이미 올린 링크로 확인 단계까지(아이디 → 사업자 → 연락처 → 정산 계좌 → 확인) */
  async function walkToReview() {
    await stepTitle("아이디·비밀번호 만들기");
    fireEvent.change(screen.getByLabelText("비밀번호"), { target: { value: "spring2026" } });
    fireEvent.change(screen.getByLabelText("비밀번호 확인"), { target: { value: "spring2026" } });
    next();
    await stepTitle("사업자 정보");
    setField("bizType", "도소매");
    setField("bizItem", "농산물");
    setField("address", "경기도 시험시 시험로 1");
    next();
    await stepTitle("연락처 · 세금계산서");
    setField("csPhone", "1588-0000");
    setField("mobile", "010-1234-5678");
    setField("taxEmail", "tax@example.com");
    next();
    await stepTitle("정산 받을 계좌");
    setField("bankName", "농협은행");
    setField("accountHolder", "봄빛농장");
    setField("accountNumber", "301-0000-0000-01");
    next();
    await stepTitle("확인하고 가입하기");
  }

  it("아이디 → 사업자 정보·사업자등록증 → 연락처·세금계산서 이메일 → 정산 계좌·통장 사본 → 확인까지 다 써야 가입되고, 바로 로그인하지 않고 로그인 화면으로", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
    window.history.replaceState(null, "", "/supplier/join#t=join-token");
    const calls = stubApi((url, method, body) => {
      if (url.endsWith("/api/supplier-join/info")) return json({ join: joinOk() });
      if (url.endsWith("/api/supplier-join/username")) return json({ check: { username: (body as { username: string }).username, available: true, message: null } });
      if (url.endsWith("/api/supplier-join/documents/businessLicense") && method === "POST") return json({ document: DOC }, 201);
      if (url.endsWith("/api/supplier-join/documents/bankbook") && method === "POST") return json({ document: BANKBOOK() }, 201);
      if (url.endsWith("/api/supplier-join") && method === "POST") return json({ username: "bomfarm2", supplierName: "봄빛농장" }, 201);
      return undefined;
    });
    showJoin();
    expect(await screen.findByRole("heading", { level: 1, name: "봄빛농장" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "아이디·비밀번호 만들기" })).toBeTruthy();
    expect(calls[0]).toEqual({ url: expect.stringContaining("/api/supplier-join/info"), method: "POST", body: { token: "join-token" } });
    expect(within(screen.getByRole("list", { name: "가입 단계" })).getAllByRole("listitem")).toHaveLength(5);
    const username = screen.getByLabelText("아이디") as HTMLInputElement;
    expect(username.value).toBe("bomfarm");
    expect(screen.getByText(/12월 31일까지 쓸 수 있어요 · bo••••@example\.com 주소로 보낸 링크예요/)).toBeTruthy();

    // ① 아이디·비밀번호 — 비밀번호 규칙(8자 · 영문+숫자 · 확인이 같아야)은 서버에 묻기 전에 알려 줌
    fireEvent.change(screen.getByLabelText("비밀번호"), { target: { value: "abcdefgh" } });
    fireEvent.change(screen.getByLabelText("비밀번호 확인"), { target: { value: "abcdefgh" } });
    next();
    expect((await screen.findByRole("alert")).textContent).toMatch(/영문과 숫자/);
    fireEvent.change(screen.getByLabelText("비밀번호"), { target: { value: "spring2026" } });
    fireEvent.change(screen.getByLabelText("비밀번호 확인"), { target: { value: "spring2027" } });
    next();
    expect((await screen.findByRole("alert")).textContent).toContain("비밀번호와 확인 칸이 서로 달라요");
    expect(calls.some((call) => call.url.includes("/api/supplier-join/username"))).toBe(false);
    fireEvent.change(username, { target: { value: "BomFarm2" } });
    expect(username.value).toBe("bomfarm2");
    fireEvent.change(screen.getByLabelText("비밀번호 확인"), { target: { value: "spring2026" } });
    next();

    // ② 사업자 정보 — 입점 신청 때 적은 사업자등록번호·대표자는 채워 두고, 빈 칸·사업자등록증이 없으면 넘어가지 않음
    expect(await stepTitle("사업자 정보")).toBeTruthy();
    expect(calls.find((call) => call.url.endsWith("/api/supplier-join/username"))?.body).toEqual({ token: "join-token", username: "bomfarm2" });
    expect(field("businessNumber").value).toBe("123-45-67891");
    expect(field("representative").value).toBe("김대표");
    expect(screen.getByText("봄빛농장", { selector: "b" })).toBeTruthy();
    next();
    await waitFor(() => expect(field("bizType").getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toContain("사업자등록증 사진을 올려 주세요.");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("사업자 정보");
    setField("bizType", "도소매");
    setField("bizItem", "농산물");
    setField("address", "경기도 시험시 시험로 1");
    fireEvent.change(screen.getByLabelText(/^사업자등록증/), { target: { files: [photo("license.jpg")] } });
    expect(await screen.findByText(/license\.jpg · /)).toBeTruthy();
    const license = calls.find((call) => call.url.endsWith("/api/supplier-join/documents/businessLicense"));
    expect(license?.body).toBeInstanceOf(FormData);
    expect((license?.body as FormData).get("token")).toBe("join-token");
    expect(((license?.body as FormData).get("file") as File).name).toBe("license.jpg");
    next();

    // ③ 연락처 · 세금계산서 이메일
    expect(await stepTitle("연락처 · 세금계산서")).toBeTruthy();
    next();
    await waitFor(() => expect(field("taxEmail").getAttribute("aria-invalid")).toBe("true"));
    setField("csPhone", "1588-0000");
    setField("mobile", "010-1234-5678");
    setField("taxEmail", "tax@example.com");
    next();

    // ④ 정산 계좌 + 통장 사본(지난 단계는 위 단계 표시를 눌러 돌아갈 수 있음)
    expect(await stepTitle("정산 받을 계좌")).toBeTruthy();
    expect(field("bankName").value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "3단계 연락처(으)로 돌아가기" }));
    expect(await stepTitle("연락처 · 세금계산서")).toBeTruthy();
    expect(field("taxEmail").value).toBe("tax@example.com");
    next();
    await stepTitle("정산 받을 계좌");
    setField("bankName", "농협은행");
    setField("accountHolder", "봄빛농장");
    setField("accountNumber", "301-0000-0000-01");
    next();
    expect(await screen.findByText("통장 사본 사진을 올려 주세요.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^통장 사본/), { target: { files: [photo("bankbook.jpg")] } });
    expect(await screen.findByText(/bankbook\.jpg · /)).toBeTruthy();
    next();

    // ⑤ 확인 — 적은 내용 · 공급 계약 주요 조건(매주 월요일 100% · 수수료 10% 다음 달 1~3일)
    expect(await stepTitle("확인하고 가입하기")).toBeTruthy();
    expect(screen.getByText("bomfarm2")).toBeTruthy();
    for (const text of ["123-45-67891", "김대표", "도소매 · 농산물", "tax@example.com", "농협은행", "301-0000-0000-01"]) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getAllByText(/license\.jpg|bankbook\.jpg/)).toHaveLength(2);
    expect(screen.getByText("판매수수료형")).toBeTruthy();
    expect(screen.getByText(/매주 월요일, 지난주\(월요일~일요일\) 발주분의 물품 대금 100% \+ 배송비 100%를 보내 드려요/)).toBeTruthy();
    expect(screen.getByText(/총 매출액\(물품 대금, 배송비 제외\)의 10%\(부가세 포함\) · 한 달 치를 모아 다음 달 1~3일에 보내 주세요/)).toBeTruthy();
    expect(screen.getByText(/공급 계약서에 서명/, { selector: ".sjn-next-note b" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "가입하기" }));

    expect(await screen.findByRole("heading", { name: "가입이 끝났어요" })).toBeTruthy();
    const join = calls.find((call) => call.method === "POST" && call.url.endsWith("/api/supplier-join"));
    expect(join?.body).toEqual({
      token: "join-token",
      username: "bomfarm2",
      password: "spring2026",
      businessNumber: "123-45-67891",
      representative: "김대표",
      bizType: "도소매",
      bizItem: "농산물",
      address: "경기도 시험시 시험로 1",
      csPhone: "1588-0000",
      mobile: "010-1234-5678",
      taxEmail: "tax@example.com",
      homepage: "",
      bankName: "농협은행",
      accountNumber: "301-0000-0000-01",
      accountHolder: "봄빛농장"
    });
    const done = screen.getByRole("status");
    expect(done.textContent).toContain("봄빛농장 공급사 센터 아이디는 bomfarm2예요");
    expect(within(done).getByRole("list", { name: "앞으로 할 일" }).textContent).toMatch(/가입.*로그인.*계약서 서명.*튜토리얼/);
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(auth.signOut).toHaveBeenCalled();
    expect(sessionStorage.getItem("doogo:supplier-join-token")).toBeNull();
    expect(localStorage.getItem("doogo:login-tab")).toBe("supplier");
    fireEvent.click(screen.getByRole("button", { name: "로그인하기" }));
    expect(await screen.findByText("로그인 화면")).toBeTruthy();
  });

  it("이미 쓰는 아이디면 '다음'에서 서버가 알려 주고 첫 단계에 그대로 있어요", async () => {
    window.history.replaceState(null, "", "/supplier/join#t=join-token");
    stubApi((url) => {
      if (url.endsWith("/api/supplier-join/info")) return json({ join: joinOk() });
      if (url.endsWith("/api/supplier-join/username")) return json({ check: { username: "bomfarm", available: false, message: "'bomfarm'는 이미 쓰고 있는 아이디예요. 다른 아이디를 정해 주세요." } });
      return undefined;
    });
    showJoin();
    await stepTitle("아이디·비밀번호 만들기");
    fireEvent.change(screen.getByLabelText("비밀번호"), { target: { value: "spring2026" } });
    fireEvent.change(screen.getByLabelText("비밀번호 확인"), { target: { value: "spring2026" } });
    next();
    expect((await screen.findByRole("alert")).textContent).toBe("'bomfarm'는 이미 쓰고 있는 아이디예요. 다른 아이디를 정해 주세요.");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("아이디·비밀번호 만들기");
    expect(screen.queryByRole("heading", { level: 2, name: "사업자 정보" })).toBeNull();
  });

  it("가입하기를 서버가 거절하면 그 글을 보여 주고, 서류가 없다고 하면 그 서류 단계로 돌아가요(이미 올린 서류는 다시 안 올림)", async () => {
    window.history.replaceState(null, "", "/supplier/join#t=join-token");
    let answer: [string, number] = ["가입을 처리하지 못했어요. 잠시 뒤에 다시 해 주세요.", 503];
    const calls = stubApi((url, method) => {
      if (url.endsWith("/api/supplier-join/info")) return json({ join: joinOk({ docs: { businessLicense: DOC, bankbook: BANKBOOK() } }) });
      if (url.endsWith("/api/supplier-join/username")) return json({ check: { username: "bomfarm", available: true, message: null } });
      if (url.endsWith("/api/supplier-join") && method === "POST") return json(answer[0], answer[1]);
      return undefined;
    });
    showJoin();
    await walkToReview();
    expect(calls.some((call) => call.url.includes("/documents/"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "가입하기" }));
    expect((await screen.findByRole("alert")).textContent).toBe("가입을 처리하지 못했어요. 잠시 뒤에 다시 해 주세요.");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("확인하고 가입하기");
    expect(auth.signOut).not.toHaveBeenCalled();

    answer = ["통장 사본 사진을 올려 주세요.", 400];
    fireEvent.click(screen.getByRole("button", { name: "가입하기" }));
    expect(await stepTitle("정산 받을 계좌")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("통장 사본 사진을 올려 주세요.");
    expect(screen.getByText("아직 올리지 않았어요")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "가입이 끝났어요" })).toBeNull();
  });

  it("확인 단계 '공급 계약서 미리 보기': 지금 거래 조건으로 채운 계약서(서명은 로그인한 뒤) · Esc·확인했어요로 닫기", async () => {
    window.history.replaceState(null, "", "/supplier/join#t=join-token");
    const terms = { type: "commission" as const, commissionRate: 10, cycle: "weekly" as const, weekStart: "mon" as const, commissionVatIncluded: true };
    let failOnce = true;
    const calls = stubApi((url, method) => {
      if (url.endsWith("/api/supplier-join/info")) return json({ join: joinOk({ docs: { businessLicense: DOC, bankbook: BANKBOOK() } }) });
      if (url.endsWith("/api/supplier-join/username")) return json({ check: { username: "bomfarm", available: true, message: null } });
      if (url.endsWith("/api/supplier-join/contract") && method === "POST") {
        if (failOnce) {
          failOnce = false;
          return json("계약서를 잠시 불러오지 못했어요.", 503);
        }
        return json({
          contract: {
            version: SUPPLY_CONTRACT_VERSION,
            title: SUPPLY_CONTRACT_TITLE,
            terms,
            rows: supplyContractTermRows(terms),
            parties: {
              company: { name: "(주) 두고홀딩스 (두고푸드)", representative: "", businessNumber: "", address: "" },
              supplier: { name: "봄빛농장", representative: "김대표", businessNumber: "123-45-67891", address: "경기도 시험시 시험로 1" }
            }
          }
        });
      }
      return undefined;
    });
    showJoin();
    await walkToReview();
    const opener = screen.getByRole("button", { name: "공급 계약서 미리 보기" });
    // 누른 버튼에 포커스(크롬처럼) — 창을 닫으면 그 버튼으로 돌아와야 함
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog");
    expect(document.body.style.overflow).toBe("hidden");
    expect((await within(dialog).findByRole("alert")).textContent).toContain("계약서를 잠시 불러오지 못했어요.");
    fireEvent.click(within(dialog).getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByRole("dialog", { name: SUPPLY_CONTRACT_TITLE })).toBeTruthy();
    expect(await within(dialog).findByLabelText("계약서 전문")).toBeTruthy();
    expect(within(dialog).getByText("지금 거래 조건으로 채운 계약서예요. 서명은 가입하고 로그인한 뒤에 해요.")).toBeTruthy();
    expect(calls.filter((call) => call.url.endsWith("/api/supplier-join/contract")).map((call) => call.body)).toEqual([{ token: "join-token" }, { token: "join-token" }]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);

    fireEvent.click(opener);
    const again = await screen.findByRole("dialog");
    fireEvent.click(within(again).getByRole("button", { name: "확인했어요" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("확인하고 가입하기");
  });

  it.each([
    [{ status: "expired" }, "링크 기간이 지났어요"],
    [{ status: "replaced" }, "새 링크를 보내 드렸어요"],
    [{ status: "disabled" }, "지금은 가입할 수 없어요"],
    [{ status: "stopped" }, "거래가 멈춘 공급사예요"]
  ])("멈춘 링크 %o → '%s'", async (join, title) => {
    window.history.replaceState(null, "", "/supplier/join#t=old");
    stubApi((url) => (url.endsWith("/api/supplier-join/info") ? json({ join }) : undefined));
    showJoin();
    expect(await screen.findByRole("heading", { name: title })).toBeTruthy();
    expect(screen.queryByLabelText("비밀번호")).toBeNull();
    expect(screen.getByRole("link", { name: /cs\.doogo@gmail\.com/ }).getAttribute("href")).toBe("mailto:cs.doogo@gmail.com");
  });

  it("이미 가입했으면 아이디와 '로그인하러 가기', 토큰이 없으면 서버에 묻지 않고 '링크를 확인할 수 없어요'", async () => {
    window.history.replaceState(null, "", "/supplier/join#t=used");
    stubApi((url) => (url.endsWith("/api/supplier-join/info") ? json({ join: { status: "used", supplierName: "봄빛농장", username: "bomfarm" } }) : undefined));
    showJoin();
    expect(await screen.findByRole("heading", { name: "이미 가입했어요" })).toBeTruthy();
    expect(screen.getByText("bomfarm")).toBeTruthy();
    expect(screen.getByRole("link", { name: "로그인하러 가기" }).getAttribute("href")).toBe("/supplier");
    cleanup();
    sessionStorage.clear();
    window.history.replaceState(null, "", "/supplier/join");
    const calls = stubApi(() => undefined);
    showJoin();
    expect(await screen.findByRole("heading", { name: "링크를 확인할 수 없어요" })).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

const DOC: SupplierDocView = { kind: "businessLicense", name: "license.jpg", type: "image/jpeg", size: 320_000, uploadedAt: "2026-12-17T01:00:00.000Z" };
function view(partial: Partial<SupplierOnboardingView> = {}): SupplierOnboardingView {
  return {
    supplierName: "봄빛농장",
    info: { representative: "", bizType: "", bizItem: "", address: "", csPhone: "", mobile: "", taxEmail: "", homepage: "" },
    businessNumber: null,
    bank: null,
    docs: {},
    missing: ["businessNumber", "representative", "bizType", "bizItem", "address", "csPhone", "mobile", "taxEmail", "bank", "businessLicense", "bankbook"],
    required: true,
    submittedAt: null,
    updatedAt: null,
    tourDoneAt: null,
    prefilledAt: null,
    confirmedAt: null,
    ...partial
  };
}
function fillAll() {
  const set = (name: string, value: string) => fireEvent.change(document.querySelector(`input[name="${name}"]`) as HTMLInputElement, { target: { value } });
  set("businessNumber", "1234567891");
  set("representative", "김대표");
  set("bizType", "도소매");
  set("bizItem", "농산물");
  set("address", "경기도 시험시 시험로 1");
  set("csPhone", "1588-0000");
  set("mobile", "010-1234-5678");
  set("taxEmail", "tax@example.com");
  set("bankName", "농협은행");
  set("accountHolder", "봄빛농장");
  set("accountNumber", "301-0000-0000-01");
}

describe("입점 정보(처음 로그인)", () => {
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
  });

  it("PDF·큰 파일은 올리지 않고 'JPG·PNG 파일만' 안내, JPG는 고르자마자 올려요", async () => {
    const calls = stubApi((url, method) => {
      if (url.includes("/api/supplier/onboarding/documents/businessLicense") && method === "POST") return json({ document: DOC }, 201);
      return undefined;
    });
    render(<OnboardingForm view={view()} submitLabel="저장하고 시작하기" onSaved={vi.fn()} />);
    expect(screen.getByText(/JPG·PNG/)).toBeTruthy();
    const input = screen.getByLabelText(/^사업자등록증/) as HTMLInputElement;
    expect(input.accept).toContain("image/jpeg");
    expect(input.accept).toContain("image/png");
    expect(input.accept).not.toContain("pdf");

    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "license.pdf", { type: "application/pdf" })] } });
    expect((await screen.findAllByText(/PDF는 올릴 수 없어요\. JPG·PNG 파일만 가능해요/)).length).toBeGreaterThan(0);
    expect(toastMock.error.mock.calls[0][0]).toMatch(/JPG·PNG 파일만 가능해요/);

    const big = new File([new Uint8Array(5 * 1024 * 1024)], "big.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [big] } });
    expect((await screen.findAllByText(/5MB보다 작은 파일만 올릴 수 있어요/)).length).toBeGreaterThan(0);
    expect(calls).toHaveLength(0);

    fireEvent.change(input, { target: { files: [new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "license.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByText(/license\.jpg · /)).toBeTruthy();
    const upload = calls.find((call) => call.method === "POST");
    expect(upload?.url).toContain("/api/supplier/onboarding/documents/businessLicense");
    expect(upload?.body).toBeInstanceOf(FormData);
    expect(((upload?.body as FormData).get("file") as File).name).toBe("license.jpg");
    expect(toastMock.success.mock.calls.at(-1)?.[0]).toBe("사업자등록증을 올렸어요.");
  });

  it("빈 칸·틀린 칸은 저장하지 않고 칸 아래에 알려 주고, 서류 두 장이 없으면 서류 안내", async () => {
    const calls = stubApi(() => undefined);
    const onSaved = vi.fn();
    render(<OnboardingForm view={view()} submitLabel="저장하고 시작하기" onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("button", { name: /저장하고 시작하기/ }));
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(3);
    fillAll();
    fireEvent.change(document.querySelector('input[name="mobile"]') as HTMLInputElement, { target: { value: "02-123-4567" } });
    fireEvent.click(screen.getByRole("button", { name: /저장하고 시작하기/ }));
    const mobile = document.querySelector('input[name="mobile"]') as HTMLInputElement;
    await waitFor(() => expect(mobile.getAttribute("aria-invalid")).toBe("true"));
    fireEvent.change(mobile, { target: { value: "010-1234-5678" } });
    fireEvent.click(screen.getByRole("button", { name: /저장하고 시작하기/ }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("사업자등록증 사진을 올려 주세요. 통장 사본 사진을 올려 주세요."));
    expect(calls).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("다 쓰고 서류가 있으면 PUT /supplier/onboarding 으로 한 번에 저장", async () => {
    const saved = view({ missing: [], submittedAt: "2026-12-17T02:00:00.000Z" });
    const calls = stubApi((url, method) => {
      if (url.includes("/api/supplier/onboarding/documents/")) return image();
      if (url.endsWith("/api/supplier/onboarding") && method === "PUT") return json({ onboarding: saved, changed: ["businessNumber"] });
      return undefined;
    });
    const onSaved = vi.fn();
    render(<OnboardingForm view={view({ docs: { businessLicense: DOC, bankbook: { ...DOC, kind: "bankbook", name: "bank.png", type: "image/png" } } })} submitLabel="저장하고 시작하기" onSaved={onSaved} />);
    fillAll();
    expect((document.querySelector('input[name="businessNumber"]') as HTMLInputElement).value).toBe("123-45-67891");
    fireEvent.click(screen.getByRole("button", { name: /저장하고 시작하기/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved, ["businessNumber"]));
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.body).toMatchObject({ businessNumber: "123-45-67891", representative: "김대표", mobile: "010-1234-5678", taxEmail: "tax@example.com", bankName: "농협은행", accountNumber: "301-0000-0000-01", accountHolder: "봄빛농장", homepage: "" });
    // 이미 올린 서류는 서버에서 사진 내용을 받아 작은 그림(이 화면 안 그림 주소)
    await waitFor(() => expect(document.querySelectorAll(".sob-doc-thumb img")).toHaveLength(2));
    expect(calls.filter((call) => call.method === "GET" && call.url.includes("/api/supplier/onboarding/documents/")).map((call) => call.url.split("/").at(-1)).sort()).toEqual(["bankbook", "businessLicense"]);
  });

  it("내 정보 '통장 사본 보기': 누르자마자 새 창 → 서버가 보낸 사진을 그 창에, 못 받으면 창을 닫고 알림", async () => {
    const win = { location: { href: "about:blank" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockImplementation(() => win as unknown as Window);
    let fail = false;
    stubApi((url) => {
      if (url.endsWith("/api/supplier/onboarding/documents/bankbook")) return fail ? json("통장 사본을(를) 불러오지 못했어요. 잠시 후 다시 열어 주세요.", 502) : image("image/png");
      return undefined;
    });
    try {
      render(<SupplierOnboardingCard view={view({ docs: { bankbook: { ...DOC, kind: "bankbook", name: "bank.png", type: "image/png" } } })} onSaved={vi.fn()} />);
      expect(screen.getByText("사업자등록증 미등록")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "통장 사본 보기" }));
      expect(open).toHaveBeenCalledWith("about:blank", "_blank");
      await waitFor(() => expect(win.location.href).toBe("blob:preview"));
      fail = true;
      fireEvent.click(screen.getByRole("button", { name: "통장 사본 보기" }));
      await waitFor(() => expect(win.close).toHaveBeenCalled());
      expect(toastMock.error).toHaveBeenCalledWith("통장 사본을(를) 불러오지 못했어요. 잠시 후 다시 열어 주세요.");
    } finally {
      open.mockRestore();
    }
  });

  it("입점 축하 메일로 만든 계정은 닫을 수 없고(로그아웃만), 예전 공급사는 '나중에 할게요' → 하루 동안 다시 안 뜸", () => {
    const onSignOut = vi.fn();
    const { unmount } = render(<SupplierOnboardingGate supplierId="sup-1" view={view()} blocking onSaved={vi.fn()} onLater={vi.fn()} onSignOut={onSignOut} />);
    expect(screen.getByRole("dialog", { name: "입점 정보 등록" })).toBeTruthy();
    expect(screen.getByText("두고푸드 입점을 축하드려요 · 처음 한 번만")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /나중에 할게요/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /지금은 로그아웃/ }));
    expect(onSignOut).toHaveBeenCalled();
    unmount();

    const onLater = vi.fn();
    render(<SupplierOnboardingGate supplierId="sup-2" view={view({ required: false })} blocking={false} onSaved={vi.fn()} onLater={onLater} onSignOut={vi.fn()} />);
    expect(screen.getByRole("button", { name: "저장하기" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /나중에 할게요/ }));
    expect(onLater).toHaveBeenCalled();
    expect(onboardingSnoozed("sup-2")).toBe(true);
    expect(onboardingSnoozed("sup-2", Date.now() + 25 * 3_600_000)).toBe(false);
    expect(onboardingSnoozed("sup-1")).toBe(false);
  });
});

/** 튜토리얼 단계 글(제목 + 본문)을 그려 글자로 */
function stepTexts(steps: ReturnType<typeof supplierTourSteps>) {
  const { container, unmount } = render(<div>{steps.map((step) => <section key={step.key} data-key={step.key}><h3>{step.title}</h3><div>{step.body}</div></section>)}</div>);
  const texts = Object.fromEntries([...container.querySelectorAll("section")].map((section) => [section.getAttribute("data-key") ?? "", section.textContent ?? ""]));
  unmount();
  return texts;
}

describe("튜토리얼 · 즐겨찾기", () => {
  it("메뉴마다 한 장 + 정산 받는 방법(기본 계약 조건: 매주 월요일 100% · 판매 수수료 10% 다음 달 1~3일)", () => {
    const steps = supplierTourSteps();
    expect(steps.map((step) => step.key)).toEqual(["welcome", "home", "products", "create", "requests", "salesStatus", "sales", "money", "account", "kakao", "bookmark"]);
    expect(SUPPLIER_TOUR_STEPS.map((step) => step.key)).toEqual(steps.map((step) => step.key));
    const texts = stepTexts(steps);
    expect(texts.welcome).toContain("두고푸드 공급사 센터에 오신 걸 환영해요");
    expect(texts.welcome).toContain("오른쪽 아래 ‘튜토리얼 다시 보기’");
    expect(texts.home).toMatch(/이번 달 판매 금액\(월 매출\).*잘 팔린 상품 TOP 5.*다음 정산일과 금액/);
    expect(texts.products).toMatch(/두고푸드 MD팀이 등록.*‘품절 요청’.*두고푸드에 바로 알림.*바로 품절 처리/);
    expect(texts.create).toMatch(/두고푸드 MD팀이 확인.*문제가 없으면 바로 승인.*두고푸드 도매몰에 상품을 올려/);
    expect(texts.salesStatus).toContain("어떤 상품이 잘 팔리는지");
    expect(texts.money).toContain("정산은 이렇게 받아요");
    expect(texts.money).toContain("매주 월요일, 지난주(월요일~일요일) 발주분의 물품 대금 100% + 배송비 100%를 보내 드려요");
    expect(texts.money).toContain("총 매출액(배송비 제외)의 10%");
    expect(texts.money).toContain("다음 달 1~3일(매월 3일까지)");
    expect(texts.money).toContain("두고푸드 계약 조건");
    expect(texts.account).toContain("서명한 공급 계약서");
    expect(texts.bookmark).toContain("오른쪽 아래 ‘튜토리얼 다시 보기’");
    // 공급사에게 보이는 글이라 주문 프로그램 이름은 쓰지 않음
    const hidden = String.fromCharCode(0xbc1c, 0xc8fc, 0xc624, 0xb77c);
    expect(Object.values(texts).some((text) => text.includes(hidden))).toBe(false);
  });

  it("공급사마다 계약 조건대로: 수수료율·정산 시작 요일이 다르면 그 값, 매입형(도매)은 판매 수수료 없음", () => {
    const custom = stepTexts(supplierTourSteps({ type: "commission", commissionRate: 9.5, cycle: "weekly", weekStart: "tue" }));
    expect(custom.money).toContain("매주 화요일, 지난주(화요일~월요일) 발주분의");
    expect(custom.money).toContain("총 매출액(배송비 제외)의 9.5%");
    const wholesale = stepTexts(supplierTourSteps({ type: "wholesale", cycle: "monthly" }));
    expect(wholesale.money).toContain("매달 1~3일, 지난달 발주분의 물품 대금(공급가 × 판매 수량) + 배송비를 보내 드려요");
    expect(wholesale.money).toContain("판매 수수료는 없어요");
    expect(wholesale.money).not.toContain("%");
    // 이상한 값이면 기본 조건(판매수수료 10% · 매주 월요일)
    expect(stepTexts(supplierTourSteps({ type: "?", commissionRate: "x", cycle: "yearly" })).money).toContain("매주 월요일, 지난주(월요일~일요일) 발주분의");
  });

  it("SupplierTour는 받은 정산 방식으로 '정산은 이렇게 받아요'를 보여 줘요", () => {
    stubApi(() => json({}));
    render(<SupplierTour supplierId="sup-2" settlement={{ type: "wholesale", cycle: "daily" }} onClose={() => undefined} />);
    const dialog = screen.getByRole("dialog");
    for (let i = 0; i < 7; i += 1) fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(dialog).getByRole("heading").textContent).toBe("정산은 이렇게 받아요");
    expect(dialog.textContent).toContain("매일, 그날 발주분의 물품 대금");
    expect(within(dialog).getByRole("button", { name: "튜토리얼 닫기" })).toBeTruthy();
  });

  it("화면 오른쪽 아래 '튜토리얼 다시 보기': 누르면 다시 열고, 떠 있는 동안만 알림을 버튼 위로 올리는 표시", () => {
    const onClick = vi.fn();
    const { unmount } = render(<TutorialReplayButton onClick={onClick} />);
    fireEvent.click(screen.getByRole("button", { name: "튜토리얼 다시 보기" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(document.documentElement.classList.contains("has-tour-fab")).toBe(true);
    unmount();
    expect(document.documentElement.classList.contains("has-tour-fab")).toBe(false);
  });

  it("메뉴마다 한 장씩: 다음·이전·화살표 키, 끝내면 서버에 기록하고 이 기기에도 기억", async () => {
    const calls = stubApi((url, method) => (url.endsWith("/api/supplier/onboarding/tour") && method === "POST" ? json({ tourDoneAt: "2026-12-17T03:00:00.000Z" }) : undefined));
    const onClose = vi.fn();
    render(<SupplierTour supplierId="sup-1" onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(`1 / ${SUPPLIER_TOUR_STEPS.length}`)).toBeTruthy();
    expect(within(dialog).getByRole("heading").textContent).toContain("환영해요");
    fireEvent.click(within(dialog).getByRole("button", { name: "둘러보기" }));
    expect(within(dialog).getByRole("heading").textContent).toBe("대시보드");
    fireEvent.click(within(dialog).getByRole("button", { name: "다음" }));
    expect(within(dialog).getByRole("heading").textContent).toBe("내 상품");
    expect(within(dialog).getByText(/바로 품절 처리/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(within(dialog).getByRole("heading").textContent).toBe("대시보드");
    for (let i = 0; i < SUPPLIER_TOUR_STEPS.length; i += 1) fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(dialog).getByRole("heading").textContent).toBe("꼭 즐겨찾기 해 두세요!");
    // 카카오톡 단톡방 단계도 지나옴
    expect(SUPPLIER_TOUR_STEPS.map((step) => step.key)).toContain("kakao");
    fireEvent.click(within(dialog).getByRole("button", { name: "시작하기" }));
    expect(onClose).toHaveBeenCalledWith(true);
    expect(tourDoneHere("sup-1")).toBe(true);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/api/supplier/onboarding/tour"))).toBe(true));
  });

  it("Esc·건너뛰기도 끝난 것으로 기록(다시 안 뜸)", () => {
    stubApi(() => json({}));
    const onClose = vi.fn();
    render(<SupplierTour supplierId="sup-9" onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledWith(false);
    expect(tourDoneHere("sup-9")).toBe(true);
  });

  it("PC는 Ctrl+D 안내와 주소 복사, '추가했어요'를 누르면 시작 카드에 '즐겨찾기 했어요'", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const onReplay = vi.fn();
    render(<MemoryRouter><SupplierStartCard onReplayTour={onReplay} /></MemoryRouter>);
    expect(screen.getByText("소통은 카카오톡 단톡방에서")).toBeTruthy();
    expect(screen.getByText(/정산 · CS · 세금계산서 · 신규 상품/)).toBeTruthy();
    expect(screen.getByText("상품은 두고푸드가 올려요")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /튜토리얼 다시 보기/ }));
    expect(onReplay).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /즐겨찾기 추가/ }));
    const dialog = screen.getByRole("dialog", { name: "공급사 센터 즐겨찾기 추가" });
    expect(within(dialog).getByText("D")).toBeTruthy();
    expect(within(dialog).getByText(/즐겨찾기 막대가 안 보이면/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /주소 복사/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/supplier`));
    fireEvent.click(within(dialog).getByRole("button", { name: "추가했어요" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("즐겨찾기 했어요")).toBeTruthy();
    expect(localStorage.getItem("doogo:supplier-bookmarked")).toBe("1");
  });

  it("휴대폰은 '홈 화면에 추가' 순서(설치 창을 못 띄우는 브라우저)", () => {
    const original = navigator.userAgent;
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Linux; Android 14; SM-S928N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36", configurable: true });
    try {
      render(<MemoryRouter><BookmarkButton /></MemoryRouter>);
      fireEvent.click(screen.getByRole("button", { name: /즐겨찾기 추가/ }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getAllByText("홈 화면에 추가").length).toBeGreaterThan(0);
      expect(dialog.querySelectorAll(".stour-bm-steps li")).toHaveLength(3);
      expect(within(dialog).getByText(/브라우저 메뉴/)).toBeTruthy();
      expect(within(dialog).queryByText("D")).toBeNull();
      act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      Object.defineProperty(navigator, "userAgent", { value: original, configurable: true });
    }
  });
});

describe("관리자 공급사 관리 → '입점 정보' 창", () => {
  const FILLED = view({
    info: { representative: "김대표", bizType: "도소매", bizItem: "농산물", address: "경기도 시험시 시험로 1", csPhone: "1588-0000", mobile: "010-1234-5678", taxEmail: "tax@example.com", homepage: "https://www.example.com" },
    businessNumber: "123-45-67891",
    bank: { bankName: "농협은행", accountNumber: "301-0000-0000-01", accountHolder: "봄빛농장" },
    docs: { businessLicense: DOC, bankbook: { ...DOC, kind: "bankbook", name: "bank.png", type: "image/png" } },
    missing: [],
    submittedAt: "2026-12-17T02:00:00.000Z",
    updatedAt: "2026-12-17T02:00:00.000Z"
  });

  it("공급사가 낸 정보·계좌·서류 사진(서버가 보낸 사진 내용)과 아이디를 보여 주고, 닫으면 그림 주소를 풀어 줘요", async () => {
    const made: string[] = [];
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, {
      createObjectURL: vi.fn((file: Blob) => { made.push(`blob:doc-${made.length + 1}-${file.type}`); return made.at(-1) as string; }),
      revokeObjectURL: revoke
    }));
    const calls = stubApi((url) => {
      if (url.endsWith("/api/catalog/admin/suppliers/sup-1/onboarding")) return json({ supplierId: "sup-1", onboarding: FILLED, invite: { status: "used", email: "boss@example.com", sentAt: "2026-12-16T01:00:00.000Z", sentBy: "관리자", expiresAt: "2026-12-30T01:00:00.000Z", usedAt: "2026-12-17T01:00:00.000Z", username: "bomfarm", sendCount: 1 }, username: "bomfarm", joinEnabled: true });
      if (url.endsWith("/api/catalog/admin/suppliers/sup-1/documents/businessLicense")) return image("image/jpeg");
      if (url.endsWith("/api/catalog/admin/suppliers/sup-1/documents/bankbook")) return image("image/png");
      return undefined;
    });
    const { unmount } = render(<SupplierOnboardingAdminModal supplier={{ id: "sup-1", name: "봄빛농장" }} onClose={vi.fn()} />);
    expect(await screen.findByText("공급사 센터 아이디 bomfarm")).toBeTruthy();
    expect(screen.getByText("123-45-67891")).toBeTruthy();
    expect(screen.getByText("tax@example.com")).toBeTruthy();
    expect(screen.getByText("농협은행 301-0000-0000-01 · 예금주 봄빛농장")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /공급사 계약서 전달|계약서 다시 전달/ })).toBeNull();
    await waitFor(() => expect((screen.getByAltText("사업자등록증") as HTMLImageElement).getAttribute("src")).toMatch(/^blob:doc-\d-image\/jpeg$/));
    await waitFor(() => expect((screen.getByAltText("통장 사본") as HTMLImageElement).getAttribute("src")).toMatch(/^blob:doc-\d-image\/png$/));
    expect(calls.filter((call) => call.url.includes("/documents/"))).toHaveLength(2);
    // 크게 보기도 같은 그림 주소(공개 주소 없음)
    expect(screen.getByRole("link", { name: "통장 사본 크게 보기" }).getAttribute("href")).toMatch(/^blob:doc-/);
    unmount();
    expect(revoke.mock.calls.map(([url]) => url).sort()).toEqual([...made].sort());
  });

  it("아직 아이디가 없으면 '공급사 계약서 전달' → 링크 복사, 비어 있는 칸은 '빠진 칸'", async () => {
    let invite = { status: "none", email: null as string | null, sentAt: null as string | null, sentBy: null, expiresAt: null as string | null, usedAt: null, username: null, sendCount: 0 };
    const calls = stubApi((url, method) => {
      if (url.endsWith("/api/catalog/admin/suppliers/sup-2/onboarding")) return json({ supplierId: "sup-2", onboarding: view({ required: false }), invite, username: null, joinEnabled: true });
      if (url.endsWith("/api/catalog/admin/suppliers/sup-2/invite") && method === "POST") {
        invite = { ...invite, status: "sent", email: "new@example.com", sentAt: "2026-12-17T04:00:00.000Z", expiresAt: "2026-12-31T04:00:00.000Z", sendCount: 1 };
        return json({ invite, link: "https://doogofood.site/supplier/join#t=fresh", mail: "sent" });
      }
      return undefined;
    });
    const onChanged = vi.fn();
    render(<SupplierOnboardingAdminModal supplier={{ id: "sup-2", name: "새농장", email: "new@example.com" }} onClose={vi.fn()} onChanged={onChanged} />);
    expect(await screen.findByText("아직 공급사 센터 아이디가 없어요")).toBeTruthy();
    expect(screen.getByText(/빠진 칸: 사업자등록번호/)).toBeTruthy();
    expect(screen.getAllByText("미등록").length).toBeGreaterThan(5);
    expect(screen.getAllByText(/아직 안 올림/)).toHaveLength(2);
    expect(screen.getByText(/공급사 계약서 전달 · 보내지 않음/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "공급사 계약서 전달" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ email: "new@example.com" });
    expect(toastMock.success).toHaveBeenCalledWith("공급사 계약서를 메일로 전달했어요(new@example.com).");
    expect(await screen.findByRole("button", { name: /계약서 다시 전달\(새 링크\)/ })).toBeTruthy();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: /링크 복사/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://doogofood.site/supplier/join#t=fresh"));
  });

  it("서버가 링크를 만들 수 없으면 버튼을 막고 직접 계정을 만들라고 안내", async () => {
    stubApi((url) => (url.endsWith("/onboarding") ? json({ supplierId: "sup-3", onboarding: view(), invite: { status: "none", email: null, sentAt: null, sentBy: null, expiresAt: null, usedAt: null, username: null, sendCount: 0 }, username: null, joinEnabled: false }) : undefined));
    render(<SupplierOnboardingAdminModal supplier={{ id: "sup-3", name: "다른농장" }} onClose={vi.fn()} />);
    const button = await screen.findByRole("button", { name: "공급사 계약서 전달" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/직접 만들어 주세요/)).toBeTruthy();
  });
});
