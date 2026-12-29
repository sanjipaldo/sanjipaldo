// 두고푸드 물품 공급 계약서(2026-12-29 관리자 요청): 입점을 마친 공급사가 처음 로그인하면 입점 정보 다음에
// 계약서 서명 창이 뜹니다 — 마우스·손가락으로 그리거나 이름 입력으로 서명 + 동의 문구를 직접 타이핑해야 입점이 마무리돼요.
import React from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SUPPLY_CONTRACT_AGREE_PHRASE,
  SUPPLY_CONTRACT_COMPANY,
  SUPPLY_CONTRACT_STATUS_LABELS,
  SUPPLY_CONTRACT_TITLE,
  SUPPLY_CONTRACT_VERSION,
  cleanContractParties,
  supplyContractTermRows,
  supplyContractTermsOf,
  type SupplyContractStatus,
  type SupplyContractSummary,
  type SupplyContractView
} from "@repo/shared/supply-contract";
import type { SupplierDocView, SupplierOnboardingView } from "@repo/shared/supplier-onboarding";
import type { SupplierProfile } from "@/pages/supplier/supplier-api";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));
vi.mock("@/lib/auth", () => ({
  getAuthToken: () => "",
  setAuthToken: () => undefined,
  clearAuthToken: () => undefined,
  authClient: {
    useSession: () => ({ data: { user: { id: "u-sup", emailVerified: true } }, isPending: false, refetch: async () => undefined }),
    signOut: async () => undefined,
    getSession: async () => ({ data: null })
  }
}));

import { SupplyContractGate, nameWithAnd } from "@/pages/supplier/supplier-contract-sign";
import { SupplierOnboardingGate } from "@/pages/supplier/supplier-onboarding";
import { SupplierCenterRoute } from "@/pages/supplier/SupplierCenter";
import { CONTRACT_CARD_STATUS_LABELS, SupplierContractCard, contractCardDateText } from "@/pages/supplier/supplier-contract-card";

type Call = { path: string; method: string; body: unknown };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: data } }), { status, headers: { "Content-Type": "application/json" } });
}

/** apiFetch를 주소마다 흉내(부른 것은 calls에 남김) */
function stubApi(handler: (path: string, method: string, body: unknown) => Response | undefined) {
  const calls: Call[] = [];
  apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = init?.body ?? null;
    const body = typeof raw === "string" ? JSON.parse(raw) : raw;
    calls.push({ path, method, body });
    return handler(path, method, body) ?? json("없는 주소", 404);
  });
  return calls;
}

function contractView(partial: Partial<SupplyContractView> = {}): SupplyContractView {
  const terms = supplyContractTermsOf({ type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "mon" });
  return {
    ready: true,
    version: SUPPLY_CONTRACT_VERSION,
    title: SUPPLY_CONTRACT_TITLE,
    terms,
    rows: supplyContractTermRows(terms),
    parties: cleanContractParties({ supplier: { name: "봄날농원", representative: "김봄" } }),
    contentHash: "h1",
    status: "unsigned",
    mustSign: true,
    requestedAt: null,
    signature: null,
    ...partial
  };
}

function signedView(): SupplyContractView {
  const base = contractView();
  return {
    ...base,
    status: "signed",
    mustSign: false,
    signature: {
      id: "sig1",
      version: base.version,
      contentHash: base.contentHash,
      signerName: "김봄",
      signerTitle: null,
      signatureType: "typed",
      signatureImage: null,
      signatureText: "김봄",
      agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE,
      signedAt: "2026-12-29T03:00:00.000Z",
      accountUsername: "spring",
      terms: base.terms,
      rows: base.rows,
      parties: base.parties
    }
  };
}

/** 가입 링크(/supplier/join)에서 정보·서류를 모두 낸 공급사 — 첫 로그인에 '입점 정보 확인'(2026-12-29) */
const JOIN_DOCS: Partial<Record<"businessLicense" | "bankbook", SupplierDocView>> = {
  businessLicense: { kind: "businessLicense", name: "license.jpg", type: "image/jpeg", size: 320_000, uploadedAt: "2026-12-29T01:00:00.000Z" },
  bankbook: { kind: "bankbook", name: "bankbook.jpg", type: "image/jpeg", size: 210_000, uploadedAt: "2026-12-29T01:00:00.000Z" }
};
const PREFILLED: Partial<SupplierOnboardingView> = {
  info: { representative: "김봄", bizType: "도소매", bizItem: "농산물", address: "경기도 시험시 시험로 1", csPhone: "1588-0000", mobile: "010-1234-5678", taxEmail: "tax@example.com", homepage: "" },
  businessNumber: "123-45-67891",
  bank: { bankName: "농협은행", accountNumber: "301-0000-0000-01", accountHolder: "봄날농원" },
  docs: JOIN_DOCS,
  missing: [],
  submittedAt: "2026-12-29T01:00:00.000Z",
  updatedAt: "2026-12-29T01:00:00.000Z",
  prefilledAt: "2026-12-29T01:00:00.000Z",
  confirmedAt: null
};

function renderGate(props: { onDone?: (view: SupplyContractView) => void; onSignOut?: () => void; initialStatus?: SupplyContractStatus } = {}) {
  const onDone = props.onDone ?? vi.fn();
  const onSignOut = props.onSignOut ?? vi.fn();
  render(<SupplyContractGate supplierName="봄날농원" initialStatus={props.initialStatus} onDone={onDone} onSignOut={onSignOut} />);
  return { onDone, onSignOut };
}

/** 사람처럼 한 글자씩(붙여넣기 없이) 입력한 결과 */
function typePhrase(value: string) {
  fireEvent.change(screen.getByPlaceholderText("여기에 직접 입력해 주세요"), { target: { value } });
}

const PNG_DATA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** happy-dom에는 캔버스 그림이 없어 서명 칸이 그릴 수 있게 흉내 */
function stubCanvas(dataUrl = PNG_DATA) {
  const context = {
    setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), fill: vi.fn(),
    lineCap: "", lineJoin: "", lineWidth: 0, strokeStyle: "", fillStyle: ""
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(() => dataUrl);
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ left: 0, top: 0, right: 300, bottom: 150, width: 300, height: 150, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect);
  return context;
}

/** 서명 칸에 한 획 긋기(마우스 왼쪽 버튼) */
function drawStroke(canvas: HTMLElement, points: Array<[number, number]>, pointerId = 1) {
  (canvas as HTMLElement & { setPointerCapture: (id: number) => void }).setPointerCapture = () => undefined;
  const [first, ...rest] = points;
  act(() => { fireEvent.pointerDown(canvas, { pointerId, pointerType: "mouse", button: 0, clientX: first[0], clientY: first[1] }); });
  for (const [x, y] of rest) act(() => { fireEvent.pointerMove(canvas, { pointerId, pointerType: "mouse", clientX: x, clientY: y }); });
  const last = points[points.length - 1];
  act(() => { fireEvent.pointerUp(canvas, { pointerId, pointerType: "mouse", clientX: last[0], clientY: last[1] }); });
}

beforeEach(() => {
  try { localStorage.clear(); sessionStorage.clear(); } catch { /* 없음 */ }
});
afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.info.mockClear();
  vi.restoreAllMocks();
  document.body.style.overflow = "";
});

describe("공급 계약서 서명 창(입점 마무리)", () => {
  it("닫을 수 없는 창에 계약서 전문·② 공급 계약서 서명 단계가 보이고, 로그아웃만 할 수 있어요", async () => {
    stubApi((path) => (path === "/supplier/contract" ? json(contractView()) : undefined));
    const { onSignOut, onDone } = renderGate();
    const dialog = screen.getByRole("dialog", { name: "두고푸드 물품 공급 계약서" });
    expect(document.body.style.overflow).toBe("hidden");
    expect(within(dialog).getByText("마지막 단계 · 공급 계약서 서명")).toBeTruthy();
    const steps = within(dialog).getByRole("list", { name: "입점 마무리 단계" });
    expect(within(steps).getByText("공급 계약서 서명").closest("li")?.getAttribute("aria-current")).toBe("step");
    expect(within(steps).getByText("(마침)")).toBeTruthy();
    expect(await within(dialog).findByRole("region", { name: "계약서 전문" })).toBeTruthy();
    expect(within(dialog).getByRole("article", { name: SUPPLY_CONTRACT_TITLE })).toBeTruthy();
    expect(within(dialog).getByText("[별표] 거래 조건표")).toBeTruthy();
    // 안내 글은 업체 이름 받침에 맞춰 '과'(예전 "봄날농원와(과)")
    expect(dialog.querySelector(".sob-head p")?.textContent).toContain(`봄날농원과 ${SUPPLY_CONTRACT_COMPANY}가 맺는 공급 계약서예요.`);
    expect(dialog.textContent).not.toContain("와(과)");
    // 대표자 이름이 서명하는 분 이름에 미리 들어감
    expect((within(dialog).getByLabelText("서명하는 분 이름") as HTMLInputElement).value).toBe("김봄");
    expect(within(dialog).queryByRole("button", { name: /닫기/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "지금은 로그아웃" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("동의 문구 칸은 붙여넣기·끌어다 놓기를 막고 안내해요", async () => {
    stubApi((path) => (path === "/supplier/contract" ? json(contractView()) : undefined));
    renderGate();
    const input = await screen.findByPlaceholderText("여기에 직접 입력해 주세요");
    const pasted = fireEvent.paste(input, { clipboardData: { getData: () => SUPPLY_CONTRACT_AGREE_PHRASE } });
    expect(pasted).toBe(false); // preventDefault
    expect(screen.getByText("붙여넣기는 안 돼요. 한 글자씩 직접 입력해 주세요.")).toBeTruthy();
    expect(fireEvent.drop(input)).toBe(false);
    expect((input as HTMLInputElement).value).toBe("");
    // 띄어쓰기·끝 마침표는 상관없음
    typePhrase(" 이 공급사  계약서에 동의하였습니다. ");
    expect(screen.getByText("동의 문구가 맞아요")).toBeTruthy();
  });

  it("동의 문구가 다르면 서명을 보내지 않고 알려 줘요", async () => {
    const calls = stubApi((path) => (path === "/supplier/contract" ? json(contractView()) : undefined));
    renderGate();
    fireEvent.click(await screen.findByRole("radio", { name: /이름 입력/ }));
    typePhrase("계약서에 동의합니다");
    fireEvent.click(screen.getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    expect((await screen.findByRole("alert")).textContent).toContain(`동의 문구 '${SUPPLY_CONTRACT_AGREE_PHRASE}'를 그대로 입력해 주세요.`);
    expect(calls.some((call) => call.path === "/supplier/contract/sign")).toBe(false);
    expect(document.activeElement).toBe(screen.getByPlaceholderText("여기에 직접 입력해 주세요"));
  });

  it("이름 입력으로 서명하면 그 이름·동의 문구·계약서 버전과 지문을 보내고 입점을 마쳐요", async () => {
    const signed = signedView();
    const calls = stubApi((path, method) => {
      if (path === "/supplier/contract") return json(contractView());
      if (path === "/supplier/contract/sign" && method === "POST") return json({ contract: signed });
      return undefined;
    });
    const { onDone } = renderGate();
    fireEvent.click(await screen.findByRole("radio", { name: /이름 입력/ }));
    fireEvent.change(screen.getByLabelText("서명하는 분 이름"), { target: { value: "  김  봄 " } });
    fireEvent.change(screen.getByLabelText(/직위/), { target: { value: "대표" } });
    expect(screen.getByText("김 봄")).toBeTruthy(); // 서명 미리 보기
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(screen.getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(signed));
    const post = calls.find((call) => call.path === "/supplier/contract/sign");
    expect(post?.method).toBe("POST");
    expect(post?.body).toEqual({
      version: SUPPLY_CONTRACT_VERSION,
      contentHash: "h1",
      signerName: "김 봄",
      signerTitle: "대표",
      signatureType: "typed",
      signatureImage: null,
      agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE
    });
    expect(toastMock.success).toHaveBeenCalledWith("공급 계약서 서명을 마쳤어요. 두고푸드 입점을 환영해요!");
  });

  it("그사이 계약서가 바뀌었다고 하면(409) 계약서를 다시 읽고, 동의 문구를 다시 받아요", async () => {
    let contractReads = 0;
    stubApi((path, method) => {
      if (path === "/supplier/contract") {
        contractReads += 1;
        return json(contractView({ contentHash: contractReads === 1 ? "h1" : "h2" }));
      }
      if (path === "/supplier/contract/sign" && method === "POST") return json("계약 조건이 바뀌었어요. 계약서를 다시 확인한 뒤 서명해 주세요.", 409);
      return undefined;
    });
    const { onDone } = renderGate();
    fireEvent.click(await screen.findByRole("radio", { name: /이름 입력/ }));
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(screen.getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("계약 조건이 바뀌었어요");
    await waitFor(() => expect(contractReads).toBe(2));
    expect((screen.getByPlaceholderText("여기에 직접 입력해 주세요") as HTMLInputElement).value).toBe("");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("마우스·손가락으로 그린 서명은 PNG 그림으로 보내요", async () => {
    stubCanvas();
    const signed = signedView();
    const calls = stubApi((path, method) => {
      if (path === "/supplier/contract") return json(contractView());
      if (path === "/supplier/contract/sign" && method === "POST") return json({ contract: signed });
      return undefined;
    });
    const { onDone } = renderGate();
    const canvas = await screen.findByRole("img", { name: /서명 칸/ });
    expect(screen.getByRole("button", { name: /지우고 다시 쓰기/ })).toHaveProperty("disabled", true);
    drawStroke(canvas, [[20, 70], [60, 40], [110, 90], [160, 50], [220, 80]]);
    expect(screen.getByRole("button", { name: /지우고 다시 쓰기/ })).toHaveProperty("disabled", false);
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(screen.getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(signed));
    const post = calls.find((call) => call.path === "/supplier/contract/sign");
    expect(post?.body).toMatchObject({ signatureType: "draw", signatureImage: PNG_DATA, signerName: "김봄", signerTitle: null });
  });

  it("점 하나처럼 너무 짧게 그리면 서명으로 받지 않아요", async () => {
    stubCanvas();
    const calls = stubApi((path) => (path === "/supplier/contract" ? json(contractView()) : undefined));
    renderGate();
    const canvas = await screen.findByRole("img", { name: /서명 칸/ });
    drawStroke(canvas, [[40, 40], [48, 44]]);
    expect(screen.getByText("조금 더 크게, 이름 전체를 서명해 주세요.")).toBeTruthy();
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(screen.getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("서명 칸에 마우스나 손가락으로 서명해 주세요.");
    expect(calls.some((call) => call.path === "/supplier/contract/sign")).toBe(false);
    // 지우면 다시 처음 안내
    fireEvent.click(screen.getByRole("button", { name: /지우고 다시 쓰기/ }));
    expect(screen.getByText("마우스·손가락·펜 모두 돼요. 칸 안에 크게 써 주세요.")).toBeTruthy();
  });

  it("서버가 서명할 필요가 없다고 하면(mustSign=false) 창을 바로 닫아요", async () => {
    const view = signedView();
    stubApi((path) => (path === "/supplier/contract" ? json(view) : undefined));
    const { onDone } = renderGate();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(view));
  });

  it("거래 조건이 바뀌어 다시 서명할 때는 단계 대신 '다시 서명하기'예요", async () => {
    stubApi((path, method) => {
      if (path === "/supplier/contract") return json(contractView({ status: "terms_changed" }));
      if (path === "/supplier/contract/sign" && method === "POST") return json({ contract: signedView() });
      return undefined;
    });
    const { onDone } = renderGate({ initialStatus: "terms_changed" });
    expect(screen.getByText("거래 조건이 바뀌었어요 · 다시 서명해 주세요")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "입점 마무리 단계" })).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: /이름 입력/ }));
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(screen.getByRole("button", { name: /다시 서명하기/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(toastMock.success).toHaveBeenCalledWith("바뀐 계약서에 다시 서명했어요. 고마워요!");
  });

  it("계약서를 못 읽으면 '다시 불러오기'로 다시 읽어요", async () => {
    let reads = 0;
    stubApi((path) => {
      if (path !== "/supplier/contract") return undefined;
      reads += 1;
      return reads === 1 ? json("계약서를 불러오지 못했어요.", 500) : json(contractView());
    });
    renderGate();
    fireEvent.click(await screen.findByRole("button", { name: /다시 불러오기/ }));
    expect(await screen.findByRole("region", { name: "계약서 전문" })).toBeTruthy();
    expect(reads).toBe(2);
  });
});

describe("입점 정보 창 → 계약서 서명 단계", () => {
  function onboarding(partial: Partial<SupplierOnboardingView> = {}): SupplierOnboardingView {
    return {
      supplierName: "봄날농원",
      info: { representative: "", bizType: "", bizItem: "", address: "", csPhone: "", mobile: "", taxEmail: "", homepage: "" },
      businessNumber: null,
      bank: null,
      docs: {},
      missing: ["businessNumber", "representative"],
      required: true,
      submittedAt: null,
      updatedAt: null,
      tourDoneAt: null,
      prefilledAt: null,
      confirmedAt: null,
      ...partial
    };
  }

  it("계약서 서명이 남았으면 ① 입점 정보 등록 단계와 '저장하고 다음 단계로'가 보여요", () => {
    stubApi(() => undefined);
    render(<SupplierOnboardingGate supplierId="s1" view={onboarding()} blocking contractNext onSaved={() => undefined} onLater={() => undefined} onSignOut={() => undefined} />);
    const steps = screen.getByRole("list", { name: "입점 마무리 단계" });
    expect(within(steps).getByText("입점 정보 등록").closest("li")?.getAttribute("aria-current")).toBe("step");
    expect(screen.getByRole("button", { name: /저장하고 다음 단계로/ })).toBeTruthy();
  });

  it("계약서 서명이 없으면 예전처럼 단계 없이 '저장하고 시작하기'예요", () => {
    stubApi(() => undefined);
    render(<SupplierOnboardingGate supplierId="s1" view={onboarding()} blocking onSaved={() => undefined} onLater={() => undefined} onSignOut={() => undefined} />);
    expect(screen.queryByRole("list", { name: "입점 마무리 단계" })).toBeNull();
    expect(screen.getByRole("button", { name: /저장하고 시작하기/ })).toBeTruthy();
  });

  it("가입 링크로 정보를 낸 공급사는 '입점 정보 확인' — 칸이 채워져 있고 닫을 수 없으며, '정보가 맞아요'를 누르면 저장(확인)돼요", async () => {
    const view = onboarding(PREFILLED);
    const confirmed: SupplierOnboardingView = { ...view, confirmedAt: "2026-12-29T02:00:00.000Z" };
    const calls = stubApi((path, method) => (path === "/supplier/onboarding" && method === "PUT" ? json({ onboarding: confirmed, changed: [] }) : undefined));
    const onSaved = vi.fn();
    const onSignOut = vi.fn();
    render(<SupplierOnboardingGate supplierId="s1" view={view} blocking={false} contractNext confirm onSaved={onSaved} onLater={() => undefined} onSignOut={onSignOut} />);
    const dialog = screen.getByRole("dialog", { name: "입점 정보 확인" });
    expect(within(dialog).getByText("가입을 마쳤어요 · 마지막 확인")).toBeTruthy();
    // 칸이 모두 차 있어 첫 칸 대신 제목에 포커스(휴대폰 자판이 바로 올라오지 않게)
    expect(document.activeElement).toBe(within(dialog).getByRole("heading", { name: "입점 정보 확인" }));
    const steps = within(dialog).getByRole("list", { name: "입점 마무리 단계" });
    expect(within(steps).getByText("입점 정보 확인").closest("li")?.getAttribute("aria-current")).toBe("step");
    const value = (name: string) => (dialog.querySelector(`input[name="${name}"]`) as HTMLInputElement).value;
    expect(value("businessNumber")).toBe("123-45-67891");
    expect(value("taxEmail")).toBe("tax@example.com");
    expect(value("bankName")).toBe("농협은행");
    expect(value("accountNumber")).toBe("301-0000-0000-01");
    // 닫을 수 없음 — '나중에 하기' 없이 로그아웃만
    expect(within(dialog).queryByRole("button", { name: /나중에 할게요/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: /지금은 로그아웃/ }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: /정보가 맞아요 · 계약서 서명하기/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(confirmed));
    const put = calls.find((call) => call.path === "/supplier/onboarding" && call.method === "PUT");
    expect(put?.body).toMatchObject({ businessNumber: "123-45-67891", representative: "김봄", taxEmail: "tax@example.com", bankName: "농협은행", accountNumber: "301-0000-0000-01", accountHolder: "봄날농원" });
    expect(toastMock.success).toHaveBeenCalledWith("정보를 확인했어요. 이제 공급 계약서에 서명해 주세요.");
  });

  it("확인 창인데 계약서 서명이 없으면 단계 없이 '정보가 맞아요 · 시작하기'예요", () => {
    stubApi(() => undefined);
    render(<SupplierOnboardingGate supplierId="s1" view={onboarding(PREFILLED)} blocking confirm onSaved={() => undefined} onLater={() => undefined} onSignOut={() => undefined} />);
    expect(screen.queryByRole("list", { name: "입점 마무리 단계" })).toBeNull();
    expect(screen.getByRole("button", { name: /정보가 맞아요 · 시작하기/ })).toBeTruthy();
  });
});

describe("공급사 센터에서", () => {
  const profileBase = {
    supplier: { id: "s1", name: "봄날농원", representative: "김봄", phone: null, email: null, address: null, businessNumber: null },
    account: { id: "a1", username: "spring", isActive: true, commissionRate: 10, settlementCycle: "weekly", lastLoginAt: null, createdAt: "2026-11-20T00:00:00.000Z" },
    settlement: { type: "commission", commissionRate: 10, cycle: "weekly" },
    onboarding: {
      supplierName: "봄날농원",
      info: { representative: "김봄", bizType: "도소매", bizItem: "농산물", address: "경기도 시험시 시험로 1", csPhone: "", mobile: "", taxEmail: "", homepage: "" },
      businessNumber: null,
      bank: null,
      docs: {},
      missing: [],
      required: true,
      submittedAt: "2026-12-29T01:00:00.000Z",
      updatedAt: "2026-12-29T01:00:00.000Z",
      tourDoneAt: null
    }
  };
  const mustSignSummary = { ready: true, status: "unsigned", mustSign: true, version: SUPPLY_CONTRACT_VERSION, signedAt: null, requestedAt: null };

  function renderCenter() {
    return render(
      <MemoryRouter initialEntries={["/supplier/account"]}>
        <Routes>
          <Route path="/supplier/:section" element={<SupplierCenterRoute />} />
          <Route path="/supplier" element={<div>공급사 로그인</div>} />
        </Routes>
      </MemoryRouter>
    );
  }

  it("입점 정보를 마쳤고 계약서 서명이 남았으면 계약서 창이 뜨고, 서명한 뒤에야 튜토리얼이 시작돼요", async () => {
    const calls = stubApi((path, method) => {
      if (path === "/supplier/me") return json({ ...profileBase, contract: mustSignSummary });
      if (path === "/supplier/requests") return json({ requests: [] });
      if (path === "/supplier/contract") return json(contractView());
      if (path === "/supplier/contract/sign" && method === "POST") return json({ contract: signedView() });
      return undefined;
    });
    renderCenter();
    // 계약서 창은 처음 열 때 불러옴 — 그동안 같은 이름의 '불러오는 중' 창
    expect(await screen.findByRole("dialog", { name: "두고푸드 물품 공급 계약서" }, { timeout: 3000 })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "계약서 전문" }, { timeout: 3000 })).toBeTruthy();
    const dialog = screen.getByRole("dialog", { name: "두고푸드 물품 공급 계약서" });
    // 계약서 창이 떠 있는 동안 둘러보기는 기다림
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByText("두고푸드 공급사 센터에 오신 걸 환영해요")).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: /이름 입력/ }));
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(within(dialog).getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "두고푸드 물품 공급 계약서" })).toBeNull());
    expect(calls.filter((call) => call.path === "/supplier/contract/sign")).toHaveLength(1);
    expect(await screen.findByText("두고푸드 공급사 센터에 오신 걸 환영해요", undefined, { timeout: 3000 })).toBeTruthy();
  });

  it("가입 링크로 정보를 낸 공급사의 첫 로그인: ① 입점 정보 확인 → ② 계약서 서명 → 튜토리얼이 꼭 열려요", async () => {
    const prefilled = { ...profileBase.onboarding, ...PREFILLED, tourDoneAt: null };
    const confirmed = { ...prefilled, confirmedAt: "2026-12-29T02:00:00.000Z" };
    const calls = stubApi((path, method) => {
      if (path === "/supplier/me") return json({ ...profileBase, onboarding: prefilled, contract: mustSignSummary });
      if (path === "/supplier/requests") return json({ requests: [] });
      if (path === "/supplier/onboarding" && method === "PUT") return json({ onboarding: confirmed, changed: [] });
      if (path === "/supplier/contract") return json(contractView());
      if (path === "/supplier/contract/sign" && method === "POST") return json({ contract: signedView() });
      return undefined;
    });
    renderCenter();
    const confirmDialog = await screen.findByRole("dialog", { name: "입점 정보 확인" }, { timeout: 3000 });
    // 확인 전에는 계약서 창도 튜토리얼도 없음 · 오른쪽 아래 '튜토리얼 다시 보기'도 숨김
    expect(screen.queryByRole("dialog", { name: "두고푸드 물품 공급 계약서" })).toBeNull();
    expect(document.querySelector(".stour-fab")).toBeNull();
    expect(calls.some((call) => call.path === "/supplier/contract")).toBe(false);
    fireEvent.click(within(confirmDialog).getByRole("button", { name: /정보가 맞아요 · 계약서 서명하기/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "입점 정보 확인" })).toBeNull());
    expect(await screen.findByRole("region", { name: "계약서 전문" }, { timeout: 3000 })).toBeTruthy();
    const dialog = screen.getByRole("dialog", { name: "두고푸드 물품 공급 계약서" });
    const steps = within(dialog).getByRole("list", { name: "입점 마무리 단계" });
    expect(within(steps).getByText("입점 정보 확인")).toBeTruthy();
    expect(within(steps).getByText("공급 계약서 서명").closest("li")?.getAttribute("aria-current")).toBe("step");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByText("두고푸드 공급사 센터에 오신 걸 환영해요")).toBeNull();
    expect(document.querySelector(".stour-fab")).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: /이름 입력/ }));
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(within(dialog).getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "두고푸드 물품 공급 계약서" })).toBeNull());
    expect(await screen.findByText("두고푸드 공급사 센터에 오신 걸 환영해요", undefined, { timeout: 3000 })).toBeTruthy();
    // 튜토리얼이 떠 있는 동안도 숨김
    expect(document.querySelector(".stour-fab")).toBeNull();
  });

  it("예전에 둘러본 공급사도 계약서에 처음 서명하면(최종 입점) 튜토리얼이 꼭 열려요", async () => {
    stubApi((path, method) => {
      if (path === "/supplier/me") return json({ ...profileBase, onboarding: { ...profileBase.onboarding, tourDoneAt: "2026-12-20T02:00:00.000Z" }, contract: mustSignSummary });
      if (path === "/supplier/requests") return json({ requests: [] });
      if (path === "/supplier/contract") return json(contractView());
      if (path === "/supplier/contract/sign" && method === "POST") return json({ contract: signedView() });
      return undefined;
    });
    renderCenter();
    expect(await screen.findByRole("region", { name: "계약서 전문" }, { timeout: 3000 })).toBeTruthy();
    const dialog = screen.getByRole("dialog", { name: "두고푸드 물품 공급 계약서" });
    fireEvent.click(within(dialog).getByRole("radio", { name: /이름 입력/ }));
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(within(dialog).getByRole("button", { name: /계약서에 서명하고 입점 마치기/ }));
    expect(await screen.findByText("두고푸드 공급사 센터에 오신 걸 환영해요", undefined, { timeout: 3000 })).toBeTruthy();
  });

  it("이미 서명했고 예전에 둘러봤으면 튜토리얼은 저절로 열리지 않아요", async () => {
    stubApi((path) => {
      if (path === "/supplier/me") return json({ ...profileBase, onboarding: { ...profileBase.onboarding, tourDoneAt: "2026-12-20T02:00:00.000Z" }, contract: { ...mustSignSummary, status: "signed", mustSign: false, signedAt: "2026-12-29T03:00:00.000Z" } });
      if (path === "/supplier/requests") return json({ requests: [] });
      return undefined;
    });
    renderCenter();
    expect(await screen.findByText("DOOGO FOOD 공급사 센터")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByText("두고푸드 공급사 센터에 오신 걸 환영해요")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "두고푸드 물품 공급 계약서" })).toBeNull();
  });

  it("어느 메뉴에서든 오른쪽 아래 '튜토리얼 다시 보기'로 다시 열고, 정산 글은 이 공급사의 정산 방식대로예요", async () => {
    stubApi((path) => {
      if (path === "/supplier/me") return json({ ...profileBase, settlement: { type: "wholesale", commissionRate: 0, cycle: "monthly" }, onboarding: { ...profileBase.onboarding, tourDoneAt: "2026-12-20T02:00:00.000Z" }, contract: { ...mustSignSummary, status: "signed", mustSign: false, signedAt: "2026-12-29T03:00:00.000Z" } });
      if (path === "/supplier/requests") return json({ requests: [] });
      return undefined;
    });
    renderCenter();
    const fab = await screen.findByRole("button", { name: "튜토리얼 다시 보기" }, { timeout: 3000 });
    expect(document.documentElement.classList.contains("has-tour-fab")).toBe(true);
    fireEvent.click(fab);
    const tour = await screen.findByRole("dialog", { name: "두고푸드 공급사 센터에 오신 걸 환영해요" });
    expect(document.querySelector(".stour-fab")).toBeNull();
    expect(document.documentElement.classList.contains("has-tour-fab")).toBe(false);
    for (let i = 0; i < 7; i += 1) fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(tour).getByRole("heading").textContent).toBe("정산은 이렇게 받아요");
    expect(tour.textContent).toContain("매달 1~3일, 지난달 발주분의 물품 대금(공급가 × 판매 수량) + 배송비");
    expect(tour.textContent).toContain("판매 수수료는 없어요");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /두고푸드 공급사 센터에 오신 걸 환영해요|정산은 이렇게 받아요/ })).toBeNull());
    expect(screen.getByRole("button", { name: "튜토리얼 다시 보기" })).toBeTruthy();
  });

  it("서버가 계약서 상태를 주지 않으면(예전 공급사·운영 배포 전) 계약서 창이 뜨지 않아요", async () => {
    const calls = stubApi((path) => {
      if (path === "/supplier/me") return json({ ...profileBase, onboarding: { ...profileBase.onboarding, tourDoneAt: "2026-12-29T02:00:00.000Z" } });
      if (path === "/supplier/requests") return json({ requests: [] });
      return undefined;
    });
    renderCenter();
    expect(await screen.findByText("DOOGO FOOD 공급사 센터")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByRole("dialog", { name: "두고푸드 물품 공급 계약서" })).toBeNull();
    expect(calls.some((call) => call.path === "/supplier/contract")).toBe(false);
  });

  it("준비 전(ready=false)이면 mustSign이라도 계약서 창을 띄우지 않아요", async () => {
    const calls = stubApi((path) => {
      if (path === "/supplier/me") return json({ ...profileBase, onboarding: { ...profileBase.onboarding, tourDoneAt: "2026-12-29T02:00:00.000Z" }, contract: { ...mustSignSummary, ready: false } });
      if (path === "/supplier/requests") return json({ requests: [] });
      return undefined;
    });
    renderCenter();
    expect(await screen.findByText("DOOGO FOOD 공급사 센터")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByRole("dialog", { name: "두고푸드 물품 공급 계약서" })).toBeNull();
    expect(calls.some((call) => call.path === "/supplier/contract")).toBe(false);
  });
});

describe("내 정보 '공급 계약서' 칸(서명한 계약서 보기·인쇄)", () => {
  const DIALOG = { name: "두고푸드 물품 공급 계약서" };
  const signedSummary: SupplyContractSummary = { ready: true, status: "signed", mustSign: false, version: SUPPLY_CONTRACT_VERSION, signedAt: "2026-12-29T03:00:00.000Z", requestedAt: null };

  function cardProfile(contract: SupplyContractSummary | null | undefined) {
    return { supplier: { id: "s1", name: "봄날농원" }, contract } as unknown as SupplierProfile;
  }

  /** 새 창(인쇄) 흉내 — 만든 계약서 HTML은 Blob으로 확인 */
  function stubPrintWindow() {
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:contract-test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const open = vi.spyOn(window, "open").mockReturnValue({ opener: {} } as unknown as Window);
    return { createUrl, open, html: async (index = 0) => (createUrl.mock.calls[index][0] as Blob).text() };
  }

  it("상태 이름은 공용 계약서 글과 같고(칸이 무거운 계약서 파일을 불러오지 않으려고 따로 둠), 날짜는 한국 날짜예요", () => {
    expect(CONTRACT_CARD_STATUS_LABELS).toEqual(SUPPLY_CONTRACT_STATUS_LABELS);
    expect(contractCardDateText("2026-12-28T15:30:00.000Z")).toBe("2026년 12월 29일");
    expect(contractCardDateText(null)).toBe("");
    expect(contractCardDateText("날짜 아님")).toBe("");
  });

  it("서버가 계약서 상태를 주지 않거나(운영 배포 전) 준비 전이면 칸이 없어요", () => {
    const { container, rerender } = render(<SupplierContractCard profile={cardProfile(undefined)} onContractSaved={vi.fn()} />);
    expect(container.innerHTML).toBe("");
    rerender(<SupplierContractCard profile={cardProfile({ ...signedSummary, ready: false })} onContractSaved={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("두고푸드가 다시 서명을 요청했으면 그 안내와 마지막 서명 날짜, '다시 서명하기'가 보여요", () => {
    render(<SupplierContractCard profile={cardProfile({ ready: true, status: "outdated", mustSign: true, version: SUPPLY_CONTRACT_VERSION, signedAt: "2026-11-30T02:00:00.000Z", requestedAt: "2026-12-29T01:00:00.000Z" })} onContractSaved={vi.fn()} />);
    const card = screen.getByRole("heading", { name: "공급 계약서" }).closest("section") as HTMLElement;
    expect(within(card).getByText("새 계약서 서명 필요")).toBeTruthy();
    expect(within(card).getByText("마지막 서명")).toBeTruthy();
    expect(within(card).getByText("2026년 11월 30일")).toBeTruthy();
    expect(within(card).getByText("두고푸드가 계약서 서명을 요청했어요. 계약서를 읽고 서명해 주세요.")).toBeTruthy();
    expect(within(card).getByRole("button", { name: /다시 서명하기/ })).toBeTruthy();
  });

  it("서명을 마쳤으면 '계약서 보기·인쇄' → 서명한 내용과 계약서 전문, 크게 보기·인쇄는 서명이 들어간 새 창 · 한글 입력 중 Esc는 닫지 않음", async () => {
    const print = stubPrintWindow();
    const calls = stubApi((path) => (path === "/supplier/contract" ? json(signedView()) : undefined));
    render(<SupplierContractCard profile={cardProfile(signedSummary)} onContractSaved={vi.fn()} />);
    expect(screen.getByText("서명 완료")).toBeTruthy();
    expect(screen.getByText("서명한 날")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /서명하기/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /계약서 보기·인쇄/ }));
    const summary = await screen.findByRole("region", { name: "서명한 내용" }, { timeout: 3000 });
    expect(within(summary).getByText("이름 입력 서명")).toBeTruthy();
    expect(within(summary).getByText("2026년 12월 29일 12:00")).toBeTruthy();
    expect(within(summary).getByText(SUPPLY_CONTRACT_AGREE_PHRASE)).toBeTruthy();
    const dialog = screen.getByRole("dialog", DIALOG);
    expect(within(dialog).getByText("서명 완료 · 2026년 12월 29일")).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    const paper = within(dialog).getByRole("region", { name: "서명한 계약서 전문" });
    fireEvent.click(within(paper).getByRole("button", { name: /크게 보기·인쇄/ }));
    expect(print.open).toHaveBeenCalledWith("blob:contract-test", "_blank");
    const html = await print.html();
    expect(html).toContain("김봄");
    expect(html).toContain(SUPPLY_CONTRACT_AGREE_PHRASE);
    expect(html).not.toContain("아직 서명하지 않은 계약서예요");
    expect(calls.filter((call) => call.path === "/supplier/contract")).toHaveLength(1);
    fireEvent.keyDown(window, { key: "Escape", isComposing: true });
    fireEvent.keyDown(window, { key: "Escape", keyCode: 229 });
    expect(screen.getByRole("dialog", DIALOG)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", DIALOG)).toBeNull());
    expect(document.body.style.overflow).toBe("");
  });

  it("서명 전이면 '계약서 보기·인쇄'는 서명 전 계약서와 '서명하기'(누르면 서명 칸)예요", async () => {
    stubApi((path) => (path === "/supplier/contract" ? json(contractView({ mustSign: false })) : undefined));
    render(<SupplierContractCard profile={cardProfile({ ready: true, status: "unsigned", mustSign: false, version: SUPPLY_CONTRACT_VERSION, signedAt: null, requestedAt: null })} onContractSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /계약서 보기·인쇄/ }));
    await screen.findByRole("region", { name: "계약서 전문" }, { timeout: 3000 });
    const dialog = screen.getByRole("dialog", DIALOG);
    expect(within(dialog).getByText("아직 서명 전이에요")).toBeTruthy();
    expect(within(dialog).getByText("아직 서명하지 않았어요. 계약서를 읽고 서명해 주세요.")).toBeTruthy();
    expect(within(dialog).queryByPlaceholderText("여기에 직접 입력해 주세요")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: /^서명하기$/ }));
    expect(within(dialog).getByPlaceholderText("여기에 직접 입력해 주세요")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "계약서 창 닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog", DIALOG)).toBeNull());
  });

  it("공급사 센터 내 정보에서 '서명하기' → 바로 서명 칸, 서명하면 창은 서명한 계약서로 바뀌고 칸도 '서명 완료'", async () => {
    const signed = signedView();
    const calls = stubApi((path, method) => {
      if (path === "/supplier/me") {
        return json({
          supplier: { id: "s1", name: "봄날농원", representative: "김봄", phone: null, email: null, address: null, businessNumber: null },
          account: { id: "a1", username: "spring", isActive: true, commissionRate: 10, settlementCycle: "weekly", lastLoginAt: null, createdAt: "2026-11-20T00:00:00.000Z" },
          settlement: { type: "commission", commissionRate: 10, cycle: "weekly" },
          onboarding: {
            supplierName: "봄날농원",
            info: { representative: "김봄", bizType: "도소매", bizItem: "농산물", address: "경기도 시험시 시험로 1", csPhone: "", mobile: "", taxEmail: "", homepage: "" },
            businessNumber: null, bank: null, docs: {}, missing: [], required: true,
            submittedAt: "2026-12-29T01:00:00.000Z", updatedAt: "2026-12-29T01:00:00.000Z", tourDoneAt: "2026-12-29T02:00:00.000Z"
          },
          contract: { ready: true, status: "unsigned", mustSign: false, version: SUPPLY_CONTRACT_VERSION, signedAt: null, requestedAt: null }
        });
      }
      if (path === "/supplier/requests") return json({ requests: [] });
      if (path === "/supplier/contract") return json(contractView({ mustSign: false }));
      if (path === "/supplier/contract/sign" && method === "POST") return json({ contract: signed });
      return undefined;
    });
    render(
      <MemoryRouter initialEntries={["/supplier/account"]}>
        <Routes>
          <Route path="/supplier/:section" element={<SupplierCenterRoute />} />
        </Routes>
      </MemoryRouter>
    );
    const card = (await screen.findByRole("heading", { name: "공급 계약서" }, { timeout: 3000 })).closest("section") as HTMLElement;
    expect(within(card).getByText("서명 전")).toBeTruthy();
    // 서명할 필요(mustSign)가 없으면 닫을 수 없는 서명 창은 뜨지 않음
    expect(screen.queryByRole("dialog", DIALOG)).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: /^서명하기$/ }));
    await screen.findByRole("region", { name: "계약서 전문" }, { timeout: 3000 });
    const dialog = screen.getByRole("dialog", DIALOG);
    fireEvent.click(within(dialog).getByRole("radio", { name: /이름 입력/ }));
    typePhrase(SUPPLY_CONTRACT_AGREE_PHRASE);
    fireEvent.click(within(dialog).getByRole("button", { name: /^서명하기$/ }));
    expect(await within(dialog).findByRole("region", { name: "서명한 내용" })).toBeTruthy();
    expect(toastMock.success).toHaveBeenCalledWith("공급 계약서 서명을 마쳤어요. 고마워요!");
    expect(calls.filter((call) => call.path === "/supplier/contract/sign")).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog", DIALOG)).toBeNull());
    expect(within(card).getByText("서명 완료")).toBeTruthy();
    expect(within(card).getByText("2026년 12월 29일")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: /서명하기/ })).toBeNull();
  });
});

describe("업체 이름 뒤 '와/과'", () => {
  it("끝 글자 받침에 맞춰 붙이고, 끝 괄호는 건너뛰고, 모르는 글자로 끝나면 '와(과)'예요", () => {
    expect(nameWithAnd("봄날농원")).toBe("봄날농원과");
    expect(nameWithAnd("하나로")).toBe("하나로와");
    expect(nameWithAnd(" 봄날(주) ")).toBe("봄날(주)와");
    expect(nameWithAnd("봄날농원(본점)")).toBe("봄날농원(본점)과");
    expect(nameWithAnd("봄날㈜")).toBe("봄날㈜와");
    expect(nameWithAnd("GS25")).toBe("GS25와");
    expect(nameWithAnd("푸드1")).toBe("푸드1과");
    expect(nameWithAnd("두고F&B")).toBe("두고F&B와(과)");
    expect(nameWithAnd("")).toBe("공급사와");
  });
});
