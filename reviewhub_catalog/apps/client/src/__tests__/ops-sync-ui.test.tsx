// 2026-11-27 관리자 요청 화면:
// ① 운영 홈 버튼 2개 — 주문 동기화(발주오라 → DB센터) · 상품 동기화(DB센터 → 발주오라, 보낼 것 미리보기·고르기 → 책갈피 한 번으로 읽고 이어서 보냄)
// ② 발주오라 동기화 화면 숫자 카드 팝업 — 보낼 변경 칸별 상세(DB센터·발주오라·마지막으로 맞춘 값) · 연결된 상품 20개씩 · 신규 등록 · 발주오라에만 있음
// ③ DB센터 ↔ 발주오라 상품 수 맞춰 보기 — 원인별 수와 '발주오라와 똑같이 맞추기'(끝날 때까지 이어서)
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { EMPTY_FULL_STATUS, OpsSyncButtons, OpsSyncPanel, formatSyncTime, relativeTime, shortSyncTime, useOpsSync, type FullPreview, type FullStatus, type FullSummary, type OpsJobView, type OpsStatus, type ProductPreview } from "@/pages/admin/OpsSync";
import { BaljuoraStatModal, type StatChangeItem } from "@/pages/admin/BaljuoraStatModals";
import { BaljuoraReconcileCard, type AlignView, type ReconcileView } from "@/pages/admin/BaljuoraReconcileCard";
import { baljuoraRunner, handleRunnerMessage, resetBaljuoraRunnerForTest } from "@/lib/baljuora-window";
import { saveJobCode } from "@/lib/baljuora-job-code";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  apiFetch.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  toastMock.info.mockReset();
  window.localStorage.clear();
  resetBaljuoraRunnerForTest();
});

const idle = (overrides: Partial<OpsStatus> = {}): OpsStatus => ({
  ready: true,
  orders: { job: null, last: null, recent: null },
  products: { phase: "idle", compareJob: null, pushJob: null, options: null, planned: null, stalled: false, error: null, last: null },
  ...overrides
});

function Home() {
  const state = useOpsSync();
  return (
    <MemoryRouter>
      <OpsSyncButtons state={state} />
      <OpsSyncPanel state={state} />
    </MemoryRouter>
  );
}

const job = (id: string, status: OpsJobView["status"], extra: Partial<OpsJobView> = {}): OpsJobView => ({ id, type: "sales", status, createdAt: new Date().toISOString(), finishedAt: status === "done" ? new Date().toISOString() : null, expiresAt: new Date(Date.now() + 1800_000).toISOString(), progress: null, summary: null, ...extra });

describe("운영 홈 주문 동기화 · 상품 동기화 버튼", () => {
  it("시각은 한국 시각으로, 버튼 밑에 각각 마지막 동기화를 보여 줍니다", async () => {
    expect(formatSyncTime("2026-11-26T00:12:00.000Z")).toContain("26");
    expect(relativeTime(new Date(Date.now() - 3 * 3600_000).toISOString())).toBe("3시간 전");
    const finishedAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    apiFetch.mockImplementation(async () => json(idle({
      orders: { job: null, recent: null, last: { jobId: "o-1", finishedAt, start: "2026-11-01", end: "2026-11-27", lines: 10, newLines: 2, newOrders: 1, buyers: 3, newBuyers: 0, newBuyerNames: [], suppliers: null, complete: true, error: null } }
    })));
    render(<Home />);
    await waitFor(() => expect(screen.getByRole("button", { name: /주문 동기화/ })).toBeTruthy());
    expect(screen.getByRole("button", { name: /상품 동기화/ })).toBeTruthy();
    // 2026-11-30: 버튼 3개(전체 동기화 노란색 · 주문 · 상품), 버튼 밑 시각은 버튼 폭 안의 짧은 글자(시계 + 오늘/어제/날짜 · N시간 전)
    expect(screen.getByRole("button", { name: /전체 동기화/ }).className).toContain("is-full");
    const lines = [...document.querySelectorAll(".osync-last")].map((node) => node.textContent ?? "");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("아직 동기화한 적 없어요");
    expect(lines[1]).toMatch(/^\s*(오늘|어제|\d\d\.\d\d\(.\)) .* · 2시간 전$/);
    expect(document.querySelectorAll(".osync-last")[1]?.getAttribute("title")).toContain("마지막 동기화");
    expect(lines[2]).toBe("아직 동기화한 적 없어요");
  });

  it("주문 동기화: 작업 코드 + 발주오라 창을 열고, 읽기가 끝나면 새 매출처·새 매입처·최근 7일 주문 현황 요약을 보여 줍니다", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    let phase: "idle" | "running" | "done" = "idle";
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/ops-sync/orders/start") {
        expect(init?.method).toBe("POST");
        phase = "running";
        return json({ job: job("o-2", "waiting"), code: "ABCDE12345", consoleUrl: "https://console.baljuora.com/doogofood/dashboard#doogo-sync=ABCDE12345" });
      }
      if (path === "/baljuora/admin/ops-sync") {
        if (phase === "idle") return json(idle());
        if (phase === "running") return json(idle({ orders: { job: job("o-2", "waiting"), last: null, recent: null } }));
        return json(idle({
          orders: {
            job: job("o-2", "done"),
            last: { jobId: "o-2", finishedAt: new Date().toISOString(), start: "2026-11-01", end: "2026-11-27", lines: 144, newLines: 12, newOrders: 9, buyers: 51, newBuyers: 2, newBuyerNames: ["하루마켓", "새벽상회"], suppliers: { read: 40, added: 1, names: ["새매입처1"], fromLines: 12, error: null }, complete: true, error: null },
            recent: { from: "2026-11-21", to: "2026-11-27", total: 144, orders: 120, cancelled: 26, csLines: 31, byStatus: [{ status: "pending", label: "주문대기", lines: 0 }, { status: "accepted", label: "주문접수", lines: 0 }, { status: "purchased", label: "발주완료", lines: 2 }, { status: "preparing", label: "배송준비중", lines: 0 }, { status: "shipping", label: "배송중", lines: 48 }, { status: "delivered", label: "배송완료", lines: 94 }] }
          }
        }));
      }
      return json({});
    });
    render(<Home />);
    const button = await screen.findByRole("button", { name: /주문 동기화/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.stringContaining("#doogo-sync=ABCDE12345"), "doogo-baljuora"));
    expect(await screen.findByText(/주문 동기화 · 발주오라 창에서 책갈피를 눌러 주세요/)).toBeTruthy();
    expect(screen.getByText("ABCDE-12345")).toBeTruthy();

    phase = "done";
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 2100)); });
    const panel = (await screen.findByText(/주문 동기화 완료/)).closest("section") as HTMLElement;
    expect(within(panel).getByText(/새 매출처 2곳 · 하루마켓, 새벽상회/)).toBeTruthy();
    expect(within(panel).getByText(/공급사 관리에 새로 등록 1곳 · 새매입처1/)).toBeTruthy();
    expect(within(panel).getByText("배송중").nextSibling?.textContent).toBe("48");
    // 2026-11-29: 취소·반품 처리된 줄(상태 취소 + 남은 수량이 적은 줄)
    expect(within(panel).getByText("취소·반품 처리").nextSibling?.textContent).toBe("31");
    // 최근 7일 주문 현황 칸은 누르면 그 상태의 주문 목록 팝업
    expect(within(panel).getByRole("button", { name: /배송중\s*48/ })).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "판매 현황" }).getAttribute("href")).toBe("/admin/sales");
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("주문 동기화를 마쳤어요"));
  }, 10_000);

  it("상품 동기화: 보낼 것 미리보기에서 고른 것만 시작하고, 지운 상품 숨기기를 빼면 그대로 보냅니다", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const preview: ProductPreview = {
      compared: true,
      lastCompareAt: new Date().toISOString(),
      linkedCount: 2140,
      updates: { count: 19, conflicts: 2, fields: [{ field: "supplyPrice", count: 12 }, { field: "image", count: 5 }], samples: [{ id: "p-1", name: "샤인머스캣 2kg", code: "PD-1" }] },
      creates: { count: 3, samples: [{ id: "p-2", name: "신상 사과 3kg", code: "PD-2" }] },
      hides: { count: 2, samples: [{ id: "bj-9", name: "단종 포도", code: "PD-9" }] },
      categories: { count: 1, samples: [{ name: "🍎 과일 → 🍎 제철 과일", type: "rename" }], notes: 0 },
      leftovers: { pull: 4, initial: 7, only: 6, sameName: 1, newSupplier: 0, shippingUnlinked: 0 }
    };
    let started: unknown = null;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/ops-sync/products/preview") return json(preview);
      if (path === "/baljuora/admin/ops-sync/products/start") {
        started = JSON.parse(String(init?.body));
        return json({ job: job("c-1", "waiting", { type: "compare" }), code: "QWERT67890", consoleUrl: "https://console.baljuora.com/doogofood/dashboard#doogo-sync=QWERT67890" });
      }
      return json(idle());
    });
    render(<Home />);
    const button = await screen.findByRole("button", { name: /상품 동기화/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "상품 동기화" });
    expect(within(dialog).getByText("19개")).toBeTruthy();
    expect(within(dialog).getByText(/공급가 12 · 이미지 5/)).toBeTruthy();
    expect(within(dialog).getByText(/양쪽에서 바뀐 상품 2개는 DB센터 값으로/)).toBeTruthy();
    expect(within(dialog).getByText(/예: 신상 사과 3kg/)).toBeTruthy();
    expect(within(dialog).getByText(/발주오라에서 바뀐 상품 4개/)).toBeTruthy();
    // 지운 상품 숨기기 빼기
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /지운 상품 숨기기/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /발주오라 창 열고 시작/ }));
    await waitFor(() => expect(started).toEqual({ options: { updates: true, creates: true, hides: false, categories: true, bundles: true } }));
    expect(open).toHaveBeenCalledWith(expect.stringContaining("#doogo-sync=QWERT67890"), "doogo-baljuora");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("상품 동기화 진행: 읽기 → 보낼 것 정하기 → 보내기 단계를 보여 주고, 끝나면 신규·변경·숨김·실패와 저절로 바꾸지 않은 것을 알려 줍니다", async () => {
    let step = 0;
    const compareJob: OpsJobView = { ...job("c-1", "running"), type: "compare", progress: { done: 500, total: 2998, message: "발주오라 상품 목록 500 / 2998개 읽음" } };
    apiFetch.mockImplementation(async (path: string) => {
      if (path !== "/baljuora/admin/ops-sync") return json({});
      if (step === 0) return json(idle({ products: { phase: "reading", compareJob, pushJob: null, options: null, planned: null, stalled: false, error: null, last: null } }));
      if (step === 1) return json(idle({ products: { phase: "sending", compareJob: { ...compareJob, status: "done" }, pushJob: job("p-1", "running", { type: "push", progress: { done: 3, total: 12, message: "수정 3 / 12" } }), options: null, planned: { updates: 9, creates: 2, hides: 1, categories: 0 }, stalled: false, error: null, last: null } }));
      return json(idle({ products: { phase: "done", compareJob: { ...compareJob, status: "done" }, pushJob: job("p-1", "done", { type: "push" }), options: null, planned: null, stalled: false, error: null, last: {
        compareJobId: "c-1", pushJobId: "p-1", finishedAt: new Date().toISOString(), received: 2998, planned: { updates: 9, creates: 2, hides: 1, categories: 0 },
        result: { succeeded: 11, failed: 1, created: 2, updated: 8, hidden: 1, categoryApplied: 0, categorySkipped: 0 },
        failures: [{ name: "약과", error: "발주오라 응답 400" }], leftovers: { pull: 4, initial: 0, only: 6, sameName: 1, newSupplier: 0, shippingUnlinked: 0 }, nothing: false, error: null
      } } }));
    });
    render(<Home />);
    expect(await screen.findByText("발주오라 상품 목록 500 / 2998개 읽음")).toBeTruthy();
    const steps = document.querySelector(".osync-steps") as HTMLElement;
    expect(within(steps).getByText("발주오라 상품 읽기").closest("li")?.className).toContain("is-current");
    step = 1;
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 2100)); });
    expect(await screen.findByText(/보내는 것: 신규 등록 2개 · 바뀐 상품 9개 · 지운 상품 미노출 1개/)).toBeTruthy();
    expect(screen.getByText(/발주오라로 보내는 중 3 \/ 12/)).toBeTruthy();
    step = 2;
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 2100)); });
    const panel = (await screen.findByText(/상품 동기화 완료/)).closest("section") as HTMLElement;
    expect(within(panel).getByText(/발주오라 상품 2,998개를 새로 읽음/)).toBeTruthy();
    expect(within(panel).getByText("신규 등록").nextSibling?.textContent).toBe("2개");
    expect(within(panel).getByText("지운 상품").nextSibling?.textContent).toBe("1개");
    expect(within(panel).getByText(/약과/)).toBeTruthy();
    expect(within(panel).getByText(/발주오라에서 바뀐 상품 4개 · 발주오라에만 있는 상품 6개/)).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /발주오라 동기화 화면에서 보기/ }).getAttribute("href")).toBe("/admin/sync");
  }, 10_000);
});

// 2026-11-30 관리자 요청 "전체동기화 버튼을 (싹다) 양방향으로 — 주문·상품·카테고리·배송정책·매출처·매입처(노란색)" + "버튼 사이 여백 없애기"
describe("운영 홈 전체 동기화(노란 버튼)", () => {
  const fullPreview = (overrides: Partial<FullPreview> = {}): FullPreview => ({
    compared: true,
    lastCompareAt: new Date().toISOString(),
    linkedCount: 2140,
    salesMonths: 2,
    categoryReady: true,
    incoming: {
      products: { count: 4, fields: [{ field: "supplyPrice", count: 3 }, { field: "soldOut", count: 1 }], samples: [{ id: "p-4", name: "감귤 5kg", code: "PD-4" }] },
      imports: { count: 2, visible: 1, samples: [{ id: "bj-1", name: "한라봉 3kg", code: "PD-9" }] },
      sameName: 1,
      categories: { creates: 1, renames: 1, moves: 0, reorders: 2, samples: ["🥕 농산 > 과일류", "🥕 농산 → 🥕 농산물"] }
    },
    outgoing: {
      updates: { count: 19, conflicts: 2, fields: [{ field: "supplyPrice", count: 12 }, { field: "image", count: 5 }], samples: [{ id: "p-1", name: "샤인머스캣 2kg", code: "PD-1" }] },
      creates: { count: 3, samples: [{ id: "p-2", name: "신상 사과 3kg", code: "PD-2" }] },
      hides: { count: 1, samples: [] },
      categories: { count: 1, samples: ["🐟 수산 → 🐟 수산물"] }
    },
    initial: { products: 7, fields: [{ field: "visible", count: 5 }, { field: "origin", count: 2 }], categories: 1, samples: ["🥩 축산(DB센터) · 🥩 축산물(발주오라)"] },
    leftovers: { sameName: 1, newSupplier: 0, shippingUnlinked: 2, deletedLinked: 0, categoryDeletedInDoogo: 0, categoryDeletedInBaljuora: 0 },
    ...overrides
  });
  const fullStatus = (overrides: Partial<FullStatus>): OpsStatus => idle({ full: { ...EMPTY_FULL_STATUS, ...overrides } });
  const summary: FullSummary = {
    compareJobId: "fc-1", pushJobId: "fp-1", finishedAt: new Date().toISOString(), options: { initial: "keep", importVisibility: "baljuora" }, received: 2998,
    orders: { start: "2026-10-01", end: "2026-11-30", lines: 120, buyers: 33, complete: true, error: null, newLines: 6, newOrders: 4, newBuyers: 1, newBuyerNames: ["새벽상회"], suppliers: { read: 12, added: 1, names: ["새매입처1"], fromLines: 3, error: null } },
    apply: { linked: 1, categoriesCreated: 1, categoriesRenamed: 1, categoriesMoved: 0, categoriesReordered: 2, productsUpdated: 4, productsUnchanged: 0, initialUpdated: 0, imported: 2, failed: 0, skippedFields: 0, categories: { created: 1, renamed: 1, moved: 0, reordered: 2, names: 1, deletedInDoogo: 0 } },
    planned: { updates: 19, creates: 3, hides: 1, categories: 1 },
    result: { succeeded: 22, failed: 1, created: 3, updated: 18, hidden: 1, categoryApplied: 1, categorySkipped: 0 },
    failures: [{ name: "약과", error: "발주오라 응답 400" }],
    leftovers: { initial: 7, categoryNames: 1, categoryDeletedInDoogo: 0, categoryDeletedInBaljuora: 0, sameName: 0, newSupplier: 0, shippingUnlinked: 2, deletedLinked: 0, pullSkipped: 0 },
    nothing: false,
    error: null
  };

  it("버튼은 전체 → 주문 → 상품 순서로 붙어 있고, 전체 동기화가 더 늦게 끝났으면 주문·상품 버튼 밑 시각도 그 시각입니다", async () => {
    const ordersAt = new Date(Date.now() - 5 * 3600_000).toISOString();
    const fullAt = new Date(Date.now() - 12 * 60_000).toISOString();
    apiFetch.mockImplementation(async () => json(idle({
      orders: { job: null, recent: null, last: { jobId: "o-1", finishedAt: ordersAt, start: null, end: null, lines: 1, newLines: 0, newOrders: 0, buyers: 1, newBuyers: 0, newBuyerNames: [], suppliers: null, complete: true, error: null } },
      full: { ...EMPTY_FULL_STATUS, phase: "done", last: { ...summary, finishedAt: fullAt } }
    })));
    render(<Home />);
    await screen.findByRole("button", { name: /전체 동기화/ });
    const buttons = [...document.querySelectorAll(".osync-button")].map((node) => node.textContent ?? "");
    expect(buttons[0]).toContain("전체 동기화");
    expect(buttons[0]).toContain("DB센터 ↔ 발주오라");
    expect(buttons[1]).toContain("주문 동기화");
    expect(buttons[2]).toContain("상품 동기화");
    const lines = [...document.querySelectorAll(".osync-last")].map((node) => node.textContent ?? "");
    expect(lines[0]).toContain("12분 전");
    expect(lines[1]).toContain("12분 전");
    expect(lines[2]).toContain("12분 전");
    expect(shortSyncTime(new Date().toISOString())).toMatch(/^오늘 /);
    expect(shortSyncTime("2026-11-28T03:00:00.000Z", new Date("2026-11-30T03:00:00.000Z"))).toBe("11.28(토) 오후 12:00");
    expect(shortSyncTime("2026-11-29T03:00:00.000Z", new Date("2026-11-30T03:00:00.000Z"))).toMatch(/^어제 /);
  });

  it("미리보기: 발주오라 → DB센터 · DB센터 → 발주오라 · 처음부터 다른 값을 보여 주고, 고른 방향으로 수를 다시 묻고 그 방향으로 시작합니다", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const queries: string[] = [];
    let started: unknown = null;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/baljuora/admin/ops-sync/full/preview")) {
        queries.push(path.split("?")[1] ?? "");
        return json(fullPreview(path.includes("initial=baljuora") ? { initial: { products: 7, fields: [{ field: "visible", count: 5 }], categories: 1, samples: [] } } : {}));
      }
      if (path === "/baljuora/admin/ops-sync/full/start") {
        started = JSON.parse(String(init?.body));
        return json({ job: job("fc-1", "waiting", { type: "compare" }), code: "FULLC12345", consoleUrl: "https://console.baljuora.com/doogofood/dashboard#doogo-sync=FULLC12345" });
      }
      return json(idle());
    });
    render(<Home />);
    const button = await screen.findByRole("button", { name: /전체 동기화/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "전체 동기화" });
    expect(queries[0]).toBe("initial=keep&importVisibility=baljuora");
    expect(within(dialog).getByText("발주오라 → DB센터")).toBeTruthy();
    expect(within(dialog).getByText("DB센터 → 발주오라")).toBeTruthy();
    expect(within(dialog).getByText("최근 2개월")).toBeTruthy();
    expect(within(dialog).getByText("발주오라에서 바뀐 상품").nextSibling?.textContent).toBe("4개");
    expect(within(dialog).getByText(/공급가 3 · 품절 1/)).toBeTruthy();
    expect(within(dialog).getByText("발주오라에만 있는 상품").nextSibling?.textContent).toBe("2개");
    expect(within(dialog).getByText(/새로 만들기 1 · 이름 1 · 순서 2/)).toBeTruthy();
    expect(within(dialog).getByText("DB센터에서 바뀐 상품").nextSibling?.textContent).toBe("19개");
    expect(within(dialog).getByText(/양쪽에서 바뀐 상품 2개는 DB센터 값으로/)).toBeTruthy();
    expect(within(dialog).getByText(/🐟 수산 → 🐟 수산물/)).toBeTruthy();
    expect(within(dialog).getByText(/7개 상품/)).toBeTruthy();
    expect(within(dialog).getByText(/배송비 정책 연결 필요 2개/)).toBeTruthy();
    // 처음부터 다른 값 → 발주오라 값으로, 발주오라에만 있는 상품 → 숨김으로 등록(수를 다시 물음)
    fireEvent.click(within(dialog).getByRole("radio", { name: "발주오라 값으로" }));
    await waitFor(() => expect(queries).toContain("initial=baljuora&importVisibility=baljuora"));
    fireEvent.click(within(dialog).getByRole("radio", { name: "숨김으로 등록" }));
    await waitFor(() => expect(queries).toContain("initial=baljuora&importVisibility=hidden"));
    fireEvent.click(within(dialog).getByRole("button", { name: /발주오라 창 열고 시작/ }));
    await waitFor(() => expect(started).toEqual({ options: { initial: "baljuora", importVisibility: "hidden" } }));
    expect(open).toHaveBeenCalledWith(expect.stringContaining("#doogo-sync=FULLC12345"), "doogo-baljuora");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("진행: 발주오라 읽기 → DB센터에 반영(단계·N / M) → 발주오라로 보내기, 그동안 다른 동기화 버튼은 막고, 끝나면 양쪽 방향 요약과 남은 것을 보여 줍니다", async () => {
    let step = 0;
    const compareJob: OpsJobView = { ...job("fc-1", "running"), type: "compare", progress: { done: 800, total: 2998, message: "발주오라 상품 목록 800 / 2998개 읽음" } };
    const doneCompare = { ...compareJob, status: "done" as const, finishedAt: new Date().toISOString() };
    const totals = { linked: 1, categoriesCreated: 1, categoriesRenamed: 1, categoriesMoved: 0, categoriesReordered: 0, productsUpdated: 10, productsUnchanged: 0, initialUpdated: 0, imported: 0, failed: 0, skippedFields: 0 };
    apiFetch.mockImplementation(async (path: string) => {
      if (path !== "/baljuora/admin/ops-sync") return json({});
      if (step === 0) return json(fullStatus({ phase: "reading", compareJob }));
      if (step === 1) return json(fullStatus({ phase: "applying", compareJob: doneCompare, apply: { step: "products", stepLabel: "발주오라에서 바뀐 상품 반영", done: 25, total: 60, totals, startedAt: new Date().toISOString(), finishedAt: null, busy: true } }));
      if (step === 2) return json(fullStatus({ phase: "sending", compareJob: doneCompare, pushJob: job("fp-1", "running", { type: "push", progress: { done: 5, total: 23, message: "수정 5 / 23" } }), planned: { updates: 19, creates: 3, hides: 1, categories: 1 } }));
      return json(fullStatus({ phase: "done", compareJob: doneCompare, pushJob: job("fp-1", "done", { type: "push" }), last: summary }));
    });
    render(<Home />);
    expect(await screen.findByText("발주오라 상품 목록 800 / 2998개 읽음")).toBeTruthy();
    const steps = document.querySelector(".osync-panel.is-full .osync-steps") as HTMLElement;
    expect(within(steps).getByText("발주오라 읽기").closest("li")?.className).toContain("is-current");
    expect((screen.getByRole("button", { name: /주문 동기화/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /상품 동기화/ }) as HTMLButtonElement).disabled).toBe(true);
    step = 1;
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 2100)); });
    expect(await screen.findByText(/DB센터에 발주오라 변경을 반영하는 중 · 발주오라에서 바뀐 상품 반영 25 \/ 60/)).toBeTruthy();
    expect(screen.getByText(/지금까지: 이름 같은 상품 연결 1 · 카테고리 2 · 상품 10개 반영/)).toBeTruthy();
    expect(document.querySelector(".osync-item.is-full .osync-last")?.textContent).toBe("DB센터에 반영 중 25 / 60");
    step = 2;
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 2100)); });
    expect(await screen.findByText(/보내는 것: 신규 등록 3개 · 바뀐 상품 19개 · 지운 상품 미노출 1개 · 카테고리 1건/)).toBeTruthy();
    step = 3;
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 2100)); });
    const panel = (await screen.findByText(/전체 동기화 완료/)).closest("section") as HTMLElement;
    expect(within(panel).getByText(/발주오라 상품 2,998개를 새로 읽음 · 주문일 10.01 ~ 11.30/)).toBeTruthy();
    const incoming = within(panel).getByText("발주오라 → DB센터").closest(".osync-dir") as HTMLElement;
    expect(within(incoming).getByText("주문").nextSibling?.textContent).toBe("120줄");
    expect(within(incoming).getByText(/새 매출처 1곳 · 새벽상회 · 새 매입처 1곳 공급사 관리에 등록/)).toBeTruthy();
    expect(within(incoming).getByText("바뀐 상품 반영").nextSibling?.textContent).toBe("4개");
    expect(within(incoming).getByText("새 상품 등록").nextSibling?.textContent).toBe("2개");
    expect(within(incoming).getByText(/새로 만들기 1 · 이름 1 · 순서 2/)).toBeTruthy();
    const outgoing = within(panel).getByText("DB센터 → 발주오라").closest(".osync-dir") as HTMLElement;
    expect(within(outgoing).getByText("신규 등록").nextSibling?.textContent).toBe("3개");
    expect(within(outgoing).getByText("바뀐 상품").nextSibling?.textContent).toBe("18개");
    expect(within(panel).getByText(/약과/)).toBeTruthy();
    expect(within(panel).getByText(/처음부터 다른 상품 정보 칸 7개 상품 · 처음부터 다른 카테고리 이름 1개 · 배송비 정책 연결 필요 2개/)).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "상품 카테고리" }).getAttribute("href")).toBe("/admin/categories");
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("전체 동기화를 마쳤어요"));
  }, 15_000);

  it("발주오라 창이 이어 가지 못했으면 '이어서 맞추기'가 반영이 끝날 때까지 이어 부르고, 보내기 작업으로 발주오라 창을 엽니다", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const compareJob: OpsJobView = { ...job("fc-1", "done"), type: "compare" };
    const totals = { linked: 0, categoriesCreated: 0, categoriesRenamed: 0, categoriesMoved: 0, categoriesReordered: 0, productsUpdated: 0, productsUnchanged: 0, initialUpdated: 0, imported: 0, failed: 0, skippedFields: 0 };
    let calls = 0;
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/ops-sync/full/continue") {
        calls += 1;
        return calls < 3 ? json({ status: "applying", busy: false, step: "products", done: calls * 25, total: 60 }) : json({ status: "push", job: job("fp-1", "waiting", { type: "push" }), code: "PUSHC12345", consoleUrl: "https://console.baljuora.com/doogofood/dashboard#doogo-sync=PUSHC12345" });
      }
      return json(fullStatus({ phase: "applying", compareJob, stalled: true, apply: { step: "products", stepLabel: "발주오라에서 바뀐 상품 반영", done: 0, total: 60, totals, startedAt: null, finishedAt: null, busy: false } }));
    });
    render(<Home />);
    const resume = await screen.findByRole("button", { name: /이어서 맞추기/ });
    expect(screen.getByRole("heading", { name: /전체 동기화 · 발주오라 창이 이어 가지 못했어요/ })).toBeTruthy();
    fireEvent.click(resume);
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.stringContaining("#doogo-sync=PUSHC12345"), "doogo-baljuora"), { timeout: 4000 });
    expect(calls).toBe(3);
  });

  it("다른 창을 봐도 계속(2026-12-05): 발주오라 창이 15초 넘게 반영을 부르지 않으면 이 화면이 DB센터 반영만 이어 하고(applyOnly), 창이 돌아와 반영하면(busy) 넘겨줘요", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const compareJob: OpsJobView = { ...job("fc-2", "done"), type: "compare" };
    const totals = { linked: 0, categoriesCreated: 0, categoriesRenamed: 0, categoriesMoved: 0, categoriesReordered: 0, productsUpdated: 0, productsUnchanged: 0, initialUpdated: 0, imported: 0, failed: 0, skippedFields: 0 };
    const bodies: unknown[] = [];
    let idleMs = 3000;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/ops-sync/full/continue") {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        // 첫 번째는 반영 중(이 화면이 이어 함), 두 번째는 발주오라 창이 돌아와 반영하는 중(busy) → 넘겨줌
        return json(bodies.length < 2 ? { status: "applying", busy: false, step: "products", done: 25, total: 60 } : { status: "applying", busy: true, step: "products", done: 40, total: 60 });
      }
      return json(fullStatus({ phase: "applying", compareJob, stalled: false, apply: { step: "products", stepLabel: "발주오라에서 바뀐 상품 반영", done: 10, total: 60, totals, startedAt: new Date().toISOString(), finishedAt: null, busy: false, idleMs } }));
    });
    render(<Home />);
    await screen.findByRole("heading", { name: /전체 동기화 · DB센터 ↔ 발주오라/ });
    // 발주오라 창이 방금 불렀으면(3초) 이어 하지 않음
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(bodies).toHaveLength(0);
    // 15초 넘게 소식 없음 → 다음 확인(2초) 때 이 화면이 반영만 이어 함
    idleMs = 16_000;
    await waitFor(() => expect(bodies.length).toBeGreaterThanOrEqual(1), { timeout: 4000 });
    expect(bodies[0]).toEqual({ applyOnly: true });
    await waitFor(() => expect(bodies).toHaveLength(2), { timeout: 4000 });
    // 보내기 작업은 이 화면이 만들지 않음(발주오라 창을 새로 열지 않음)
    expect(open).not.toHaveBeenCalled();
  }, 15_000);

  it("이 화면이 이어서 반영하는 동안에는 그 안내를 보여 줘요", async () => {
    const compareJob: OpsJobView = { ...job("fc-3", "done"), type: "compare" };
    const totals = { linked: 0, categoriesCreated: 0, categoriesRenamed: 0, categoriesMoved: 0, categoriesReordered: 0, productsUpdated: 2, productsUnchanged: 0, initialUpdated: 0, imported: 0, failed: 0, skippedFields: 0 };
    let release: (() => void) | null = null;
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/ops-sync/full/continue") {
        await new Promise<void>((resolve) => { release = resolve; });
        return json({ status: "applied" });
      }
      return json(fullStatus({ phase: "applying", compareJob, stalled: false, apply: { step: "products", stepLabel: "발주오라에서 바뀐 상품 반영", done: 30, total: 60, totals, startedAt: new Date().toISOString(), finishedAt: null, busy: false, idleMs: 20_000 } }));
    });
    render(<Home />);
    expect(await screen.findByText(/이 화면이 DB센터 반영을 이어서 하고 있어요/)).toBeTruthy();
    await act(async () => { release?.(); });
  });
});

// 2026-12-05 관리자 신고 "동기화가 계속 돌아가는데 완료가 안 된다": 발주오라 창이 작업을 받지 않으면 30분 동안 버튼만 돌던 것
describe("발주오라 창이 작업을 받았는지(기다리는 동안)", () => {
  const fullWaiting = (compareJob: OpsJobView): OpsStatus => idle({ full: { ...EMPTY_FULL_STATUS, phase: "waiting", compareJob } });
  const waitingJob = (id: string, secondsAgo: number, progress: OpsJobView["progress"] = null): OpsJobView => ({ ...job(id, "waiting"), type: "compare", createdAt: new Date(Date.now() - secondsAgo * 1000).toISOString(), progress });

  it("보낸 지 15초 안에는 '보냈어요 · 시작을 기다리는 중'과 지난 시간을 보여 주고, 버튼은 돌지 않고 모래시계예요", async () => {
    apiFetch.mockImplementation(async () => json(fullWaiting(waitingJob("fw-sent", 2))));
    render(<Home />);
    expect(await screen.findByText("발주오라 창으로 작업을 보냈어요 · 시작을 기다리는 중")).toBeTruthy();
    const fullButton = document.querySelector(".osync-button.is-full") as HTMLButtonElement;
    expect(fullButton.className).toContain("is-waiting");
    expect(fullButton.querySelector(".osync-icon.is-spinning")).toBeNull();
    expect(fullButton.querySelector(".osync-icon.is-waiting svg")?.getAttribute("class")).toContain("lucide-hourglass");
    expect(document.querySelector(".osync-item.is-full .osync-last")?.textContent).toMatch(/^발주오라 창에서 책갈피를 눌러 주세요 · 0:0\d$/);
    expect(document.querySelector(".osync-wait-line time")?.textContent).toMatch(/^0:0\d$/);
    expect(document.querySelector(".osync-wait-card")).toBeNull();
  });

  it("15초가 지나도 발주오라 창 소식이 없으면 '받지 않았어요'와 할 일 · 발주오라 창으로 가기(다시 보내기) · 취소를 보여 주고, 기억한 책갈피 창은 잊어요", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    handleRunnerMessage({ origin: "https://console.baljuora.com", data: { type: "doogo-runner", version: "1.19.0", state: "ready", path: "/doogobiz24/dashboard", search: "" } });
    expect(baljuoraRunner()).not.toBeNull();
    saveJobCode({ id: "fw-none", type: "compare", code: "NONE234567", consoleUrl: "https://console.baljuora.com/doogobiz24/dashboard#doogo-sync=NONE234567", expiresAt: new Date(Date.now() + 1800_000).toISOString() });
    apiFetch.mockImplementation(async (path: string) => path === "/baljuora/admin/ops-sync" ? json(fullWaiting(waitingJob("fw-none", 40))) : json({}));
    render(<Home />);
    const card = (await screen.findByText(/발주오라 창이 아직 작업을 받지 않았어요/)).closest(".osync-wait-card") as HTMLElement;
    expect(card.className).toContain("is-unanswered");
    expect(within(card).getByText(/보낸 지 4\d초/)).toBeTruthy();
    expect(card.textContent).toContain("오른쪽 아래에 동기화 버튼이 보이면 저절로 시작돼요");
    expect(card.textContent).toContain("로그인 화면이 나오면 먼저 로그인해 주세요");
    expect(screen.getByRole("heading", { name: "전체 동기화 · 발주오라 창이 작업을 받지 않았어요" })).toBeTruthy();
    const line = document.querySelector(".osync-item.is-full .osync-last") as HTMLElement;
    expect(line.textContent).toBe("발주오라 창이 작업을 받지 않았어요 · 아래 안내를 봐 주세요");
    expect(line.className).toContain("is-warn");
    // 기억한 '책갈피가 켜진 창'이 받지 않았으니 잊습니다(그 창이 다시 알려 오면 다시 기억).
    await waitFor(() => expect(baljuoraRunner()).toBeNull());
    // 발주오라 창으로 가기 = 같은 작업 코드로 그 창에 다시 보냄 → 15초 동안은 다시 '보냈어요'
    fireEvent.click(screen.getByRole("link", { name: /발주오라 창으로 가기/ }));
    expect(open).toHaveBeenCalledWith(expect.stringContaining("#doogo-sync=NONE234567"), "doogo-baljuora");
    expect(await screen.findByText("발주오라 창으로 작업을 보냈어요 · 시작을 기다리는 중")).toBeTruthy();
    expect(document.querySelector(".osync-wait-card")).toBeNull();
    // 동기화 취소(2026-12-05): 시작 전(기다림)이라 확인 없이 바로 — 운영 홈 취소 API(종류 full)
    fireEvent.click(document.querySelector(".osync-wait-actions .osync-cancel") as HTMLElement);
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith("/baljuora/admin/ops-sync/cancel", expect.objectContaining({ method: "POST", body: JSON.stringify({ kind: "full" }) })));
  });

  it("발주오라 창이 '로그인 필요'를 알려 오면 로그인 안내, '앞 작업 중'이면 앞 작업 안내를 보여 줍니다(주문·상품 동기화도 같음)", async () => {
    const now = new Date().toISOString();
    apiFetch.mockImplementation(async () => json(fullWaiting(waitingJob("fw-login", 50, { done: 0, total: 0, message: "발주오라 창이 작업을 받았어요.", at: now, runner: { state: "login", version: "1.20.0", at: now } }))));
    render(<Home />);
    const card = (await screen.findByText("발주오라에 로그인해 주세요")).closest(".osync-wait-card") as HTMLElement;
    expect(card.className).toContain("is-login");
    expect(card.textContent).toContain("그 창에서 로그인하면 바로 시작돼요");
    expect(screen.getByRole("heading", { name: "전체 동기화 · 발주오라 로그인이 필요해요" })).toBeTruthy();
    expect(document.querySelector(".osync-item.is-full .osync-last")?.textContent).toBe("발주오라 로그인이 필요해요");
    cleanup();
    apiFetch.mockImplementation(async () => json(idle({ orders: { job: { ...waitingJob("ow-queued", 70, { done: 0, total: 0, message: "", at: now, runner: { state: "queued", version: "1.20.0", at: now } }), type: "sales" }, last: null, recent: null } })));
    render(<Home />);
    const queued = (await screen.findByText("발주오라 창이 앞 작업을 마치는 중이에요")).closest(".osync-wait-card") as HTMLElement;
    expect(queued.className).toContain("is-queued");
    expect(queued.textContent).toContain("3분 넘게 멈춰 있으면 저절로 끝내고");
    expect(screen.getByRole("heading", { name: "주문 동기화 · 발주오라 창이 앞 작업을 마치는 중" })).toBeTruthy();
    // 90초 넘게 다시 알려 오지 않으면(창이 멈춤) '받지 않았어요'로
    cleanup();
    const old = new Date(Date.now() - 120_000).toISOString();
    apiFetch.mockImplementation(async () => json(fullWaiting(waitingJob("fw-stale", 200, { done: 0, total: 0, message: "", at: old, runner: { state: "login", version: "1.20.0", at: old } }))));
    render(<Home />);
    expect(await screen.findByText(/발주오라 창이 아직 작업을 받지 않았어요/)).toBeTruthy();
  });

  it("진행 중인 작업에서 발주오라 창 소식이 4분 넘게 없으면 '소식이 없어요'와 취소를 보여 줍니다", async () => {
    const quiet = { ...job("fr-quiet", "running"), type: "compare", progress: { done: 300, total: 2998, message: "발주오라 상품 목록 300 / 2998개 읽음", at: new Date(Date.now() - 5 * 60_000).toISOString() } };
    apiFetch.mockImplementation(async () => json(idle({ full: { ...EMPTY_FULL_STATUS, phase: "reading", compareJob: quiet } })));
    render(<Home />);
    const notice = (await screen.findByText(/발주오라 창에서 5분째 새 소식이 없어요/)).closest(".osync-wait-card") as HTMLElement;
    expect(notice.className).toContain("is-silent");
    expect(within(notice).getByRole("button", { name: "전체 동기화 취소" })).toBeTruthy();
    // 버튼은 실제로 읽는 중이라 돕니다.
    expect(document.querySelector(".osync-button.is-full .osync-icon.is-spinning")).toBeTruthy();
    cleanup();
    const fresh = { ...quiet, id: "fr-fresh", progress: { ...quiet.progress, at: new Date(Date.now() - 30_000).toISOString() } };
    apiFetch.mockImplementation(async () => json(idle({ full: { ...EMPTY_FULL_STATUS, phase: "reading", compareJob: fresh } })));
    render(<Home />);
    expect(await screen.findByText("발주오라 상품 목록 300 / 2998개 읽음")).toBeTruthy();
    expect(screen.queryByText(/새 소식이 없어요/)).toBeNull();
  });
});

// 2026-12-05 관리자 요청 "동기화가 작동이 안 되면 동기화 취소, 동기화 도중에도 동기화 취소 버튼": 어느 단계든(DB센터 반영 중 포함) 운영 홈에서 멈춤
describe("운영 홈 '동기화 취소'", () => {
  const totals = { linked: 0, categoriesCreated: 0, categoriesRenamed: 0, categoriesMoved: 0, categoriesReordered: 0, productsUpdated: 0, productsUnchanged: 0, initialUpdated: 0, imported: 0, failed: 0, skippedFields: 0 };
  const applying = (): OpsStatus => idle({ full: { ...EMPTY_FULL_STATUS, phase: "applying", compareJob: { ...job("fa-1", "done"), type: "compare" }, apply: { step: "products", stepLabel: "발주오라에서 바뀐 상품 반영", done: 25, total: 60, totals: { ...totals, productsUpdated: 25 }, startedAt: new Date().toISOString(), finishedAt: null, busy: true } } });

  it("DB센터에 반영하는 중에도 버튼 밑에 '동기화 취소' → '정말 취소할까요?' → 취소하기로 서버에 취소(계속하기는 그대로)", async () => {
    let cancelled = false;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/ops-sync/cancel") {
        cancelled = true;
        expect(JSON.parse(String(init?.body))).toEqual({ kind: "full" });
        return json({ kind: "full", cancelled: true, already: false, phase: "applying", from: "admin" });
      }
      if (cancelled) return json(idle({ full: { ...applying().full!, phase: "cancelled", cancelled: { at: new Date().toISOString(), from: "admin", phase: "applying" } } }));
      return json(applying());
    });
    render(<Home />);
    const cancel = await screen.findByRole("button", { name: "전체 동기화 취소" });
    // 버튼 바로 밑(전체 동기화 칸 안)
    expect(cancel.closest(".osync-item.is-full")).toBeTruthy();
    expect(cancel.textContent).toContain("동기화 취소");
    // 예전 칸 머리 ✕ 단추는 없음(반영 중에는 작업이 없어 취소할 수 없던 자리)
    expect(document.querySelector(".osync-panel .osync-close")).toBeNull();
    fireEvent.click(cancel);
    const ask = screen.getByRole("group", { name: "전체 동기화 취소 확인" });
    expect(ask.textContent).toContain("정말 취소할까요?");
    fireEvent.click(within(ask).getByRole("button", { name: "계속하기" }));
    expect(screen.queryByRole("group", { name: "전체 동기화 취소 확인" })).toBeNull();
    expect(apiFetch).not.toHaveBeenCalledWith("/baljuora/admin/ops-sync/cancel", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "전체 동기화 취소" }));
    fireEvent.click(within(screen.getByRole("group", { name: "전체 동기화 취소 확인" })).getByRole("button", { name: "취소하기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("전체 동기화를 취소했어요. DB센터에 반영하던 묶음까지만 반영하고 멈춰요."));
    // 취소 뒤: 진행 칸·취소 버튼이 사라지고 버튼은 다시 누를 수 있음(운영 홈에서 누른 취소 + 반영한 것 있음 → 한 줄 알림)
    await waitFor(() => expect(screen.queryByRole("button", { name: "전체 동기화 취소" })).toBeNull());
    expect((document.querySelector(".osync-button.is-full") as HTMLButtonElement).disabled).toBe(false);
    const notice = document.querySelector(".osync-panel.is-cancelled") as HTMLElement;
    expect(notice.textContent).toContain("전체 동기화를 취소했어요");
    expect(notice.textContent).toContain("운영 홈에서 취소했어요");
    expect(notice.textContent).toContain("취소 전에 DB센터에 반영한 것(그대로 둬요): 바뀐 상품 25개");
  });

  it("발주오라 창 오른쪽 아래에서 취소하면 알림 + '발주오라 창에서 취소했어요' 칸(닫으면 사라짐) · 운영 홈에서 취소하고 반영한 것이 없으면 칸 없음", async () => {
    let step = 0;
    apiFetch.mockImplementation(async () => {
      step += 1;
      if (step === 1) return json(idle({ products: { phase: "reading", compareJob: { ...job("pc-1", "running"), type: "compare" }, pushJob: null, options: null, planned: null, stalled: false, error: null, last: null } }));
      return json(idle({ products: { phase: "cancelled", compareJob: { ...job("pc-1", "cancelled"), type: "compare" }, pushJob: null, options: null, planned: null, stalled: false, error: null, cancelled: { at: new Date().toISOString(), from: "runner", phase: "reading" }, last: null } }));
    });
    render(<Home />);
    await screen.findByRole("button", { name: "상품 동기화 취소" });
    await waitFor(() => expect(toastMock.info).toHaveBeenCalledWith("발주오라 창에서 상품 동기화를 취소했어요."), { timeout: 4000 });
    const notice = document.querySelector(".osync-panel.is-cancelled") as HTMLElement;
    expect(notice.textContent).toContain("상품 동기화를 취소했어요");
    expect(notice.textContent).toContain("발주오라 창 오른쪽 아래에서 취소했어요");
    fireEvent.click(within(notice).getByRole("button", { name: "닫기" }));
    expect(document.querySelector(".osync-panel.is-cancelled")).toBeNull();
    cleanup();
    apiFetch.mockImplementation(async () => json(idle({ orders: { job: job("oc-1", "cancelled"), last: null, recent: null, cancelled: { at: new Date().toISOString(), from: "admin", phase: "reading" } } })));
    render(<Home />);
    await screen.findByRole("button", { name: /주문 동기화/ });
    expect(document.querySelector(".osync-panel.is-cancelled")).toBeNull();
  }, 10_000);

  it("기다리는 중(시작 전)에는 확인 없이 바로 취소 · 이미 끝난 동기화면 서버 안내를 알림으로", async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/ops-sync/cancel") return json({}, 409);
      return json(idle({ orders: { job: job("ow-1", "waiting"), last: null, recent: null } }));
    });
    render(<Home />);
    const under = await screen.findAllByRole("button", { name: "주문 동기화 취소" });
    // 버튼 밑 + 기다림 안내 칸 두 곳, 둘 다 바로 취소
    expect(under).toHaveLength(2);
    fireEvent.click(under[0]!);
    expect(screen.queryByRole("group", { name: "주문 동기화 취소 확인" })).toBeNull();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith("/baljuora/admin/ops-sync/cancel", expect.objectContaining({ body: JSON.stringify({ kind: "orders" }) })));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("실패"));
  });
});

describe("발주오라 동기화 화면 숫자 카드 팝업", () => {
  const helpers = {
    renderValue: (_field: string, value: string | number | null) => <span>{value === null ? "없음" : typeof value === "number" ? `${value.toLocaleString("ko-KR")}원` : value}</span>,
    doogoCategoryName: (id: string) => (id === "cat-1" ? "🥕 농산" : ""),
    categoryPath: (id: string) => id,
    policyLinked: () => true
  };
  const pushItems: StatChangeItem[] = [{
    productId: "p-1", kind: "update", code: "PD-1", name: "샤인머스캣 2kg", imageUrl: null, categoryId: "cat-1", isVisible: true, supplierName: "청도농원", syncStatus: "imported", lastPushedAt: null,
    baseAt: "2026-11-26T00:12:00.000Z", lastPulledAt: "2026-11-27T11:36:00.000Z",
    diffs: [
      { field: "supplyPrice", doogo: 12500, baljuora: 12000, direction: "push", base: { doogo: 12000, baljuora: 12000 } },
      { field: "consumerPrice", doogo: 20000, baljuora: 21000, direction: "pull", base: { doogo: 20000, baljuora: 20000 } }
    ]
  }];

  it("보낼 변경: 상품마다 칸별 DB센터 값·발주오라 값·마지막으로 맞춘 값과 판단(보냄/안 보냄)을 보여 줍니다", () => {
    render(<MemoryRouter><BaljuoraStatModal kind="push" count={1} onClose={vi.fn()} onOpenTab={vi.fn()} pushItems={pushItems} newItems={[]} onlyItems={[]} helpers={helpers as never} lastCompareAt="2026-11-27T11:36:00.000Z" /></MemoryRouter>);
    const dialog = screen.getByRole("dialog", { name: /보낼 변경/ });
    expect(within(dialog).getByText(/보낼 칸: 공급가 1/)).toBeTruthy();
    const rows = within(dialog).getAllByRole("row");
    const price = rows.find((row) => row.textContent?.includes("공급가 ← 일반공급가") || row.textContent?.includes("공급가"))!;
    expect(price.textContent).toContain("DB센터에서 바뀜");
    expect(price.textContent).toContain("12,500원");
    expect(price.textContent).toContain("12,000원");
    expect(price.textContent).toContain("그 뒤 바뀜");
    expect(price.textContent).toContain("보냄");
    const consumer = rows.find((row) => row.textContent?.includes("발주오라에서 바뀜"))!;
    expect(consumer.textContent).toContain("보내지 않음");
    expect(within(dialog).getByText(/마지막으로 맞춘 때/)).toBeTruthy();
  });

  it("연결된 상품: 서버에서 20개씩 받아 쪽 번호로 넘기고, 다른 칸 있음으로 거릅니다", async () => {
    const pageOf = (page: number) => ({
      total: 2140, page, size: 20, pages: 107, filter: "all", counts: { all: 2140, diff: 19, same: 2121 },
      items: Array.from({ length: 20 }, (_, index) => ({ productId: `p-${page}-${index}`, name: `상품 ${page}-${index}`, code: `PD-${page}-${index}`, imageUrl: null, categoryName: "🥕 농산", supplierName: "청도농원", isVisible: true, isSoldOut: false, generalPrice: 12000, studentPrice: 11000, baljuora: { id: `bj-${index}`, code: `PD-${page}-${index}`, name: `상품 ${page}-${index}`, imageUrl: null, supplyPrice: 12000, groupPrice: null, groupPriceKnown: true, isVisible: true, isSoldOut: false }, diffCount: index === 0 ? 1 : 0, diffFields: index === 0 ? ["supplyPrice"] : [], syncStatus: "imported", lastPulledAt: "2026-11-27T11:36:00.000Z", lastPushedAt: null }))
    });
    const requested: string[] = [];
    apiFetch.mockImplementation(async (path: string) => {
      requested.push(path);
      const params = new URLSearchParams(path.split("?")[1]);
      return json(pageOf(Number(params.get("page"))));
    });
    render(<MemoryRouter><BaljuoraStatModal kind="linked" count={2140} onClose={vi.fn()} onOpenTab={vi.fn()} pushItems={[]} newItems={[]} onlyItems={[]} helpers={helpers as never} lastCompareAt={null} /></MemoryRouter>);
    expect(await screen.findByText("상품 1-0")).toBeTruthy();
    expect(screen.getByText("1–20개 / 총 2,140개")).toBeTruthy();
    expect(screen.getByText(/다른 칸 1개 · 공급가/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(await screen.findByText("상품 2-0")).toBeTruthy();
    expect(requested.some((path) => path.includes("page=2") && path.includes("size=20"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /다른 칸 있음 19/ }));
    await waitFor(() => expect(requested.some((path) => path.includes("filter=diff") && path.includes("page=1"))).toBe(true));
  });

  it("신규 등록·발주오라에만 있음: 어떤 상품인지(들어갈 값·지운 상품·상태)와 무엇인지 설명을 보여 줍니다", () => {
    const onOpenTab = vi.fn();
    const onClose = vi.fn();
    const { unmount } = render(<MemoryRouter><BaljuoraStatModal kind="new" count={1} onClose={onClose} onOpenTab={onOpenTab} pushItems={[]} newItems={[{ productId: "p-2", kind: "new", code: "PD-2", name: "신상 사과 3kg", imageUrl: null, categoryId: "cat-1", isVisible: true, supplierName: "청도농원", syncStatus: null, lastPushedAt: null, diffs: [], preview: { supplyPrice: 15000, groupPrice: 14000, consumerPrice: null, purchaseCost: 11000 } }]} onlyItems={[]} helpers={helpers as never} lastCompareAt={null} /></MemoryRouter>);
    expect(screen.getByText(/DB센터에는 있고 발주오라에는 없는 상품이에요/)).toBeTruthy();
    expect(screen.getByText(/발주오라에 들어갈 값: 공급가 15,000원 · 수강생\(그룹\) 14,000원/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "아래 목록 탭에서 보기" }));
    expect(onOpenTab).toHaveBeenCalledWith("new");
    expect(onClose).toHaveBeenCalled();
    unmount();
    render(<MemoryRouter><BaljuoraStatModal kind="only" count={1} onClose={vi.fn()} onOpenTab={vi.fn()} pushItems={[]} newItems={[]} onlyItems={[{ id: "bj-9", kind: "product", code: "PD-9", name: "단종 포도", supplyPrice: 9000, consumerPrice: null, purchaseCost: 7000, imageUrls: [], isVisible: false, isSoldOut: true, updatedAt: null, deletedMatch: { id: "p-9", name: "단종 포도", code: "PD-9" } }]} helpers={helpers as never} lastCompareAt={null} /></MemoryRouter>);
    expect(screen.getByText("발주오라 미노출")).toBeTruthy();
    expect(screen.getByText("품절")).toBeTruthy();
    expect(screen.getByText(/DB센터에서 지운 상품\(PD-9\)/)).toBeTruthy();
  });
});

describe("DB센터 ↔ 발주오라 상품 수 맞춰 보기", () => {
  const view: ReconcileView = {
    compared: true,
    lastCompareAt: "2026-11-27T11:36:00.000Z",
    baljuora: { total: 2998, selling: 1779, soldOut: 1219, visible: 1838, hidden: 1160, hiddenSoldOut: 1160, source: "compare" },
    doogo: { total: 2140, selling: 1804, soldOut: 336, seasonEnded: 0, visible: 1809, hidden: 331, hiddenSoldOut: 300, deleted: 900 },
    linked: 2140,
    doogoOnly: { total: 0, visible: 0, hidden: 0 },
    baljuoraOnly: { total: 858, deleted: 840, deletedLinked: 10, never: 8, selling: 60, soldOut: 798, visible: 2, hidden: 856, hiddenSoldOut: 790, sameName: 0, importIds: Array.from({ length: 858 }, (_, index) => `bj-${index}`) },
    soldOut: { doogoSellingBaljuoraSoldOut: 3, doogoSoldOutBaljuoraSelling: 1, productIds: ["p-1", "p-2", "p-3", "p-4"] },
    visible: { doogoHiddenBaljuoraVisible: 0, doogoVisibleBaljuoraHidden: 2 }
  };
  const counts = (total: number, selling: number, soldOut: number, visible: number) => ({ total, selling, soldOut, seasonEnded: 0, visible, hidden: total - visible });
  const align = (overrides: Partial<AlignView> = {}): AlignView => ({
    compared: true,
    lastCompareAt: "2026-11-27T11:36:00.000Z",
    bundles: 0,
    doogo: counts(2140, 1804, 336, 1809),
    baljuora: { ...counts(2998, 1779, 1219, 1838), unknown: 0 },
    linked: 2140,
    doogoOnly: { total: 0, visible: 0, soldOut: 0 },
    pending: { sameName: 0, sameNameReview: 0, imports: 858, importRestore: 850, orphans: 0, states: 6, stateDetail: { soldOut: 3, restock: 1, seasonToSoldOut: 0, show: 0, hide: 2 }, total: 864 },
    matched: false,
    run: null,
    last: null,
    ...overrides
  });
  const doneLast: NonNullable<AlignView["last"]> = {
    startedAt: "2026-11-27T13:40:00.000Z",
    finishedAt: "2026-11-27T13:42:00.000Z",
    by: "master",
    trigger: "admin",
    totals: { linked: 0, removed: 0, imported: 858, restored: 850, created: 8, states: 6, failed: 0 },
    failures: [],
    before: { doogo: counts(2140, 1804, 336, 1809), baljuora: { ...counts(2998, 1779, 1219, 1838), unknown: 0 } },
    after: { doogo: counts(2998, 1779, 1219, 1838), baljuora: { ...counts(2998, 1779, 1219, 1838), unknown: 0 } },
    doogoOnly: 0,
    sameNameReview: 0,
    bundles: 0,
    lastCompareAt: "2026-11-27T11:36:00.000Z",
    matched: true
  };

  it("양쪽 전체·판매중·품절·노출 수와 차이 원인을 보여 주고, '발주오라와 똑같이 맞추기'를 끝날 때까지 이어서 부릅니다", async () => {
    const confirm = vi.fn((_message?: string) => true);
    vi.stubGlobal("confirm", confirm);
    const onChanged = vi.fn(async () => undefined);
    let runs = 0;
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/reconcile") return json(view);
      if (path === "/baljuora/admin/align") return json(align());
      if (path === "/baljuora/admin/align/run") {
        runs += 1;
        // 첫 번째는 시간 안에 다 못 끝냄 → 화면이 다시 부름 → 두 번째에 끝
        if (runs === 1) return json({ done: false, busy: false, view: align({ pending: { ...align().pending, imports: 400, total: 406 }, run: { startedAt: doneLast.startedAt, trigger: "admin", active: false, totals: { ...doneLast.totals, imported: 458, restored: 450, created: 8, states: 0 }, failures: 0 } }) });
        return json({ done: true, busy: false, view: align({ doogo: doneLast.after.doogo, pending: { ...align().pending, imports: 0, importRestore: 0, states: 0, total: 0 }, matched: true, last: doneLast }) });
      }
      throw new Error(`unexpected ${path}`);
    });
    render(<BaljuoraReconcileCard stamp={1} disabled={false} onChanged={onChanged} />);
    const table = await screen.findByRole("table", { name: "DB센터와 발주오라 상품 수" });
    const total = within(table).getAllByRole("row").find((row) => row.textContent?.startsWith("전체 상품"))!;
    expect(total.textContent).toContain("2,140");
    expect(total.textContent).toContain("2,998");
    expect(total.textContent).toContain("발주오라 +858");
    expect(screen.getByText(/DB센터에서 지운 상품 850개\(발주오라에는 남아 있음\)/)).toBeTruthy();
    // 할 일: 가져올 상품 858개(지운 상품 850개 되살림) · 판매 상태·노출 6개
    expect(screen.getByText("858개")).toBeTruthy();
    expect(screen.getByText(/DB센터에서 지운 상품 850개는 되살림/)).toBeTruthy();
    expect(screen.getByText(/품절로 3 · 판매중으로 1 · 숨김으로 2/)).toBeTruthy();
    // 예전의 숨김 가져오기·품절만 맞추기 버튼은 없고 한 번에 맞추는 버튼 하나
    expect(screen.queryByRole("button", { name: /DB센터로 가져오기\(숨김\)/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "발주오라 기준으로 품절 맞추기" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "발주오라와 똑같이 맞추기" }));
    expect(String(confirm.mock.calls[0]?.[0])).toContain("발주오라에만 있는 상품 858개");
    expect(String(confirm.mock.calls[0]?.[0])).toContain("공개 '가격변동'·'품절이슈'·'신규상품'에는 올리지 않아요");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(runs).toBe(2);
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("DB센터 2,998개 = 발주오라 2,998개"));
    expect(await screen.findByText(/발주오라와 상품 수가 같아요/)).toBeTruthy();
    expect(screen.getByText(/가져온 상품 858개\(지운 상품 되살림 850 · 새로 8\)/)).toBeTruthy();
  });

  it("맞춘 뒤에는 같다고 보여 주고(배포 때 자동이면 그렇게), 취소하면 부르지 않습니다", async () => {
    const confirm = vi.fn((_message?: string) => false);
    vi.stubGlobal("confirm", confirm);
    const calls: string[] = [];
    apiFetch.mockImplementation(async (path: string) => {
      calls.push(path);
      if (path === "/baljuora/admin/reconcile") return json(view);
      if (path === "/baljuora/admin/align") return json(align({ pending: { ...align().pending, imports: 2, importRestore: 0, states: 0, total: 2 }, last: { ...doneLast, trigger: "deploy" } }));
      return json({});
    });
    render(<BaljuoraReconcileCard stamp={1} disabled={false} onChanged={vi.fn()} />);
    expect(await screen.findByText(/운영 배포 때 자동/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "발주오라와 똑같이 맞추기" }));
    expect(confirm).toHaveBeenCalled();
    expect(calls).not.toContain("/baljuora/admin/align/run");
  });
});
